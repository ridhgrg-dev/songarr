import asyncio
import gc
import httpx
import msgspec
import time
from typing import Any, Optional
from core.config import Settings
from core.exceptions import ExternalServiceError, NonRetriableExternalServiceError, LidarrNotFoundError
from infrastructure.cache.cache_keys import lidarr_raw_albums_key, lidarr_requested_mbids_key, lidarr_monitored_mbids_key, LIDARR_PREFIX
from infrastructure.cache.memory_cache import CacheInterface
from infrastructure.http.deduplication import get_deduplicator
from infrastructure.resilience.retry import with_retry, CircuitBreaker

_lidarr_circuit_breaker = CircuitBreaker(
    failure_threshold=5,
    success_threshold=2,
    timeout=60.0,
    name="lidarr"
)

LidarrJsonObject = dict[str, Any]
LidarrJsonArray = list[LidarrJsonObject]
LidarrJson = LidarrJsonObject | LidarrJsonArray

# Large Lidarr libraries make /api/v1/album an expensive page-path dependency.
LIDARR_LIBRARY_SCAN_TTL_SECONDS = 3600


def reset_lidarr_circuit_breaker():
    _lidarr_circuit_breaker.reset()


def _decode_json_response(response: httpx.Response) -> LidarrJson:
    content = getattr(response, "content", None)
    if isinstance(content, (bytes, bytearray, memoryview)):
        return msgspec.json.decode(content, type=LidarrJson)
    return response.json()


class LidarrBase:
    def __init__(
        self,
        settings: Settings,
        http_client: httpx.AsyncClient,
        cache: CacheInterface
    ):
        self._settings = settings
        self._client = http_client
        self._cache = cache

    @property
    def _base_url(self) -> str:
        return self._settings.lidarr_url.rstrip("/")

    def is_configured(self) -> bool:
        return bool(self._settings.lidarr_api_key)

    def _get_headers(self) -> dict[str, str]:
        return {
            "X-Api-Key": self._settings.lidarr_api_key,
            "Accept": "application/json",
            "Content-Type": "application/json",
        }

    @with_retry(
        max_attempts=3,
        base_delay=1.0,
        max_delay=5.0,
        circuit_breaker=_lidarr_circuit_breaker,
        retriable_exceptions=(httpx.HTTPError, ExternalServiceError),
        non_retriable_exceptions=(NonRetriableExternalServiceError,),
        non_breaking_exceptions=(LidarrNotFoundError,),
    )
    async def _request(
        self,
        method: str,
        endpoint: str,
        params: Optional[dict[str, Any]] = None,
        json_data: Optional[dict[str, Any]] = None,
    ) -> Any:
        if not self.is_configured():
            raise ExternalServiceError("Lidarr is not configured (no API key)")

        path = endpoint.lstrip("/")
        url = f"{self._base_url}/{path}" if path else self._base_url

        timeout = httpx.Timeout(
            self._settings.lidarr_timeout,
            connect=self._settings.http_connect_timeout,
        )

        try:
            response = await self._client.request(
                method,
                url,
                headers=self._get_headers(),
                params=params,
                json=json_data,
                timeout=timeout,
            )

            if method == "DELETE" and response.status_code in (200, 202, 204):
                if response.status_code == 204 or not response.content:
                    return None
            elif (
                (method == "DELETE")
                or (method == "GET" and response.status_code != 200)
                or (method in ("POST", "PUT") and response.status_code not in (200, 201, 202))
            ):
                if response.status_code == 404:
                    raise LidarrNotFoundError(
                        f"Lidarr {method} failed (404)",
                        response.text,
                    )
                if response.status_code in (400, 401, 403):
                    raise NonRetriableExternalServiceError(
                        f"Lidarr {method} failed ({response.status_code})",
                        response.text,
                    )
                raise ExternalServiceError(
                    f"Lidarr {method} failed ({response.status_code})",
                    response.text,
                )

            try:
                return _decode_json_response(response)
            except (msgspec.DecodeError, ValueError, TypeError):
                return None

        except httpx.HTTPError as e:
            raise ExternalServiceError(f"Lidarr request failed: {str(e)}")

    async def _get(self, endpoint: str, params: Optional[dict[str, Any]] = None) -> Any:
        return await self._request("GET", endpoint, params=params)

    @staticmethod
    def _slim_raw_album(item: dict[str, Any]) -> dict[str, Any]:
        """Keep only the fields SongArr reads from Lidarr's /api/v1/album payload.

        Raw Lidarr album objects carry large artist bios, links, ratings, and full
        release/media arrays that can bloat in-memory caches by hundreds of MB.
        """
        stats = item.get("statistics") or {}
        track_file_count = stats.get("trackFileCount", 0) or 0
        slim_stats = {
            "trackFileCount": track_file_count,
            "sizeOnDisk": stats.get("sizeOnDisk", 0) or 0,
        }

        artist = item.get("artist") or {}
        slim_artist: dict[str, Any] = {
            "artistName": artist.get("artistName"),
            "foreignArtistId": artist.get("foreignArtistId"),
        }
        if artist_genres := artist.get("genres"):
            slim_artist["genres"] = list(artist_genres)

        images = item.get("images") or []
        slim_images: list[dict[str, Any]] = []
        cover_img = next((img for img in images if isinstance(img, dict) and img.get("coverType") == "cover"), None)
        chosen_img = cover_img or (images[0] if images and isinstance(images[0], dict) else None)
        if chosen_img:
            slim_images.append({
                "coverType": chosen_img.get("coverType"),
                "remoteUrl": chosen_img.get("remoteUrl"),
                "url": chosen_img.get("url"),
            })

        slim: dict[str, Any] = {
            "id": item.get("id"),
            "foreignAlbumId": item.get("foreignAlbumId"),
            "title": item.get("title"),
            "monitored": bool(item.get("monitored", False)),
            "releaseDate": item.get("releaseDate"),
            "added": item.get("added"),
            "statistics": slim_stats,
            "artist": slim_artist,
            "images": slim_images,
        }
        if date_added := item.get("dateAdded"):
            slim["dateAdded"] = date_added
        if genres := item.get("genres"):
            slim["genres"] = list(genres)
        if track_file_count > 0:
            releases = item.get("releases") or []
            if releases:
                slim["releases"] = [
                    {"foreignId": rel["foreignId"]}
                    for rel in releases
                    if isinstance(rel, dict) and rel.get("foreignId")
                ]
        return slim

    async def _get_all_albums_raw(self) -> list[dict[str, Any]]:
        cache_key = lidarr_raw_albums_key()
        cached = await self._cache.get(cache_key)
        if cached is not None:
            return cached if isinstance(cached, list) else []

        deduplicator = get_deduplicator()
        raw_data = await deduplicator.dedupe(cache_key, lambda: self._get("/api/v1/album"))
        if not isinstance(raw_data, list):
            return []

        slim_data = [
            self._slim_raw_album(item)
            for item in raw_data
            if isinstance(item, dict)
        ]
        del raw_data
        gc.collect()

        await self._cache.set(cache_key, slim_data, ttl_seconds=LIDARR_LIBRARY_SCAN_TTL_SECONDS)
        return slim_data

    async def _invalidate_album_list_caches(self) -> None:
        await self._cache.delete(lidarr_raw_albums_key())
        await self._cache.clear_prefix(f"{LIDARR_PREFIX}library:")
        await self._cache.delete(lidarr_requested_mbids_key())
        await self._cache.delete(lidarr_monitored_mbids_key())

    async def _post(self, endpoint: str, data: dict[str, Any]) -> Any:
        return await self._request("POST", endpoint, json_data=data)

    async def _put(self, endpoint: str, data: dict[str, Any]) -> Any:
        return await self._request("PUT", endpoint, json_data=data)

    async def _delete(self, endpoint: str, params: Optional[dict[str, Any]] = None) -> Any:
        return await self._request("DELETE", endpoint, params=params)

    async def _post_command(self, body: dict[str, Any]) -> Any:
        try:
            return await self._post("/api/v1/command", body)
        except ExternalServiceError:
            return None

    async def _get_command(self, cmd_id: int) -> Any:
        return await self._get(f"/api/v1/command/{cmd_id}")

    async def _await_command(self, body: dict[str, Any], timeout: float = 60.0, poll: float = 0.5) -> dict[str, Any] | None:
        try:
            cmd = await self._post_command(body)
            if not cmd or "id" not in cmd:
                await asyncio.sleep(min(timeout, 5.0))
                return None

            cmd_id = cmd["id"]
            deadline = time.monotonic() + timeout
            last_status = None

            while time.monotonic() < deadline:
                await asyncio.sleep(poll)
                try:
                    status = await self._get_command(cmd_id)
                    last_status = status
                except ExternalServiceError:
                    continue

                state = (status or {}).get("status") or (status or {}).get("state")
                if str(state).lower() in {"completed", "failed", "aborted", "cancelled"}:
                    return status

            return last_status
        except ExternalServiceError:
            return None

    async def _wait_for(
        self,
        fetch_coro_factory,
        stop=lambda v: bool(v),
        timeout: float = 30.0,
        poll: float = 0.5
    ):
        deadline = time.monotonic() + timeout
        last = None
        while time.monotonic() < deadline:
            try:
                last = await fetch_coro_factory()
                if stop(last):
                    return last
            except ExternalServiceError:
                pass
            await asyncio.sleep(poll)
        return last

    def _build_api_media_cover_url(self, artist_id: int, url_path: str, size: Optional[int]) -> str:
        path_part = url_path.split("?")[0]
        filename = path_part.rsplit("/", 1)[-1] if "/" in path_part else path_part

        if size and "." in filename:
            base, ext = filename.rsplit(".", 1)
            if not base.endswith(f"-{size}"):
                filename = f"{base}-{size}.{ext}"

        return f"{self._base_url}/api/v1/MediaCover/artist/{artist_id}/{filename}?apikey={self._settings.lidarr_api_key}"

    def _build_api_media_cover_url_album(self, album_id: int, url_path: str, size: Optional[int]) -> str:
        path_part = url_path.split("?")[0]
        filename = path_part.rsplit("/", 1)[-1] if "/" in path_part else path_part

        if size and "." in filename:
            base, ext = filename.rsplit(".", 1)
            if not base.endswith(f"-{size}"):
                filename = f"{base}-{size}.{ext}"

        return f"{self._base_url}/api/v1/MediaCover/album/{album_id}/{filename}?apikey={self._settings.lidarr_api_key}"

    def _get_album_cover_url(self, images: list[dict], album_id: Optional[int], size: int = 500) -> Optional[str]:
        if not images:
            return None

        cover_url = None
        for img in images:
            cover_type = img.get("coverType", "").lower()
            remote_url = img.get("remoteUrl")
            local_url = img.get("url", "")

            if remote_url:
                constructed_url = remote_url
            elif local_url and local_url.startswith("http"):
                constructed_url = local_url
            elif local_url and album_id:
                constructed_url = self._build_api_media_cover_url_album(album_id, local_url, size)
            else:
                continue

            if cover_type == "cover":
                return constructed_url
            elif not cover_url:
                cover_url = constructed_url

        return cover_url

    def _get_artist_image_urls(self, images: list[dict], artist_id: Optional[int], size: int = 500) -> dict[str, Optional[str]]:
        result: dict[str, Optional[str]] = {"poster": None, "fanart": None, "banner": None}

        if not images:
            return result

        for img in images:
            cover_type = img.get("coverType", "").lower()
            if cover_type not in result:
                continue

            remote_url = img.get("remoteUrl")
            local_url = img.get("url", "")

            if remote_url:
                constructed_url = remote_url
            elif local_url and local_url.startswith("http"):
                constructed_url = local_url
            elif local_url and artist_id:
                constructed_url = self._build_api_media_cover_url(artist_id, local_url, size)
            else:
                continue

            if not result[cover_type]:
                result[cover_type] = constructed_url

        return result
