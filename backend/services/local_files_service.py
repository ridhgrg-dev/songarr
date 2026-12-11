import asyncio
import difflib
import logging
import os
import random
import re
import shutil
import tempfile
import time
import unicodedata
import zipfile
from collections.abc import AsyncGenerator
from pathlib import Path
from typing import Any

import aiofiles

from api.v1.schemas.local_files import (
    FormatInfo,
    LocalAlbumMatch,
    LocalAlbumSummary,
    LocalArtistsPaginatedResponse,
    LocalArtistSummary,
    LocalGenreInfo,
    LocalMixAlbum,
    LocalPaginatedResponse,
    LocalRadioResponse,
    LocalSongItem,
    LocalSongsPaginatedResponse,
    LocalStorageStats,
    LocalSuggestionCard,
    LocalSuggestionsResponse,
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
_TRACK_PREFIX_RE = re.compile(r"^\s*(?:\d{1,2}[-.]\s*)?\d{1,3}\s*[-._)]\s*")
_NON_WORD_RE = re.compile(r"[^\w\s]+")


def _extract_album_genres(item: dict[str, Any]) -> list[str]:
    """Extract deduplicated, cleaned genre names from an album and its artist."""
    raw = list(item.get("genres") or []) + list((item.get("artist") or {}).get("genres") or [])
    seen: set[str] = set()
    genres: list[str] = []
    for entry in raw:
        if not isinstance(entry, str):
            continue
        cleaned = " ".join(entry.strip().split())
        if not cleaned:
            continue
        key = cleaned.lower()
        if key in seen:
            continue
        seen.add(key)
        genres.append(cleaned)
    return genres


def _decade_label(decade: int) -> str:
    if decade >= 2000:
        return f"{decade}s"
    return f"{decade % 100:02d}s"


def sanitize_filename(name: str) -> str:
    """Replace characters that are invalid in filenames across OS platforms."""
    return _INVALID_FILENAME_CHARS.sub("_", name).strip() or "Untitled"


def _normalize_search_text(text: str) -> str:
    """Fold accents, punctuation, and case for forgiving music search."""
    decomposed = unicodedata.normalize("NFKD", text or "")
    stripped = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    cleaned = _NON_WORD_RE.sub(" ", stripped.lower())
    return " ".join(cleaned.split())


def _fast_match_score(query_norm: str, tokens: list[str], primary_norm: str, haystack_norm: str) -> float:
    """Fast O(n) substring/token match score (>0 if matched, 0 if not)."""
    if not query_norm or not haystack_norm:
        return 0.0
    if primary_norm == query_norm:
        return 100.0
    if primary_norm.startswith(query_norm):
        return 88.0
    if query_norm in primary_norm:
        return 76.0
    if tokens and all(tok in primary_norm for tok in tokens):
        return 68.0
    if query_norm in haystack_norm:
        return 58.0
    if tokens and all(tok in haystack_norm for tok in tokens):
        return 50.0
    return 0.0


def _fuzzy_match_score(query_norm: str, tokens: list[str], primary_norm: str) -> float:
    """Typo-tolerant fallback score, only invoked when fast substring search finds few hits."""
    if len(query_norm) < 3 or not primary_norm:
        return 0.0
    # Quick length gate before SequenceMatcher
    if abs(len(primary_norm) - len(query_norm)) <= max(4, len(query_norm)):
        ratio = difflib.SequenceMatcher(None, query_norm, primary_norm).ratio()
        if ratio >= 0.72:
            return 30.0 * ratio
    primary_words = primary_norm.split()
    if tokens and all(
        any(
            tok in w
            or (abs(len(w) - len(tok)) <= 2 and difflib.SequenceMatcher(None, tok, w).ratio() >= 0.76)
            for w in primary_words
        )
        for tok in tokens
    ):
        return 35.0
    return 0.0


class LocalFilesService:
    _DEFAULT_STORAGE_STATS_TTL = 600
    _ALBUM_LIST_TTL = 600
    _CATALOG_REFRESH_INTERVAL = 5
    _ALBUM_LIST_KEY = f"{LOCAL_FILES_PREFIX}all_albums"
    _SONG_INDEX_KEY = f"{LOCAL_FILES_PREFIX}song_index"
    _SEARCH_CATALOG_KEY = f"{LOCAL_FILES_PREFIX}search_catalog"
    _TRACK_PATH_PREFIX = f"{LOCAL_FILES_PREFIX}track_path:"
    _TRACK_PATH_TTL = 900
    _SONG_INDEX_TTL = 3600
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
        self._song_index_lock = asyncio.Lock()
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
            await self._cache.delete(self._SONG_INDEX_KEY)
            await self._cache.delete(self._SEARCH_CATALOG_KEY)
            await self._load_all_albums(allow_stale=False)
            await self._cache.clear_prefix(f"{LOCAL_FILES_PREFIX}recently_added:")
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
        # LocalFilesService only needs albums that actually have files on disk.
        result = [
            album
            for album in (data or [])
            if isinstance(album, dict)
            and (
                "statistics" not in album
                or (album.get("statistics") or {}).get("trackFileCount", 0) > 0
            )
        ]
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

    async def get_track_file_path(
        self, track_file_id: int, *, bypass_cache: bool = False
    ) -> str:
        cache_key = f"{self._TRACK_PATH_PREFIX}{track_file_id}"
        if not bypass_cache:
            cached = await self._cache.get(cache_key)
            if isinstance(cached, str) and cached:
                return cached
        try:
            data = await self._lidarr.get_track_file(track_file_id)
            if not data:
                raise ResourceNotFoundError(f"Track file {track_file_id} not found in Lidarr")
            path = data.get("path", "")
            if path:
                await self._cache.set(cache_key, path, ttl_seconds=self._TRACK_PATH_TTL)
            return path
        except ResourceNotFoundError:
            raise
        except Exception as e:  # noqa: BLE001
            raise ExternalServiceError(f"Failed to get track file from Lidarr: {e}")

    async def _resolve_track_file(self, track_file_id: int) -> Path:
        lidarr_path = await self.get_track_file_path(track_file_id)
        try:
            return self._resolve_and_validate_path(lidarr_path)
        except ResourceNotFoundError:
            # File may have been moved/upgraded by Lidarr; invalidate cached path and retry once.
            await self._cache.delete(f"{self._TRACK_PATH_PREFIX}{track_file_id}")
            fresh_path = await self.get_track_file_path(track_file_id, bypass_cache=True)
            return self._resolve_and_validate_path(fresh_path)

    async def head_track(self, track_file_id: int) -> dict[str, str]:
        file_path = await self._resolve_track_file(track_file_id)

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
        file_path = await self._resolve_track_file(track_file_id)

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
        genres = _extract_album_genres(item)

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
            genres=genres,
        )

    async def get_albums(
        self,
        limit: int = 50,
        offset: int = 0,
        sort_by: str = "name",
        sort_order: str = "asc",
        search_query: str | None = None,
        genre: str | None = None,
    ) -> LocalPaginatedResponse:
        all_albums = await self._fetch_all_albums()

        albums_with_files: list[dict[str, Any]] = []
        for item in all_albums:
            stats = item.get("statistics", {})
            track_file_count = stats.get("trackFileCount", 0)
            if track_file_count > 0:
                albums_with_files.append(item)

        if genre:
            genre_needle = genre.strip().lower()
            if genre_needle:
                albums_with_files = [
                    a
                    for a in albums_with_files
                    if any(g.lower() == genre_needle for g in _extract_album_genres(a))
                ]

        if search_query:
            tokens = [tok for tok in search_query.lower().split() if tok]
            if tokens:
                def _matches(album: dict[str, Any]) -> bool:
                    title = (album.get("title") or "").lower()
                    artist = ((album.get("artist") or {}).get("artistName") or "").lower()
                    year = str(album.get("releaseDate") or "")[:4]
                    genres = " ".join(
                        str(g).lower()
                        for g in (
                            list(album.get("genres") or [])
                            + list((album.get("artist") or {}).get("genres") or [])
                        )
                    )
                    haystack = f"{title} {artist} {year} {genres}"
                    return all(tok in haystack for tok in tokens)

                albums_with_files = [a for a in albums_with_files if _matches(a)]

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

    def _build_song_index_sync(self, root: Path) -> list[dict[str, str]]:
        """Fast os.scandir song filename index across the mounted local music directory."""
        if not root.is_dir():
            return []
        entries: list[dict[str, str]] = []

        def _walk(dir_path: str, rel_parts: tuple[str, ...]) -> None:
            try:
                with os.scandir(dir_path) as it:
                    for entry in it:
                        try:
                            if entry.is_dir(follow_symlinks=False):
                                _walk(entry.path, (*rel_parts, entry.name))
                            elif entry.is_file(follow_symlinks=False):
                                name = entry.name
                                dot = name.rfind(".")
                                if dot == -1:
                                    continue
                                ext = name[dot:].lower()
                                if ext not in AUDIO_EXTENSIONS:
                                    continue
                                stem = name[:dot]
                                clean_title = _TRACK_PREFIX_RE.sub("", stem).strip() or stem
                                artist_folder = rel_parts[0] if len(rel_parts) >= 1 else ""
                                album_folder = rel_parts[1] if len(rel_parts) >= 2 else ""
                                entries.append({
                                    "title": clean_title,
                                    "artist": artist_folder,
                                    "album": album_folder,
                                    "format": ext[1:],
                                    "title_norm": _normalize_search_text(clean_title),
                                    "artist_norm": _normalize_search_text(artist_folder),
                                    "album_norm": _normalize_search_text(album_folder),
                                })
                        except OSError:
                            continue
            except PermissionError:
                pass

        _walk(str(root), ())
        return entries

    async def _get_song_index(self) -> list[dict[str, str]]:
        cached = await self._cache.get(self._SONG_INDEX_KEY)
        if isinstance(cached, list):
            return cached
        async with self._song_index_lock:
            cached = await self._cache.get(self._SONG_INDEX_KEY)
            if isinstance(cached, list):
                return cached
            music_path, _ = self._get_config()
            root = Path(music_path)
            index = await asyncio.to_thread(self._build_song_index_sync, root)
            await self._cache.set(self._SONG_INDEX_KEY, index, ttl_seconds=self._SONG_INDEX_TTL)
            return index

    async def _get_search_catalog(self) -> dict[str, Any]:
        cached = await self._cache.get(self._SEARCH_CATALOG_KEY)
        if isinstance(cached, dict):
            return cached

        all_albums = await self._fetch_all_albums()
        album_entries: list[dict[str, Any]] = []
        album_lookup: dict[tuple[str, str], dict[str, Any]] = {}
        album_title_lookup: dict[str, dict[str, Any]] = {}
        artists_map: dict[str, dict[str, Any]] = {}

        for item in all_albums:
            track_file_count = (item.get("statistics") or {}).get("trackFileCount", 0)
            if not item.get("id") or track_file_count <= 0:
                continue
            summary = self._library_album_to_summary(item, item.get("id", 0), track_file_count)
            summary_dict = to_jsonable(summary)
            a_norm = _normalize_search_text(summary.artist_name)
            t_norm = _normalize_search_text(summary.name)
            meta = {
                "lidarr_album_id": summary.lidarr_album_id,
                "musicbrainz_id": summary.musicbrainz_id,
                "artist_name": summary.artist_name,
                "album_name": summary.name,
                "cover_url": summary.cover_url,
                "artist_mbid": summary.artist_mbid,
                "genres": list(summary.genres),
            }
            album_lookup[(a_norm, t_norm)] = meta
            if t_norm and t_norm not in album_title_lookup:
                album_title_lookup[t_norm] = meta

            artist_rec = artists_map.get(a_norm)
            if artist_rec is None:
                artists_map[a_norm] = {
                    "name": summary.artist_name,
                    "artist_mbid": summary.artist_mbid,
                    "album_count": 1,
                    "track_count": summary.track_count,
                    "cover_url": summary.cover_url,
                    "first_album_id": summary.lidarr_album_id,
                    "album_ids": [summary.lidarr_album_id],
                    "genres": list(summary.genres),
                    "norm": a_norm,
                }
            else:
                artist_rec["album_count"] += 1
                artist_rec["track_count"] += summary.track_count
                artist_rec["album_ids"].append(summary.lidarr_album_id)
                existing_genres = {g.lower() for g in artist_rec["genres"]}
                for g in summary.genres:
                    if g.lower() not in existing_genres:
                        artist_rec["genres"].append(g)
                        existing_genres.add(g.lower())
                if not artist_rec["cover_url"] and summary.cover_url:
                    artist_rec["cover_url"] = summary.cover_url

            year_str = str(summary.year or "")
            genres_str = _normalize_search_text(
                " ".join(
                    str(g)
                    for g in (
                        list(item.get("genres") or [])
                        + list((item.get("artist") or {}).get("genres") or [])
                    )
                )
            )
            album_entries.append({
                "summary": summary_dict,
                "name_lower": summary.name.lower(),
                "t_norm": t_norm,
                "haystack": f"{t_norm} {a_norm} {year_str} {genres_str}",
            })

        catalog = {
            "albums": album_entries,
            "artists": list(artists_map.values()),
            "album_lookup": album_lookup,
            "album_title_lookup": album_title_lookup,
            "artist_albums_lookup": {},
        }
        for (a_key, t_key), meta in album_lookup.items():
            catalog["artist_albums_lookup"].setdefault(a_key, []).append((t_key, meta))
        await self._cache.set(self._SEARCH_CATALOG_KEY, catalog, ttl_seconds=self._ALBUM_LIST_TTL)
        return catalog

    @staticmethod
    def _resolve_song_album_meta(
        entry: dict[str, str],
        album_lookup: dict[tuple[str, str], dict[str, Any]],
        album_title_lookup: dict[str, dict[str, Any]],
        artist_albums_lookup: dict[str, list[tuple[str, dict[str, Any]]]],
    ) -> dict[str, Any] | None:
        a_norm = entry["artist_norm"]
        alb_norm = entry["album_norm"]
        meta = album_lookup.get((a_norm, alb_norm))
        if meta is not None:
            return meta

        stripped_alb = re.sub(r"\b(?:19|20)\d{2}\b", "", alb_norm).strip()
        stripped_alb = re.sub(r"\b(deluxe|expanded|remaster(?:ed)?|edition|flac|mp3|disc\s*\d+|cd\s*\d+)\b", "", stripped_alb).strip()
        stripped_alb = " ".join(stripped_alb.split())

        meta = (
            album_lookup.get((a_norm, stripped_alb))
            or album_title_lookup.get(stripped_alb)
            or album_title_lookup.get(alb_norm)
        )
        if meta is not None:
            return meta

        # Substring/token match within the same artist's albums
        candidates = artist_albums_lookup.get(a_norm) or []
        if stripped_alb and candidates:
            for t_norm, cand_meta in candidates:
                if t_norm and (stripped_alb in t_norm or t_norm in stripped_alb):
                    return cand_meta
        if len(candidates) == 1:
            return candidates[0][1]
        return None

    async def search_all(self, query: str, limit: int = 20) -> dict[str, Any]:
        """Fast two-pass unified search across local songs, artists, and albums."""
        q_norm = _normalize_search_text(query)
        tokens = q_norm.split()
        if not q_norm:
            return {"songs": [], "artists": [], "albums": []}

        catalog, song_index = await asyncio.gather(
            self._get_search_catalog(),
            self._get_song_index(),
        )

        # Pass 1: fast substring/token scoring for albums
        scored_albums: list[tuple[float, dict[str, Any]]] = []
        for entry in catalog["albums"]:
            score = _fast_match_score(q_norm, tokens, entry["t_norm"], entry["haystack"])
            if score > 0:
                scored_albums.append((score, entry))
        if len(scored_albums) < 5:
            matched_ids = {e["summary"]["lidarr_album_id"] for _, e in scored_albums}
            for entry in catalog["albums"]:
                if entry["summary"]["lidarr_album_id"] in matched_ids:
                    continue
                score = _fuzzy_match_score(q_norm, tokens, entry["t_norm"])
                if score > 0:
                    scored_albums.append((score, entry))
        scored_albums.sort(key=lambda pair: (-pair[0], pair[1]["name_lower"]))
        top_albums = [e["summary"] for _, e in scored_albums[:limit]]

        # Pass 1: fast substring/token scoring for artists
        scored_artists: list[tuple[float, dict[str, Any]]] = []
        for rec in catalog["artists"]:
            score = _fast_match_score(q_norm, tokens, rec["norm"], rec["norm"])
            if score > 0:
                scored_artists.append((score, rec))
        if len(scored_artists) < 5:
            matched_names = {r["norm"] for _, r in scored_artists}
            for rec in catalog["artists"]:
                if rec["norm"] in matched_names:
                    continue
                score = _fuzzy_match_score(q_norm, tokens, rec["norm"])
                if score > 0:
                    scored_artists.append((score, rec))
        scored_artists.sort(key=lambda pair: (-pair[0], -pair[1]["album_count"], pair[1]["name"].lower()))
        top_artists = [
            {
                "name": rec["name"],
                "artist_mbid": rec["artist_mbid"],
                "album_count": rec["album_count"],
                "track_count": rec["track_count"],
                "cover_url": rec["cover_url"],
                "first_album_id": rec["first_album_id"],
            }
            for _, rec in scored_artists[:limit]
        ]

        # Pass 1: fast substring/token scoring for songs
        album_lookup = catalog["album_lookup"]
        album_title_lookup = catalog["album_title_lookup"]
        artist_albums_lookup = catalog.get("artist_albums_lookup") or {}
        scored_songs: list[tuple[float, dict[str, str]]] = []
        for entry in song_index:
            haystack = f"{entry['title_norm']} {entry['artist_norm']} {entry['album_norm']}"
            score = _fast_match_score(q_norm, tokens, entry["title_norm"], haystack)
            if score > 0:
                scored_songs.append((score, entry))
        if len(scored_songs) < 5:
            matched_keys = {(e["title_norm"], e["artist_norm"], e["album_norm"]) for _, e in scored_songs}
            for entry in song_index:
                key = (entry["title_norm"], entry["artist_norm"], entry["album_norm"])
                if key in matched_keys:
                    continue
                score = _fuzzy_match_score(q_norm, tokens, entry["title_norm"])
                if score > 0:
                    scored_songs.append((score, entry))
        scored_songs.sort(key=lambda pair: (-pair[0], pair[1]["title"].lower()))

        top_songs: list[dict[str, Any]] = []
        for _, entry in scored_songs[:limit]:
            meta = self._resolve_song_album_meta(
                entry, album_lookup, album_title_lookup, artist_albums_lookup
            )
            top_songs.append({
                "title": entry["title"],
                "artist_name": meta["artist_name"] if meta else entry["artist"],
                "album_name": meta["album_name"] if meta else entry["album"],
                "format": entry["format"],
                "lidarr_album_id": meta["lidarr_album_id"] if meta else 0,
                "musicbrainz_id": meta["musicbrainz_id"] if meta else "",
                "artist_mbid": meta["artist_mbid"] if meta else None,
                "cover_url": meta["cover_url"] if meta else None,
                "genres": list(meta.get("genres") or []) if meta else [],
            })

        return {
            "songs": top_songs,
            "artists": top_artists,
            "albums": top_albums,
        }

    async def get_artists(
        self,
        *,
        limit: int = 48,
        offset: int = 0,
        sort_by: str = "name",
        sort_order: str = "asc",
        genre: str | None = None,
        search_query: str | None = None,
    ) -> LocalArtistsPaginatedResponse:
        """Browse local library by artist with sorting, genre filter, and pagination."""
        catalog = await self._get_search_catalog()
        artists = list(catalog["artists"])

        if genre:
            needle = genre.strip().lower()
            if needle:
                artists = [
                    r for r in artists if any(g.lower() == needle for g in r.get("genres") or [])
                ]

        if search_query:
            q_norm = _normalize_search_text(search_query)
            if q_norm:
                tokens = q_norm.split()
                artists = [
                    r
                    for r in artists
                    if all(tok in r["norm"] for tok in tokens)
                ]

        descending = sort_order == "desc"
        if sort_by == "album_count":
            artists.sort(
                key=lambda r: (r["album_count"], r["track_count"]),
                reverse=descending,
            )
        elif sort_by == "track_count":
            artists.sort(
                key=lambda r: (r["track_count"], r["album_count"]),
                reverse=descending,
            )
        else:
            artists.sort(key=lambda r: r["name"].lower(), reverse=descending)

        total = len(artists)
        page = artists[offset : offset + limit]
        items = [
            LocalArtistSummary(
                name=r["name"],
                artist_mbid=r["artist_mbid"],
                album_count=r["album_count"],
                track_count=r["track_count"],
                cover_url=r["cover_url"],
                first_album_id=r["first_album_id"],
                album_ids=list(r.get("album_ids") or [r["first_album_id"]]),
                genres=list(r.get("genres") or []),
            )
            for r in page
        ]
        return LocalArtistsPaginatedResponse(
            items=items,
            total=total,
            offset=offset,
            limit=limit,
        )

    async def get_songs(
        self,
        *,
        limit: int = 50,
        offset: int = 0,
        sort_by: str = "title",
        sort_order: str = "asc",
        genre: str | None = None,
        search_query: str | None = None,
    ) -> LocalSongsPaginatedResponse:
        """Browse local library by individual song with sorting, genre filter, and pagination."""
        catalog, song_index = await asyncio.gather(
            self._get_search_catalog(),
            self._get_song_index(),
        )
        album_lookup = catalog["album_lookup"]
        album_title_lookup = catalog["album_title_lookup"]
        artist_albums_lookup = catalog.get("artist_albums_lookup") or {}

        genre_needle = genre.strip().lower() if genre else ""
        q_norm = _normalize_search_text(search_query) if search_query else ""
        q_tokens = q_norm.split() if q_norm else []

        resolved: list[LocalSongItem] = []
        for entry in song_index:
            meta = self._resolve_song_album_meta(
                entry, album_lookup, album_title_lookup, artist_albums_lookup
            )
            song_genres = list(meta.get("genres") or []) if meta else []
            if genre_needle and not any(g.lower() == genre_needle for g in song_genres):
                continue

            artist_name = meta["artist_name"] if meta else entry["artist"]
            album_name = meta["album_name"] if meta else entry["album"]
            if q_tokens:
                haystack = f"{entry['title_norm']} {entry['artist_norm']} {entry['album_norm']}"
                if not all(tok in haystack for tok in q_tokens):
                    continue

            resolved.append(
                LocalSongItem(
                    title=entry["title"],
                    artist_name=artist_name,
                    album_name=album_name,
                    format=entry["format"],
                    lidarr_album_id=meta["lidarr_album_id"] if meta else 0,
                    musicbrainz_id=meta["musicbrainz_id"] if meta else "",
                    artist_mbid=meta["artist_mbid"] if meta else None,
                    cover_url=meta["cover_url"] if meta else None,
                    genres=song_genres,
                )
            )

        descending = sort_order == "desc"
        if sort_by == "artist":
            resolved.sort(
                key=lambda s: (s.artist_name.lower(), s.album_name.lower(), s.title.lower()),
                reverse=descending,
            )
        elif sort_by == "album":
            resolved.sort(
                key=lambda s: (s.album_name.lower(), s.title.lower()),
                reverse=descending,
            )
        else:
            resolved.sort(
                key=lambda s: (s.title.lower(), s.artist_name.lower()),
                reverse=descending,
            )

        total = len(resolved)
        page = resolved[offset : offset + limit]
        return LocalSongsPaginatedResponse(
            items=page,
            total=total,
            offset=offset,
            limit=limit,
        )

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

    def _playable_raw_albums(self, all_albums: list[dict[str, Any]]) -> list[dict[str, Any]]:
        return [
            album
            for album in all_albums
            if album.get("id") and album.get("statistics", {}).get("trackFileCount", 0) > 0
        ]

    async def get_genres(self, limit: int = 40) -> list[LocalGenreInfo]:
        """Return genres present across playable local albums, sorted by popularity."""
        playable = self._playable_raw_albums(await self._fetch_all_albums())
        stats_by_genre: dict[str, dict[str, Any]] = {}
        for album in playable:
            genres = _extract_album_genres(album)
            if not genres:
                continue
            track_count = int(album.get("statistics", {}).get("trackFileCount", 0))
            summary = self._library_album_to_summary(album, album["id"], track_count)
            for genre in genres:
                key = genre.lower()
                bucket = stats_by_genre.get(key)
                if bucket is None:
                    stats_by_genre[key] = {
                        "name": genre,
                        "album_count": 1,
                        "track_count": track_count,
                        "cover_url": summary.cover_url,
                    }
                else:
                    bucket["album_count"] += 1
                    bucket["track_count"] += track_count
                    if not bucket["cover_url"] and summary.cover_url:
                        bucket["cover_url"] = summary.cover_url

        ordered = sorted(
            stats_by_genre.values(),
            key=lambda b: (-b["album_count"], -b["track_count"], b["name"].lower()),
        )
        return [LocalGenreInfo(**entry) for entry in ordered[:limit]]

    async def get_suggestions(self) -> LocalSuggestionsResponse:
        """Build rich library suggestions: mixes, top genre stations, decades, and artist spotlights."""
        playable = self._playable_raw_albums(await self._fetch_all_albums())
        if not playable:
            return LocalSuggestionsResponse()

        summaries: list[LocalAlbumSummary] = [
            self._library_album_to_summary(
                album, album["id"], int(album.get("statistics", {}).get("trackFileCount", 0))
            )
            for album in playable
        ]
        total_tracks = sum(s.track_count for s in summaries)

        # Aggregate genres
        genre_buckets: dict[str, dict[str, Any]] = {}
        decade_buckets: dict[int, list[LocalAlbumSummary]] = {}
        artist_buckets: dict[str, list[LocalAlbumSummary]] = {}

        for s in summaries:
            for g in s.genres:
                key = g.lower()
                bucket = genre_buckets.get(key)
                if bucket is None:
                    genre_buckets[key] = {
                        "name": g,
                        "albums": [s],
                        "track_count": s.track_count,
                    }
                else:
                    bucket["albums"].append(s)
                    bucket["track_count"] += s.track_count
            if s.year and 1920 <= s.year <= 2039:
                dec = (s.year // 10) * 10
                decade_buckets.setdefault(dec, []).append(s)
            if s.artist_name and s.artist_name.lower() != "various artists":
                artist_buckets.setdefault(s.artist_name, []).append(s)

        ordered_genres = sorted(
            genre_buckets.values(),
            key=lambda b: (-len(b["albums"]), -b["track_count"], b["name"].lower()),
        )
        genre_infos = [
            LocalGenreInfo(
                name=b["name"],
                album_count=len(b["albums"]),
                track_count=b["track_count"],
                cover_url=next((a.cover_url for a in b["albums"] if a.cover_url), None),
            )
            for b in ordered_genres[:36]
        ]

        ordered_decades = sorted(decade_buckets.keys(), reverse=True)

        def _covers(items: list[LocalAlbumSummary], limit: int = 4) -> list[str]:
            urls: list[str] = []
            seen_urls: set[str] = set()
            for it in items:
                if it.cover_url and it.cover_url not in seen_urls:
                    seen_urls.add(it.cover_url)
                    urls.append(it.cover_url)
                    if len(urls) >= limit:
                        break
            return urls

        cards: list[LocalSuggestionCard] = []

        # 1. Endless Library Mix (all-genre continuous shuffle)
        shuffled_sample = random.sample(summaries, k=min(8, len(summaries)))
        cards.append(
            LocalSuggestionCard(
                id="mix-shuffle",
                title="Endless Library Mix",
                subtitle="Continuous variety across all your genres",
                kind="shuffle",
                cover_urls=_covers(shuffled_sample),
                album_count=len(summaries),
                track_count=total_tracks,
            )
        )

        # 2. Fresh Imports
        recent_sorted = sorted(summaries, key=lambda s: s.date_added or "", reverse=True)
        recent_slice = recent_sorted[:10]
        cards.append(
            LocalSuggestionCard(
                id="mix-recent",
                title="Fresh Imports",
                subtitle="Your latest library additions",
                kind="recent",
                cover_urls=_covers(recent_slice),
                album_count=len(recent_slice),
                track_count=sum(s.track_count for s in recent_slice),
            )
        )

        # 3. Deep Cuts & Rediscover (oldest added albums)
        if len(summaries) >= 4:
            oldest_slice = list(reversed(recent_sorted))[:10]
            cards.append(
                LocalSuggestionCard(
                    id="mix-deep-cuts",
                    title="Deep Cuts & Rediscover",
                    subtitle="Revisit classics buried in your library",
                    kind="deep_cuts",
                    cover_urls=_covers(oldest_slice),
                    album_count=len(oldest_slice),
                    track_count=sum(s.track_count for s in oldest_slice),
                )
            )

        # 4. Top Genre Radio Stations (up to 4)
        for g_bucket in ordered_genres[:4]:
            g_albums: list[LocalAlbumSummary] = g_bucket["albums"]
            cards.append(
                LocalSuggestionCard(
                    id=f"genre-{g_bucket['name'].lower()}",
                    title=f"{g_bucket['name']} Radio",
                    subtitle=f"Continuous {g_bucket['name']} from your library",
                    kind="genre",
                    genre=g_bucket["name"],
                    cover_urls=_covers(g_albums),
                    album_count=len(g_albums),
                    track_count=g_bucket["track_count"],
                )
            )

        # 5. Decade Mixes (up to 2 most populated decades)
        top_decades = sorted(
            decade_buckets.items(),
            key=lambda kv: (-len(kv[1]), -kv[0]),
        )[:2]
        for dec, d_albums in top_decades:
            label = _decade_label(dec)
            cards.append(
                LocalSuggestionCard(
                    id=f"decade-{dec}",
                    title=f"{label} Mix",
                    subtitle=f"Tracks released in the {label}",
                    kind="decade",
                    decade=dec,
                    cover_urls=_covers(d_albums),
                    album_count=len(d_albums),
                    track_count=sum(a.track_count for a in d_albums),
                )
            )

        # 6. Artist Spotlights (up to 2 artists with rich catalogs)
        rich_artists = [
            (name, albums)
            for name, albums in artist_buckets.items()
            if len(albums) >= 2 or sum(a.track_count for a in albums) >= 6
        ]
        if rich_artists:
            sampled_artists = random.sample(rich_artists, k=min(2, len(rich_artists)))
            for artist_name, a_albums in sampled_artists:
                cards.append(
                    LocalSuggestionCard(
                        id=f"artist-{artist_name.lower()}",
                        title=f"{artist_name} Radio",
                        subtitle=f"{artist_name} & similar library artists",
                        kind="artist",
                        artist_name=artist_name,
                        cover_urls=_covers(a_albums),
                        album_count=len(a_albums),
                        track_count=sum(a.track_count for a in a_albums),
                    )
                )

        return LocalSuggestionsResponse(
            genres=genre_infos,
            decades=ordered_decades,
            cards=cards,
        )

    async def get_mix(
        self,
        mode: str,
        *,
        genre: str | None = None,
        decade: int | None = None,
        artist: str | None = None,
    ) -> list[LocalMixAlbum]:
        if mode == "recent":
            try:
                recent = await self.get_recently_added(limit=16)
            except (ExternalServiceError, CircuitOpenError, ConnectionError, OSError):
                recent = []
            candidates = [album for album in recent if album.lidarr_album_id > 0][:8]
            if not candidates:
                added = await self.get_albums(limit=8, sort_by="date_added", sort_order="desc")
                candidates = added.items
        else:
            albums = self._playable_raw_albums(await self._fetch_all_albums())
            filtered = albums

            if mode == "genre" and genre:
                needle = genre.strip().lower()
                filtered = [
                    a
                    for a in albums
                    if any(g.lower() == needle for g in _extract_album_genres(a))
                ]
                if not filtered:
                    filtered = [
                        a
                        for a in albums
                        if any(needle in g.lower() for g in _extract_album_genres(a))
                    ]
            elif mode == "decade" and decade is not None:
                filtered = []
                for a in albums:
                    rel = a.get("releaseDate") or ""
                    try:
                        yr = int(rel.split("-")[0])
                    except ValueError:
                        continue
                    if decade <= yr < decade + 10:
                        filtered.append(a)
            elif mode == "artist" and artist:
                needle = artist.strip().lower()
                artist_albums = [
                    a
                    for a in albums
                    if ((a.get("artist") or {}).get("artistName") or "").strip().lower() == needle
                ]
                # Blend artist albums with same-genre library albums for a true artist mix
                artist_genres = {
                    g.lower() for a in artist_albums for g in _extract_album_genres(a)
                }
                related = [
                    a
                    for a in albums
                    if a not in artist_albums
                    and any(g.lower() in artist_genres for g in _extract_album_genres(a))
                ]
                pick_artist = random.sample(artist_albums, k=min(5, len(artist_albums)))
                pick_related = random.sample(related, k=min(4, len(related))) if related else []
                filtered = pick_artist + pick_related
            elif mode == "deep_cuts":
                sorted_oldest = sorted(albums, key=lambda a: a.get("added", "") or "")
                pool = sorted_oldest[: max(12, len(sorted_oldest) // 2)]
                filtered = random.sample(pool, k=min(8, len(pool))) if pool else []

            sampled = (
                filtered
                if mode in ("deep_cuts", "artist")
                else random.sample(filtered, k=min(8, len(filtered)))
            )
            candidates = [
                self._library_album_to_summary(
                    album, album["id"], album["statistics"]["trackFileCount"]
                )
                for album in sampled
            ]

        async def tracks_for(album: LocalAlbumSummary) -> LocalMixAlbum | None:
            try:
                async with self._mix_album_slots:
                    tracks = await self.get_album_tracks_by_id(album.lidarr_album_id)
            except Exception as exc:  # noqa: BLE001
                logger.warning("Skipping album %s in mix due to track fetch error: %s", album.lidarr_album_id, exc)
                return None
            playable = [track for track in tracks if f".{track.format}" in AUDIO_EXTENSIONS]
            if not playable:
                return None
            per_album = 3 if mode in ("genre", "artist") and len(candidates) <= 4 else 2
            selection = (
                sorted(playable, key=lambda track: (track.disc_number, track.track_number))[:per_album]
                if mode == "recent"
                else random.sample(playable, k=min(per_album, len(playable)))
            )
            return LocalMixAlbum(album=album, tracks=selection)

        results = await asyncio.gather(*(tracks_for(album) for album in candidates))
        return [result for result in results if result is not None and result.tracks]

    async def get_radio_batch(
        self,
        *,
        genre: str | None = None,
        artist: str | None = None,
        exclude_track_ids: set[int] | None = None,
        count: int = 12,
    ) -> LocalRadioResponse:
        """Return a fresh, varied batch of playable tracks for continuous/infinite playback."""
        excluded = exclude_track_ids or set()
        albums = self._playable_raw_albums(await self._fetch_all_albums())
        if not albums:
            return LocalRadioResponse(label="Library Radio", genre=genre, artist=artist)

        label = "All-Genre Radio"
        selected_raw: list[dict[str, Any]] = []

        if genre:
            needle = genre.strip().lower()
            label = f"{genre.strip()} Radio"
            matched = [
                a
                for a in albums
                if any(g.lower() == needle for g in _extract_album_genres(a))
            ]
            if not matched:
                matched = [
                    a
                    for a in albums
                    if any(needle in g.lower() for g in _extract_album_genres(a))
                ]
            pool = matched or albums
            selected_raw = random.sample(pool, k=min(max(count, 8), len(pool)))
        elif artist:
            needle = artist.strip().lower()
            label = f"{artist.strip()} Radio"
            artist_albums = [
                a
                for a in albums
                if ((a.get("artist") or {}).get("artistName") or "").strip().lower() == needle
            ]
            artist_genres = {
                g.lower() for a in artist_albums for g in _extract_album_genres(a)
            }
            related = [
                a
                for a in albums
                if a not in artist_albums
                and any(g.lower() in artist_genres for g in _extract_album_genres(a))
            ]
            pick_artist = random.sample(artist_albums, k=min(4, len(artist_albums)))
            pick_related = random.sample(related, k=min(6, len(related))) if related else []
            selected_raw = pick_artist + pick_related
            if len(selected_raw) < 6:
                extras = [a for a in albums if a not in selected_raw]
                selected_raw.extend(random.sample(extras, k=min(6 - len(selected_raw), len(extras))))
        else:
            # Diverse multi-genre round-robin sampling so continuous radio spans genres
            by_genre: dict[str, list[dict[str, Any]]] = {}
            for a in albums:
                g_list = _extract_album_genres(a)
                primary = g_list[0].lower() if g_list else "_other"
                by_genre.setdefault(primary, []).append(a)
            genre_keys = list(by_genre.keys())
            random.shuffle(genre_keys)
            for k in genre_keys:
                random.shuffle(by_genre[k])
            seen_ids: set[int] = set()
            target_albums = min(max(count, 10), len(albums))
            while len(selected_raw) < target_albums and genre_keys:
                next_keys: list[str] = []
                for k in genre_keys:
                    bucket = by_genre[k]
                    while bucket:
                        cand = bucket.pop()
                        cid = int(cand["id"])
                        if cid not in seen_ids:
                            seen_ids.add(cid)
                            selected_raw.append(cand)
                            break
                    if bucket:
                        next_keys.append(k)
                    if len(selected_raw) >= target_albums:
                        break
                genre_keys = next_keys

        summaries = [
            self._library_album_to_summary(
                a, a["id"], int(a.get("statistics", {}).get("trackFileCount", 0))
            )
            for a in selected_raw
        ]

        async def fetch_album_tracks(
            album: LocalAlbumSummary,
        ) -> tuple[LocalAlbumSummary, list[LocalTrackInfo]]:
            try:
                async with self._mix_album_slots:
                    tracks = await self.get_album_tracks_by_id(album.lidarr_album_id)
            except Exception as exc:  # noqa: BLE001
                logger.warning("Skipping album %s in radio due to error: %s", album.lidarr_album_id, exc)
                return album, []
            playable = [t for t in tracks if f".{t.format}" in AUDIO_EXTENSIONS]
            return album, playable

        fetched = await asyncio.gather(*(fetch_album_tracks(s) for s in summaries))

        # Prefer non-excluded tracks; fall back to all playable if everything was heard
        fresh_pairs: list[tuple[LocalAlbumSummary, LocalTrackInfo]] = []
        fallback_pairs: list[tuple[LocalAlbumSummary, LocalTrackInfo]] = []
        for album, tracks in fetched:
            shuffled_tracks = list(tracks)
            random.shuffle(shuffled_tracks)
            picked_fresh = 0
            for t in shuffled_tracks:
                if t.track_file_id not in excluded:
                    if picked_fresh < 2:
                        fresh_pairs.append((album, t))
                        picked_fresh += 1
                else:
                    fallback_pairs.append((album, t))

        random.shuffle(fresh_pairs)
        random.shuffle(fallback_pairs)
        pool_pairs = (
            fresh_pairs
            if len(fresh_pairs) >= min(3, count)
            else fresh_pairs + fallback_pairs
        )

        # Interleave so consecutive tracks avoid repeating the same artist when possible
        ordered_pairs: list[tuple[LocalAlbumSummary, LocalTrackInfo]] = []
        remaining = list(pool_pairs)
        last_artist = ""
        while remaining and len(ordered_pairs) < count:
            idx = next(
                (i for i, (alb, _) in enumerate(remaining) if alb.artist_name.lower() != last_artist),
                0,
            )
            alb, trk = remaining.pop(idx)
            ordered_pairs.append((alb, trk))
            last_artist = alb.artist_name.lower()

        items = [LocalMixAlbum(album=alb, tracks=[trk]) for alb, trk in ordered_pairs]
        return LocalRadioResponse(
            label=label,
            genre=genre,
            artist=artist,
            items=items,
            total_tracks=len(items),
        )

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
