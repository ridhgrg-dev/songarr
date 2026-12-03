import logging
import re
import unicodedata
from typing import Any

import msgspec

from models.search import SongSearchResult
from infrastructure.cache.memory_cache import CacheInterface
from infrastructure.cache.cache_keys import mb_song_search_key, MB_RECORDING_PREFIX
from infrastructure.queue.priority_queue import RequestPriority
from repositories.musicbrainz_base import (
    mb_api_get,
    get_score,
    parse_year,
    escape_lucene_phrase,
    escape_lucene_query,
)
from infrastructure.degradation import try_get_degradation_context
from infrastructure.integration_result import IntegrationResult

logger = logging.getLogger(__name__)

_NON_STUDIO_SECONDARY = frozenset({
    "compilation",
    "live",
    "remix",
    "dj-mix",
    "mixtape/street",
    "demo",
    "interview",
    "spokenword",
    "audiobook",
})

_FILTERED_ARTIST_MBIDS = frozenset({
    "89ad4ac3-39f7-470e-963a-56509c546377",  # Various Artists
    "41ece0f7-91f6-4c87-982c-3a39c5a02586",  # /v/
    "125ec42a-7229-4250-afc5-e057484327fe",  # [Unknown]
})


class _RecordingSearchPayload(msgspec.Struct):
    recordings: list[dict[str, Any]] = msgspec.field(default_factory=list)


def _record_mb_degradation(msg: str) -> None:
    ctx = try_get_degradation_context()
    if ctx:
        ctx.record(IntegrationResult.error(source="musicbrainz", msg=msg))


def _normalize_dedupe_key(text: str) -> str:
    nfkd = unicodedata.normalize("NFKD", text.lower())
    stripped = "".join(c for c in nfkd if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]+", " ", stripped).strip()


def _extract_artist_credit(recording: dict[str, Any]) -> tuple[str | None, str | None]:
    credits = recording.get("artist-credit") or []
    if not isinstance(credits, list) or not credits:
        return None, None

    parts: list[str] = []
    primary_mbid: str | None = None
    for entry in credits:
        if isinstance(entry, str):
            parts.append(entry)
            continue
        if not isinstance(entry, dict):
            continue
        artist = entry.get("artist") or {}
        name = entry.get("name") or artist.get("name") or ""
        if name:
            parts.append(name)
        joinphrase = entry.get("joinphrase") or ""
        if joinphrase:
            parts.append(joinphrase)
        if primary_mbid is None:
            aid = artist.get("id")
            if aid:
                primary_mbid = aid

    artist_str = "".join(parts).strip() or None
    return artist_str, primary_mbid


def _pick_song_release_groups(releases: list[dict[str, Any]]) -> dict[str, Any]:
    """Choose the best Single release-group (for 1-song downloads) and best Album release-group.

    Returns dict with keys:
      request_mbid, request_release_title, request_release_type, is_single_release,
      album_mbid, album_title, year
    """
    best_single: tuple[int, str, str, int | None] | None = None
    best_album: tuple[int, str, str, str, int | None] | None = None
    best_fallback: tuple[int, str, str, str, int | None] | None = None

    for rel in releases or []:
        if not isinstance(rel, dict):
            continue
        rg = rel.get("release-group") or {}
        rg_id = rg.get("id")
        if not rg_id:
            continue

        rg_title = rg.get("title") or rel.get("title") or "Unknown"
        primary_type = (rg.get("primary-type") or "").strip()
        secondary_types = {str(s).lower() for s in (rg.get("secondary-types") or [])}
        status = (rel.get("status") or "").lower()
        year = parse_year(rel.get("date"))

        is_official = (not status) or status == "official"
        is_clean_studio = secondary_types.isdisjoint(_NON_STUDIO_SECONDARY)

        rank = 0
        if is_official:
            rank += 20
        if is_clean_studio:
            rank += 15
        if year is not None:
            rank += 2

        primary_lower = primary_type.lower()
        if primary_lower == "single":
            s_rank = rank + 30
            if best_single is None or s_rank > best_single[0]:
                best_single = (s_rank, rg_id, rg_title, year)
        elif primary_lower in ("album", "ep"):
            a_rank = rank + (25 if primary_lower == "album" else 15)
            if best_album is None or a_rank > best_album[0]:
                best_album = (a_rank, rg_id, rg_title, primary_type or "Album", year)

        f_rank = rank
        if best_fallback is None or f_rank > best_fallback[0]:
            best_fallback = (f_rank, rg_id, rg_title, primary_type or "Release", year)

    if best_single is not None:
        return {
            "request_mbid": best_single[1],
            "request_release_title": best_single[2],
            "request_release_type": "Single",
            "is_single_release": True,
            "album_mbid": best_album[1] if best_album else best_single[1],
            "album_title": best_album[2] if best_album else best_single[2],
            "year": best_single[3] or (best_album[4] if best_album else None),
        }

    if best_album is not None:
        return {
            "request_mbid": best_album[1],
            "request_release_title": best_album[2],
            "request_release_type": best_album[3],
            "is_single_release": False,
            "album_mbid": best_album[1],
            "album_title": best_album[2],
            "year": best_album[4],
        }

    if best_fallback is not None:
        return {
            "request_mbid": best_fallback[1],
            "request_release_title": best_fallback[2],
            "request_release_type": best_fallback[3],
            "is_single_release": False,
            "album_mbid": best_fallback[1],
            "album_title": best_fallback[2],
            "year": best_fallback[4],
        }

    return {
        "request_mbid": None,
        "request_release_title": None,
        "request_release_type": None,
        "is_single_release": False,
        "album_mbid": None,
        "album_title": None,
        "year": None,
    }


class MusicBrainzSongMixin:
    _cache: CacheInterface

    def _map_recording_to_song(self, rec: dict[str, Any]) -> SongSearchResult | None:
        rec_id = rec.get("id")
        if not rec_id:
            return None

        title = (rec.get("title") or "").strip()
        if not title:
            return None

        artist_name, artist_mbid = _extract_artist_credit(rec)
        if artist_mbid in _FILTERED_ARTIST_MBIDS:
            return None

        rel_info = _pick_song_release_groups(rec.get("releases") or [])
        if not rel_info["request_mbid"]:
            return None

        duration_raw = rec.get("length")
        duration_ms = int(duration_raw) if isinstance(duration_raw, (int, float)) and duration_raw > 0 else None
        year = parse_year(rec.get("first-release-date")) or rel_info["year"]

        return SongSearchResult(
            type="song",
            title=title,
            recording_mbid=rec_id,
            artist=artist_name,
            artist_mbid=artist_mbid,
            duration_ms=duration_ms,
            year=year,
            disambiguation=rec.get("disambiguation") or None,
            score=get_score(rec),
            request_mbid=rel_info["request_mbid"],
            request_release_title=rel_info["request_release_title"],
            request_release_type=rel_info["request_release_type"],
            is_single_release=rel_info["is_single_release"],
            album_mbid=rel_info["album_mbid"],
            album_title=rel_info["album_title"],
        )

    async def search_songs(
        self,
        query: str,
        limit: int = 10,
        offset: int = 0,
    ) -> list[SongSearchResult]:
        if limit <= 0:
            return []

        cache_key = mb_song_search_key(query, limit, offset)
        cached = await self._cache.get(cache_key)
        if cached is not None:
            return cached

        try:
            internal_limit = min(100, max(limit * 3, 30))
            safe_phrase = escape_lucene_phrase(query)
            safe_free = escape_lucene_query(query)
            mb_query = f'recording:"{safe_phrase}"^4 OR {safe_free}'

            payload = await mb_api_get(
                "/recording",
                params={
                    "query": mb_query,
                    "limit": internal_limit,
                    "offset": offset,
                },
                priority=RequestPriority.USER_INITIATED,
                decode_type=_RecordingSearchPayload,
            )

            best_by_key: dict[tuple[str, str], SongSearchResult] = {}
            for rec in payload.recordings:
                song = self._map_recording_to_song(rec)
                if song is None:
                    continue

                dedupe_key = (
                    _normalize_dedupe_key(song.title),
                    _normalize_dedupe_key(song.artist or ""),
                )
                prev = best_by_key.get(dedupe_key)
                if prev is None:
                    best_by_key[dedupe_key] = song
                else:
                    # Prefer official Single release-group, then higher score, then presence of duration/year
                    new_rank = (
                        1 if song.is_single_release else 0,
                        song.score,
                        1 if song.duration_ms else 0,
                        1 if song.year else 0,
                    )
                    prev_rank = (
                        1 if prev.is_single_release else 0,
                        prev.score,
                        1 if prev.duration_ms else 0,
                        1 if prev.year else 0,
                    )
                    if new_rank > prev_rank:
                        best_by_key[dedupe_key] = song

            songs = list(best_by_key.values())
            songs.sort(key=lambda s: (s.score, 1 if s.is_single_release else 0), reverse=True)
            songs = songs[:limit]

            await self._cache.set(cache_key, songs, ttl_seconds=600)
            return songs
        except Exception as e:  # noqa: BLE001
            logger.error("MusicBrainz song search failed for %r: %s", query, e)
            _record_mb_degradation(f"Song search failed: {type(e).__name__}")
            return []

    async def resolve_recording_release_group(self, recording_mbid: str) -> dict[str, Any] | None:
        """Resolve a MusicBrainz recording MBID to its preferred Single or Album release-group."""
        cache_key = f"{MB_RECORDING_PREFIX}resolve:{recording_mbid}"
        cached = await self._cache.get(cache_key)
        if cached is not None:
            return cached

        try:
            data = await mb_api_get(
                f"/recording/{recording_mbid}",
                params={"inc": "releases+release-groups+artist-credits"},
                priority=RequestPriority.USER_INITIATED,
            )
            if not isinstance(data, dict) or not data.get("id"):
                return None

            artist_name, artist_mbid = _extract_artist_credit(data)
            rel_info = _pick_song_release_groups(data.get("releases") or [])
            if not rel_info["request_mbid"]:
                return None

            resolved = {
                "recording_mbid": data["id"],
                "song_title": data.get("title") or "Unknown Song",
                "artist": artist_name,
                "artist_mbid": artist_mbid,
                **rel_info,
            }
            await self._cache.set(cache_key, resolved, ttl_seconds=3600)
            return resolved
        except Exception as e:  # noqa: BLE001
            logger.error("Failed to resolve recording %s: %s", recording_mbid, e)
            return None
