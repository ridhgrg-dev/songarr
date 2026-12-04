import asyncio
import logging
import os
import random
import re
import shutil
import tempfile
import time
import zipfile
from collections.abc import AsyncGenerator
from pathlib import Path
from typing import Any

import aiofiles

from api.v1.schemas.local_files import (
    FormatInfo,
    LocalAlbumMatch,
    LocalAlbumSummary,
    LocalMixAlbum,
    LocalPaginatedResponse,
    LocalStorageStats,
    LocalTrackInfo,
)
from api.v1.schemas.settings import LocalFilesVerifyResponse
from core.exceptions import ExternalServiceError, ResourceNotFoundError
from infrastructure.cache.cache_keys import LOCAL_FILES_PREFIX, lidarr_raw_albums_key
from infrastructure.cache.memory_cache import CacheInterface
from infrastructure.cover_urls import prefer_release_group_cover_url
from infrastructure.constants import STREAM_CHUNK_SIZE
from infrastructure.resilience.retry import CircuitOpenError
from infrastructure.serialization import to_jsonable
from repositories.protocols import LidarrRepositoryProtocol
from services.preferences_service import PreferencesService

logger = logging.getLogger(__name__)

AUDIO_EXTENSIONS: set[str] = {
    ".flac", ".mp3", ".ogg", ".m4a", ".aac", ".wav", ".wma", ".opus",
}

CONTENT_TYPE_MAP: dict[str, str] = {
    ".flac": "audio/flac",
    ".mp3": "audio/mpeg",
    ".ogg": "audio/ogg",
    ".m4a": "audio/mp4",
    ".aac": "audio/aac",
    ".wav": "audio/wav",
    ".wma": "audio/x-ms-wma",
    ".opus": "audio/opus",
}

_INVALID_FILENAME_CHARS = re.compile(r'[\x00-\x1f\\/:*?"<>|]')


def sanitize_filename(name: str) -> str:
    """Replace characters that are invalid in filenames across OS platforms."""
    return _INVALID_FILENAME_CHARS.sub("_", name).strip() or "Untitled"


class LocalFilesService:
    _DEFAULT_STORAGE_STATS_TTL = 600
    _ALBUM_LIST_TTL = 600
    _MIX_OPTIONS_TTL = 600
    _CATALOG_REFRESH_INTERVAL = 5
    _ALBUM_LIST_KEY = f"{LOCAL_FILES_PREFIX}all_albums"
    _MIX_OPTIONS_KEY = f"{LOCAL_FILES_PREFIX}mix_options"
    _DEFAULT_RECENTLY_ADDED_TTL = 300

    def __init__(
        self,
        lidarr_repo: LidarrRepositoryProtocol,
        preferences_service: PreferencesService,
        cache: CacheInterface,
    ):
        self._lidarr = lidarr_repo
        self._preferences = preferences_service
        self._cache = cache
        self._album_cache_lock = asyncio.Lock()
        self._last_catalog_refresh: float | None = None
        self._storage_stats_lock = asyncio.Lock()
        self._mix_album_slots = asyncio.Semaphore(4)

    def _get_config(self) -> tuple[str, str]:
        settings = self._preferences.get_local_files_connection()
        return settings.music_path, settings.lidarr_root_path

    def _get_recently_added_ttl(self) -> int:
        try:
            return self._preferences.get_advanced_settings().cache_ttl_local_files_recently_added
        except Exception:  # noqa: BLE001
            return self._DEFAULT_RECENTLY_ADDED_TTL

    def _get_storage_stats_ttl(self) -> int:
        try:
            return self._preferences.get_advanced_settings().cache_ttl_local_files_storage_stats
        except Exception:  # noqa: BLE001
            return self._DEFAULT_STORAGE_STATS_TTL

    def _remap_path(self, lidarr_path: str) -> Path:
        music_path, lidarr_root = self._get_config()
        lidarr_root = lidarr_root.rstrip("/")
        lidarr_root_parts = Path(lidarr_root).parts
        lidarr_path_obj = Path(lidarr_path)
        lidarr_path_parts = lidarr_path_obj.parts

        if (
            len(lidarr_path_parts) >= len(lidarr_root_parts)
            and lidarr_path_parts[: len(lidarr_root_parts)] == lidarr_root_parts
        ):
            relative = Path(*lidarr_path_parts[len(lidarr_root_parts):])
        else:
            relative = Path(lidarr_path.lstrip("/"))
        return Path(music_path) / relative

    async def _fetch_all_albums(self) -> list[dict[str, Any]]:
        cache_key = self._ALBUM_LIST_KEY
        cached = await self._cache.get(cache_key)
        if cached is not None:
            return cached
        async with self._album_cache_lock:
            cached = await self._cache.get(cache_key)
            if cached is not None:
                return cached
            return await self._load_all_albums()

    async def refresh_catalog(self) -> None:
        async with self._album_cache_lock:
            now = time.monotonic()
            if self._last_catalog_refresh is not None and now - self._last_catalog_refresh < self._CATALOG_REFRESH_INTERVAL:
                return
            await self._cache.delete(lidarr_raw_albums_key())
            await self._cache.delete(self._MIX_OPTIONS_KEY)
            await self._load_all_albums(allow_stale=False)
            await self._cache.clear_prefix(f"{LOCAL_FILES_PREFIX}recently_added:")
            music_path, _ = self._get_config()
            await self._cache.delete(f"local_files_storage_stats:{Path(music_path)}")
            self._last_catalog_refresh = now

    async def _load_all_albums(self, *, allow_stale: bool = True) -> list[dict[str, Any]]:
        cache_key = self._ALBUM_LIST_KEY
        try:
            data = await self._lidarr.get_all_albums()
        except (ExternalServiceError, CircuitOpenError, ConnectionError, OSError):
            if not allow_stale:
                raise
            # Serve the last cached data if Lidarr is unavailable.
            try:
                stale = await self._cache.get(f"{cache_key}:stale")
            except Exception:  # noqa: BLE001
                stale = None
            if stale is not None:
                return stale
            raise
        result = data or []
        await self._cache.set(cache_key, result, ttl_seconds=self._ALBUM_LIST_TTL)
        # Keep a longer-lived fallback copy for 24 hours, including an empty library.
        await self._cache.set(f"{cache_key}:stale", result, ttl_seconds=86400)
        return result

    def _resolve_and_validate_path(self, lidarr_path: str) -> Path:
        music_path, _ = self._get_config()
        resolved = self._remap_path(lidarr_path)
        canonical = resolved.resolve()
        music_root = Path(music_path).resolve()

        if not canonical.is_relative_to(music_root):
            raise PermissionError("Path outside music directory")
        if not canonical.exists():
            raise ResourceNotFoundError(f"File not found: {canonical.name}")
        return canonical

    async def get_track_file_path(self, track_file_id: int) -> str:
        try:
            data = await self._lidarr.get_track_file(track_file_id)
            if not data:
                raise ResourceNotFoundError(f"Track file {track_file_id} not found in Lidarr")
            path = data.get("path", "")
            return path
        except ResourceNotFoundError:
            raise
        except Exception as e:  # noqa: BLE001
            raise ExternalServiceError(f"Failed to get track file from Lidarr: {e}")

    async def head_track(self, track_file_id: int) -> dict[str, str]:
        lidarr_path = await self.get_track_file_path(track_file_id)
        file_path = self._resolve_and_validate_path(lidarr_path)

        suffix = file_path.suffix.lower()
        if suffix not in AUDIO_EXTENSIONS:
            raise ExternalServiceError(
                f"Unsupported audio format: {suffix or 'unknown'}"
            )

        try:
            stat_result = await asyncio.to_thread(file_path.stat)
        except OSError as exc:
            raise ResourceNotFoundError(
                f"Cannot access file: {file_path.name} ({exc})"
            )

        content_type = CONTENT_TYPE_MAP.get(suffix, "application/octet-stream")
        return {
            "Content-Type": content_type,
            "Content-Length": str(stat_result.st_size),
            "Accept-Ranges": "bytes",
        }

    async def stream_track(
        self,
        track_file_id: int,
        range_header: str | None = None,
    ) -> tuple[AsyncGenerator[bytes, None], dict[str, str], int]:
        lidarr_path = await self.get_track_file_path(track_file_id)
        file_path = self._resolve_and_validate_path(lidarr_path)

        suffix = file_path.suffix.lower()
        if suffix not in AUDIO_EXTENSIONS:
            raise ExternalServiceError(
                f"Unsupported audio format: {suffix or 'unknown'}"
            )

        try:
            stat_result = await asyncio.to_thread(file_path.stat)
        except OSError as exc:
            raise ResourceNotFoundError(
                f"Cannot access file: {file_path.name} ({exc})"
            )

        file_size = stat_result.st_size
        content_type = CONTENT_TYPE_MAP.get(suffix, "application/octet-stream")

        if range_header and range_header.startswith("bytes="):
            range_spec = range_header[6:]
            start_str, _, end_str = range_spec.partition("-")

            try:
                if not start_str and end_str:
                    suffix_len = int(end_str)
                    start = max(0, file_size - suffix_len)
                    end = file_size - 1
                elif start_str and not end_str:
                    start = int(start_str)
                    end = file_size - 1
                elif start_str and end_str:
                    start = int(start_str)
                    end = int(end_str)
                else:
                    raise ValueError("Empty range")
            except ValueError:
                return self._iter_file(file_path, 0, file_size), {
                    "Content-Type": content_type,
                    "Content-Length": str(file_size),
                    "Accept-Ranges": "bytes",
                }, 200

            end = min(end, file_size - 1)
            if start < 0 or start > end or start >= file_size:
                raise ExternalServiceError(
                    f"Range not satisfiable: {range_header} (file size: {file_size})"
                )

            length = end - start + 1

            headers = {
                "Content-Type": content_type,
                "Content-Length": str(length),
                "Content-Range": f"bytes {start}-{end}/{file_size}",
                "Accept-Ranges": "bytes",
            }
            return self._iter_file(file_path, start, length), headers, 206

        headers = {
            "Content-Type": content_type,
            "Content-Length": str(file_size),
            "Accept-Ranges": "bytes",
        }
        return self._iter_file(file_path, 0, file_size), headers, 200

    async def _iter_file(
        self, path: Path, offset: int, length: int
    ) -> AsyncGenerator[bytes, None]:
        remaining = length
        try:
            async with aiofiles.open(path, "rb") as f:
                await f.seek(offset)
                while remaining > 0:
                    chunk_size = min(STREAM_CHUNK_SIZE, remaining)
                    data = await f.read(chunk_size)
                    if not data:
                        break
                    remaining -= len(data)
                    yield data
        except OSError as exc:
            logger.warning(
                "Local file read error mid-stream",
                extra={"path": str(path), "error": str(exc)},
            )

    async def get_album_track_files(
        self, lidarr_album_id: int
    ) -> list[dict[str, Any]]:
        data = await self._lidarr.get_track_files_by_album(lidarr_album_id)
        if not data:
            return []

        track_files = []
        for tf in data:
            path_str: str = tf.get("path", "")
            suffix = Path(path_str).suffix.lower().lstrip(".")
            quality = tf.get("quality", {})
            quality_detail = quality.get("quality", {})

            track_files.append({
                "track_file_id": tf.get("id"),
                "path": path_str,
                "size_bytes": tf.get("size", 0),
                "format": suffix if suffix else "unknown",
                "bitrate": quality_detail.get("bitrate"),
                "date_added": tf.get("dateAdded"),
            })

        return track_files

    async def _build_track_list(
        self, album_id: int
    ) -> tuple[list[LocalTrackInfo], int, dict[str, int]]:
        tracks, track_files = await asyncio.gather(
            self._lidarr.get_album_tracks(album_id),
            self.get_album_track_files(album_id),
        )

        file_map: dict[int, dict[str, Any]] = {
            tf["track_file_id"]: tf for tf in track_files if tf.get("track_file_id")
        }

        result: list[LocalTrackInfo] = []
        total_size = 0
        format_counts: dict[str, int] = {}

        for track in tracks:
            tf_id = track.get("track_file_id")
            has_file = track.get("has_file", False)
            if not has_file or not tf_id:
                continue

            tf = file_map.get(tf_id, {})
            fmt = tf.get("format", "unknown")
            size = tf.get("size_bytes", 0)
            total_size += size
            format_counts[fmt] = format_counts.get(fmt, 0) + 1

            raw_track_num = track.get("track_number") or track.get("position") or 0
            raw_disc_num = track.get("disc_number", 1) or 1
            try:
                track_num = int(raw_track_num)
            except (TypeError, ValueError):
                track_num = 0
            try:
                disc_num = int(raw_disc_num)
            except (TypeError, ValueError):
                disc_num = 1

            result.append(LocalTrackInfo(
                track_file_id=tf_id,
                title=track.get("title", "Unknown"),
                track_number=track_num,
                disc_number=disc_num,
                duration_seconds=(track.get("duration_ms", 0) or 0) / 1000.0,
                size_bytes=size,
                format=fmt,
                bitrate=tf.get("bitrate"),
                date_added=tf.get("date_added"),
            ))

        return result, total_size, format_counts

    async def match_album_by_mbid(
        self, musicbrainz_id: str
    ) -> LocalAlbumMatch:
        album_data = await self._lidarr.get_album_details(musicbrainz_id)
        if not album_data:
            return LocalAlbumMatch(found=False)

        album_id: int = album_data.get("id", 0)
        if not album_id:
            return LocalAlbumMatch(found=False)

        result_tracks, total_size, format_counts = await self._build_track_list(album_id)
        primary_format = max(format_counts, key=lambda k: format_counts[k]) if format_counts else None

        return LocalAlbumMatch(
            found=bool(result_tracks),
            lidarr_album_id=album_id,
            tracks=result_tracks,
            total_size_bytes=total_size,
            primary_format=primary_format,
        )

    async def get_download_track(self, track_file_id: int) -> tuple[Path, str, str]:
        """Resolve a track file for download. Returns (path, filename, media_type)."""
        lidarr_path = await self.get_track_file_path(track_file_id)
        file_path = self._resolve_and_validate_path(lidarr_path)
        suffix = file_path.suffix.lower()
        if suffix not in AUDIO_EXTENSIONS:
            raise ExternalServiceError(f"Unsupported audio format: {suffix}")
        media_type = CONTENT_TYPE_MAP.get(suffix, "application/octet-stream")
        filename = file_path.name
        return file_path, filename, media_type

    async def create_album_zip(self, album_id: int) -> tuple[Path, str]:
        """Build a ZIP of all tracks in an album. Returns (zip_path, zip_filename)."""
        album_data = await self._lidarr.get_album_by_id(album_id)
        if not album_data:
            raise ResourceNotFoundError(f"Album {album_id} not found in Lidarr")

        album_title = album_data.get("title") or "Unknown Album"
        artist_data = album_data.get("artist") or {}
        artist_name = artist_data.get("artistName") or "Unknown Artist"

        result_tracks, _, _ = await self._build_track_list(album_id)
        if not result_tracks:
            raise ResourceNotFoundError(f"No track files found for album {album_id}")

        # Pre-resolve all paths in the async context
        resolved: list[tuple[Path, LocalTrackInfo]] = []
        for track in result_tracks:
            try:
                lidarr_path = await self.get_track_file_path(track.track_file_id)
                file_path = self._resolve_and_validate_path(lidarr_path)
                resolved.append((file_path, track))
            except (ResourceNotFoundError, PermissionError, ExternalServiceError):
                logger.warning(
                    "Skipping track %s in album %s ZIP",
                    track.track_file_id,
                    album_id,
                )
                continue

        if not resolved:
            raise ResourceNotFoundError(f"No accessible files for album {album_id}")

        zip_filename = sanitize_filename(f"{artist_name} - {album_title}.zip")
        tmp_path = await asyncio.to_thread(self._write_zip_sync, resolved)
        return tmp_path, zip_filename

    async def create_album_zip_by_mbid(self, mbid: str) -> tuple[Path, str]:
        """Build a ZIP by MusicBrainz release-group ID."""
        album_data = await self._lidarr.get_album_by_mbid(mbid)
        if not album_data:
            raise ResourceNotFoundError(f"Album with MBID {mbid} not found in Lidarr")
        album_id = album_data.get("id")
        if not album_id:
            raise ResourceNotFoundError(f"Album with MBID {mbid} has no Lidarr ID")
        return await self.create_album_zip(album_id)

    @staticmethod
    def _write_zip_sync(
        resolved: list[tuple[Path, "LocalTrackInfo"]],
    ) -> Path:
        tmp = tempfile.NamedTemporaryFile(suffix=".zip", delete=False)
        try:
            multi_disc = len({t.disc_number for _, t in resolved}) > 1
            with zipfile.ZipFile(tmp, "w", zipfile.ZIP_STORED) as zf:
                for file_path, track in sorted(
                    resolved, key=lambda r: (r[1].disc_number, r[1].track_number)
                ):
                    ext = file_path.suffix.lower()
                    title = sanitize_filename(track.title)
                    if multi_disc:
                        arcname = f"{track.disc_number:02d}-{track.track_number:02d} {title}{ext}"
                    else:
                        arcname = f"{track.track_number:02d} {title}{ext}"
                    zf.write(file_path, arcname)
            tmp.close()
            return Path(tmp.name)
        except BaseException:
            tmp.close()
            Path(tmp.name).unlink(missing_ok=True)
            raise

    def _library_album_to_summary(
        self, item: Any, album_id: int, track_file_count: int
    ) -> LocalAlbumSummary:
        artist_data = item.get("artist", {})
        year = None
        if date := item.get("releaseDate"):
            try:
                year = int(date.split("-")[0])
            except ValueError:
                pass

        mbid = item.get("foreignAlbumId", "")
        cover_url = None
        images = item.get("images", [])
        for img in images:
            if img.get("coverType") == "cover":
                cover_url = img.get("remoteUrl") or img.get("url")
                break
        if not cover_url and images:
            cover_url = images[0].get("remoteUrl") or images[0].get("url")
        cover_url = prefer_release_group_cover_url(mbid, cover_url, size=500)

        total_size = item.get("statistics", {}).get("sizeOnDisk", 0)

        return LocalAlbumSummary(
            lidarr_album_id=album_id,
            musicbrainz_id=mbid,
            name=item.get("title", "Unknown"),
            artist_name=artist_data.get("artistName", "Unknown"),
            artist_mbid=artist_data.get("foreignArtistId"),
            year=year,
            track_count=track_file_count,
            total_size_bytes=total_size,
            cover_url=cover_url,
            date_added=item.get("added"),
        )

    async def get_albums(
        self,
        limit: int = 50,
        offset: int = 0,
        sort_by: str = "name",
        sort_order: str = "asc",
        search_query: str | None = None,
    ) -> LocalPaginatedResponse:
        all_albums = await self._fetch_all_albums()

        albums_with_files: list[dict[str, Any]] = []
        for item in all_albums:
            stats = item.get("statistics", {})
            track_file_count = stats.get("trackFileCount", 0)
            if track_file_count > 0:
                albums_with_files.append(item)

        if search_query:
            q = search_query.lower()
            albums_with_files = [
                a for a in albums_with_files
                if q in a.get("title", "").lower()
                or q in a.get("artist", {}).get("artistName", "").lower()
            ]

        descending = sort_order == "desc"
        if sort_by == "date_added":
            albums_with_files.sort(
                key=lambda a: a.get("added", "") or "",
                reverse=descending,
            )
        elif sort_by == "year":
            albums_with_files.sort(
                key=lambda a: a.get("releaseDate", "") or "",
                reverse=descending,
            )
        else:
            albums_with_files.sort(
                key=lambda a: a.get("title", "").lower(),
                reverse=descending,
            )

        total = len(albums_with_files)
        page_items = albums_with_files[offset : offset + limit]

        summaries = [
            self._library_album_to_summary(
                item,
                item.get("id", 0),
                item.get("statistics", {}).get("trackFileCount", 0),
            )
            for item in page_items
        ]

        return LocalPaginatedResponse(
            items=summaries, total=total, offset=offset, limit=limit
        )

    async def get_album_tracks_by_id(
        self, lidarr_album_id: int
    ) -> list[LocalTrackInfo]:
        result, _, _ = await self._build_track_list(lidarr_album_id)
        return result

    async def search(self, query: str) -> list[LocalAlbumSummary]:
        result = await self.get_albums(
            limit=50, offset=0, search_query=query
        )
        return result.items

    async def get_recently_added(
        self, limit: int = 20
    ) -> list[LocalAlbumSummary]:
        ttl_seconds = self._get_recently_added_ttl()
        cache_key = f"{LOCAL_FILES_PREFIX}recently_added:{limit}"
        cached = await self._cache.get(cache_key)
        if isinstance(cached, list):
            try:
                return [
                    LocalAlbumSummary(**item)
                    for item in cached
                    if isinstance(item, dict)
                ]
            except (TypeError, ValueError):
                logger.debug("Ignoring invalid cached recently-added payload")

        recently_imported = await self._lidarr.get_recently_imported(limit=limit)
        if not recently_imported:
            await self._cache.set(
                cache_key, [], ttl_seconds=ttl_seconds
            )
            return []

        all_albums = await self._fetch_all_albums()
        album_lookup: dict[str, dict[str, Any]] = {}
        for album in all_albums:
            mbid = album.get("foreignAlbumId")
            if mbid:
                album_lookup[mbid] = album

        summaries: list[LocalAlbumSummary] = []
        for lib_album in recently_imported:
            mbid = lib_album.musicbrainz_id
            full = album_lookup.get(mbid) if mbid else None
            if full:
                stats = full.get("statistics", {})
                if stats.get("trackFileCount", 0) == 0:
                    continue
                summaries.append(
                    self._library_album_to_summary(
                        full,
                        full.get("id", 0),
                        stats.get("trackFileCount", 0),
                    )
                )
            else:
                summaries.append(
                    LocalAlbumSummary(
                        lidarr_album_id=0,
                        musicbrainz_id=mbid or "",
                        name=lib_album.album or "Unknown",
                        artist_name=lib_album.artist,
                        artist_mbid=lib_album.artist_mbid,
                        year=lib_album.year,
                        cover_url=lib_album.cover_url,
                        date_added=str(lib_album.date_added) if lib_album.date_added else None,
                    )
                )

        await self._cache.set(
            cache_key,
            [to_jsonable(summary) for summary in summaries],
            ttl_seconds=ttl_seconds,
        )
        return summaries

    async def get_mix_options(self) -> dict[str, Any]:
        """Return available genres and decades in the local library for instant mix filtering."""
        cached = await self._cache.get(self._MIX_OPTIONS_KEY)
        if isinstance(cached, dict):
            return cached

        albums = [
            album for album in await self._fetch_all_albums()
            if album.get("id") and album.get("statistics", {}).get("trackFileCount", 0) > 0
        ]
        genre_counts: dict[str, int] = {}
        decade_counts: dict[int, int] = {}
        for album in albums:
            raw_genres = list(album.get("genres") or [])
            artist = album.get("artist") or {}
            if not raw_genres and artist.get("genres"):
                raw_genres = list(artist.get("genres") or [])
            seen_for_album: set[str] = set()
            for g in raw_genres:
                name = str(g).strip()
                if not name:
                    continue
                low = name.lower()
                if low in seen_for_album:
                    continue
                seen_for_album.add(low)
                genre_counts[name] = genre_counts.get(name, 0) + 1

            rel = str(album.get("releaseDate") or "")
            if len(rel) >= 4 and rel[:4].isdigit():
                dec = (int(rel[:4]) // 10) * 10
                if 1940 <= dec <= 2030:
                    decade_counts[dec] = decade_counts.get(dec, 0) + 1

        top_genres = [
            {"name": name, "count": count}
            for name, count in sorted(genre_counts.items(), key=lambda item: (-item[1], item[0].lower()))[:18]
        ]
        top_decades = [
            {"decade": dec, "count": count}
            for dec, count in sorted(decade_counts.items(), key=lambda item: -item[0])
        ]
        result = {"genres": top_genres, "decades": top_decades}
        await self._cache.set(self._MIX_OPTIONS_KEY, result, ttl_seconds=self._MIX_OPTIONS_TTL)
        return result

    async def get_mix(
        self,
        mode: str,
        *,
        genre: str | None = None,
        decade: int | None = None,
        vibe: str | None = None,
        duration_minutes: int | None = None,
    ) -> list[LocalMixAlbum]:
        if duration_minutes is None:
            album_limit = 8
            tracks_per_album = 2
        else:
            target_tracks = max(4, min(30, round(duration_minutes / 3.5)))
            album_limit = max(4, min(12, (target_tracks + 1) // 2))
            tracks_per_album = max(1, min(4, (target_tracks + album_limit - 1) // album_limit))

        def _album_genres_lower(album: dict[str, Any]) -> list[str]:
            raw = list(album.get("genres") or [])
            artist = album.get("artist") or {}
            if artist.get("genres"):
                raw.extend(artist.get("genres") or [])
            return [str(g).strip().lower() for g in raw if str(g).strip()]

        if mode == "recent":
            try:
                recent = await self.get_recently_added(limit=max(16, album_limit * 2))
            except (ExternalServiceError, CircuitOpenError, ConnectionError, OSError):
                recent = []
            candidates = [album for album in recent if album.lidarr_album_id > 0][:album_limit]
            if not candidates:
                added = await self.get_albums(limit=album_limit, sort_by="date_added", sort_order="desc")
                candidates = added.items
        else:
            albums = [
                album for album in await self._fetch_all_albums()
                if album.get("id") and album.get("statistics", {}).get("trackFileCount", 0) > 0
            ]
            if mode == "genre" and genre and albums:
                want = genre.strip().lower()
                matched = [a for a in albums if any(want in g for g in _album_genres_lower(a))]
                pool = matched or albums
                chosen = random.sample(pool, k=min(album_limit, len(pool)))
            elif mode == "time_vibe" and albums:
                vibe_keywords: dict[str, tuple[str, ...]] = {
                    "morning": ("pop", "indie", "funk", "disco", "afrobeats", "dance", "soul", "acoustic"),
                    "focus": ("ambient", "lo-fi", "lofi", "electronic", "classical", "instrumental", "jazz", "synthwave"),
                    "evening": ("r&b", "soul", "jazz", "indie", "alternative", "folk", "chill", "blues"),
                    "late_night": ("r&b", "hip hop", "rap", "trap", "electronic", "ambient", "synthwave", "lo-fi", "trip"),
                }
                kws = vibe_keywords.get((vibe or "evening").lower(), vibe_keywords["evening"])
                matched = [
                    a for a in albums
                    if any(any(kw in g for kw in kws) for g in _album_genres_lower(a))
                ]
                pool = matched if len(matched) >= 2 else albums
                chosen = random.sample(pool, k=min(album_limit, len(pool)))
            elif mode == "artist_radio" and albums:
                by_artist: dict[str, list[dict[str, Any]]] = {}
                for album in albums:
                    artist_name = (album.get("artist") or {}).get("artistName") or "Unknown"
                    by_artist.setdefault(artist_name, []).append(album)
                multi = [group for group in by_artist.values() if len(group) >= 2]
                pool = random.choice(multi) if multi else random.choice(list(by_artist.values()))
                chosen = random.sample(pool, k=min(max(6, album_limit), len(pool)))
                tracks_per_album = max(3, tracks_per_album)
            elif mode == "decade" and albums:
                if decade is not None:
                    matched = [
                        a for a in albums
                        if len(str(a.get("releaseDate") or "")) >= 4
                        and str(a.get("releaseDate"))[:4].isdigit()
                        and decade <= int(str(a.get("releaseDate"))[:4]) < decade + 10
                    ]
                    pool = matched or albums
                else:
                    by_decade: dict[int, list[dict[str, Any]]] = {}
                    for album in albums:
                        rel = str(album.get("releaseDate") or "")
                        if len(rel) >= 4 and rel[:4].isdigit():
                            dec = (int(rel[:4]) // 10) * 10
                            by_decade.setdefault(dec, []).append(album)
                    rich_decades = [group for group in by_decade.values() if len(group) >= 3]
                    pool = random.choice(rich_decades) if rich_decades else albums
                chosen = random.sample(pool, k=min(album_limit, len(pool)))
            elif mode == "commute":
                chosen = random.sample(albums, k=min(5, len(albums)))
                tracks_per_album = 1
            else:
                chosen = random.sample(albums, k=min(album_limit, len(albums)))

            candidates = [
                self._library_album_to_summary(album, album["id"], album["statistics"]["trackFileCount"])
                for album in chosen
            ]

        async def tracks_for(album: LocalAlbumSummary) -> LocalMixAlbum:
            async with self._mix_album_slots:
                tracks = await self.get_album_tracks_by_id(album.lidarr_album_id)
            playable = [track for track in tracks if f".{track.format}" in AUDIO_EXTENSIONS]
            selection = (
                random.sample(playable, k=min(tracks_per_album, len(playable)))
                if mode != "recent"
                else sorted(playable, key=lambda track: (track.disc_number, track.track_number))[:tracks_per_album]
            )
            return LocalMixAlbum(album=album, tracks=selection)

        results = await asyncio.gather(*(tracks_for(album) for album in candidates))
        return [result for result in results if result.tracks]

    async def get_storage_stats(self) -> LocalStorageStats:
        music_path, _ = self._get_config()
        root = Path(music_path)
        cache_key = f"local_files_storage_stats:{root}"

        async with self._storage_stats_lock:
            cached = await self._cache.get(cache_key)
            if isinstance(cached, dict):
                try:
                    return LocalStorageStats(**cached)
                except (TypeError, ValueError):
                    logger.debug("Ignoring invalid cached local storage stats payload")

            stats = await asyncio.to_thread(self._scan_storage_sync, root)
            if stats is None:
                return LocalStorageStats()
            await self._cache.set(
                cache_key, to_jsonable(stats), ttl_seconds=self._get_storage_stats_ttl()
            )
            return stats

    def _scan_storage_sync(self, root: Path) -> LocalStorageStats | None:
        if not root.is_dir():
            return None
        total_tracks = 0
        total_size = 0
        format_breakdown: dict[str, dict[str, int]] = {}
        album_dirs: set[str] = set()
        artist_dirs: set[str] = set()

        def _walk_fast(dir_path: str, rel_parts: tuple[str, ...]) -> None:
            nonlocal total_tracks, total_size
            try:
                with os.scandir(dir_path) as it:
                    for entry in it:
                        try:
                            if entry.is_dir(follow_symlinks=False):
                                _walk_fast(entry.path, (*rel_parts, entry.name))
                            elif entry.is_file(follow_symlinks=False):
                                name = entry.name
                                dot = name.rfind(".")
                                if dot == -1:
                                    continue
                                ext = name[dot:].lower()
                                if ext not in AUDIO_EXTENSIONS:
                                    continue
                                total_tracks += 1
                                if rel_parts:
                                    artist_dirs.add(rel_parts[0])
                                if len(rel_parts) >= 2:
                                    album_dirs.add(f"{rel_parts[0]}/{rel_parts[1]}")
                                sz = entry.stat(follow_symlinks=False).st_size
                                total_size += sz
                                fmt = ext[1:]
                                bucket = format_breakdown.get(fmt)
                                if bucket is None:
                                    format_breakdown[fmt] = {"count": 1, "size_bytes": sz}
                                else:
                                    bucket["count"] += 1
                                    bucket["size_bytes"] += sz
                        except OSError:
                            continue
            except PermissionError:
                logger.warning("Permission denied scanning music directory: %s", dir_path)

        _walk_fast(str(root), ())

        disk = shutil.disk_usage(root)

        typed_breakdown: dict[str, FormatInfo] = {}
        for fmt_name, fmt_data in format_breakdown.items():
            typed_breakdown[fmt_name] = FormatInfo(
                count=fmt_data["count"],
                size_bytes=fmt_data["size_bytes"],
                size_human=self._human_size(fmt_data["size_bytes"]),
            )

        return LocalStorageStats(
            total_tracks=total_tracks,
            total_albums=len(album_dirs),
            total_artists=len(artist_dirs),
            total_size_bytes=total_size,
            total_size_human=self._human_size(total_size),
            disk_free_bytes=disk.free,
            disk_free_human=self._human_size(disk.free),
            format_breakdown=typed_breakdown,
        )

    @staticmethod
    def _human_size(size_bytes: int) -> str:
        size = float(size_bytes)
        for unit in ("B", "KB", "MB", "GB", "TB"):
            if abs(size) < 1024.0:
                return f"{size:.1f} {unit}"
            size /= 1024.0
        return f"{size:.1f} PB"

    async def verify_path(self, music_path_str: str) -> LocalFilesVerifyResponse:
        return await asyncio.to_thread(self._verify_path_sync, music_path_str)

    def _verify_path_sync(self, music_path_str: str) -> LocalFilesVerifyResponse:
        music_path = Path(music_path_str)
        if not music_path.exists():
            return LocalFilesVerifyResponse(success=False, message=f"Path does not exist: {music_path_str}")
        if not music_path.is_dir():
            return LocalFilesVerifyResponse(success=False, message=f"Path is not a directory: {music_path_str}")
        if not os.access(music_path, os.R_OK):
            return LocalFilesVerifyResponse(success=False, message=f"Path is not readable: {music_path_str}")

        track_count = 0
        try:
            for _root, _dirs, files in os.walk(music_path):
                track_count += sum(1 for f in files if Path(f).suffix.lower() in AUDIO_EXTENSIONS)
                if track_count > 50000:
                    break
        except PermissionError:
            return LocalFilesVerifyResponse(success=False, message="Permission denied while scanning directory")

        return LocalFilesVerifyResponse(
            success=True,
            message=f"Connected, found {track_count:,} audio files",
            track_count=track_count,
        )
