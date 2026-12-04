"""On-demand slskd (Soulseek) fallback service for SongArr requests.

Features:
- Waits briefly for Lidarr's configured indexers first; skips if already queued/imported.
- Polls slskd until search completes, with automatic simplified-query retry.
- Scores candidates by free upload slot, high-bitrate MP3 only (320 kbps > 256/V0;
  rejects FLAC/WAV/other formats and low-bitrate MP3s), speed, queue length,
  studio-track filter (rejects acapella/instrumental/karaoke/DJ edits unless requested),
  and duration check (±25s against Lidarr/MusicBrainz track length).
- Auto-cleans slskd searches & completed transfers after each run to keep RAM low.
- Exposes live status for SongArr's Requests Command Center and 1-click manual retry.
"""

from __future__ import annotations

import asyncio
import time
import logging
import os
import re
from datetime import datetime, timezone
from typing import Any
from urllib.parse import quote

import httpx

logger = logging.getLogger(__name__)

_AUDIO_EXTS = (".mp3",)
_MIN_HIGH_MP3_BITRATE_KBPS = 220
_BITRATE_320_RE = re.compile(r"(?:^|[^0-9])320(?:k(?:bps)?)?(?:$|[^0-9])", re.I)
_BITRATE_256_RE = re.compile(r"(?:^|[^0-9a-z])(?:256(?:k(?:bps)?)?|v0)(?:$|[^0-9a-z])", re.I)
_BITRATE_192_RE = re.compile(r"(?:^|[^0-9a-z])(?:192(?:k(?:bps)?)?|v2)(?:$|[^0-9a-z])", re.I)
_BITRATE_128_RE = re.compile(r"(?:^|[^0-9])(?:128|96|64)(?:k(?:bps)?)?(?:$|[^0-9])", re.I)
_NON_STUDIO_MARKERS = (
    "acapella",
    "accapella",
    "a capella",
    "acca)",
    " acca",
    "instrumental",
    "karaoke",
    "djtools",
    "dj tools",
    "sped up",
    "slowed",
    "nightcore",
    "8d audio",
    "remix",
    "bootleg",
    "mashup",
)
_FAILED_STATES = ("Errored", "Rejected", "TimedOut", "Cancelled", "Aborted")

_BACKGROUND_TASKS: set[asyncio.Task[Any]] = set()


def _clean_search_term(text: str) -> str:
    """Normalize artist/title for Soulseek search without stripping useful words."""
    cleaned = re.sub(r"\s*\((?:single|ep|deluxe|explicit|clean|remastered)[^)]*\)", "", text, flags=re.I)
    cleaned = re.sub(r"\s+(?:feat\.?|ft\.?|featuring)\s+.*$", "", cleaned, flags=re.I)
    cleaned = re.sub(r"[^\w\s'-]", " ", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def _estimate_mp3_bitrate_kbps(
    filename: str,
    *,
    bit_rate: int | float | None = None,
    file_size_bytes: int | float | None = None,
    file_length_sec: int | float | None = None,
) -> int | None:
    """Return MP3 bitrate in kbps from slskd metadata, size/duration, or filename hints."""
    if bit_rate is not None and bit_rate > 0:
        kbps = float(bit_rate) / 1000.0 if bit_rate >= 10_000 else float(bit_rate)
        if 32 <= kbps <= 400:
            return int(round(kbps))

    if file_size_bytes and file_length_sec and file_size_bytes > 0 and file_length_sec > 0:
        kbps = (float(file_size_bytes) * 8.0) / (float(file_length_sec) * 1000.0)
        if 32 <= kbps <= 400:
            return int(round(kbps))

    low = filename.lower()
    if _BITRATE_320_RE.search(low):
        return 320
    if _BITRATE_256_RE.search(low):
        return 256
    if _BITRATE_192_RE.search(low):
        return 192
    if _BITRATE_128_RE.search(low):
        return 128
    return None


def _score_audio_file(
    filename: str,
    target_title: str,
    has_free_slot: bool,
    upload_speed: int,
    queue_length: int,
    *,
    file_length_sec: int | float | None = None,
    expected_duration_sec: float | None = None,
    bit_rate: int | float | None = None,
    file_size_bytes: int | float | None = None,
) -> int:
    low = filename.lower()
    if not low.endswith(".mp3"):
        return -1000

    score = 0
    if has_free_slot:
        score += 200

    kbps = _estimate_mp3_bitrate_kbps(
        filename,
        bit_rate=bit_rate,
        file_size_bytes=file_size_bytes,
        file_length_sec=file_length_sec,
    )
    if kbps is not None:
        if kbps >= 310:
            score += 140
        elif kbps >= 240:
            score += 100
        elif kbps >= _MIN_HIGH_MP3_BITRATE_KBPS:
            score += 80
        else:
            return -600
    else:
        score += 30

    score += min(max(upload_speed, 0) // 50_000, 50)
    score -= min(max(queue_length, 0), 50)

    clean_target = _clean_search_term(target_title).lower()
    if clean_target and clean_target in low:
        score += 100

    target_low = target_title.lower()
    for marker in _NON_STUDIO_MARKERS:
        if marker in low and marker not in target_low:
            score -= 500
            break

    # Duration sanity check (reject 30s previews or extended DJ mixes)
    if file_length_sec and expected_duration_sec and expected_duration_sec > 30:
        diff = abs(float(file_length_sec) - float(expected_duration_sec))
        if diff <= 10:
            score += 40
        elif diff > 25:
            score -= 400

    return score


class SlskdFallbackService:
    """Self-contained async fallback from Lidarr -> slskd -> Lidarr ManualImport."""

    def __init__(
        self,
        slskd_url: str | None = None,
        slskd_api_key: str | None = None,
        download_dir: str | None = None,
        lidarr_wait_seconds: float = 6.0,
        search_timeout_seconds: float = 40.0,
        transfer_timeout_seconds: float = 120.0,
    ) -> None:
        self.slskd_url = (slskd_url if slskd_url is not None else os.environ.get("SLSKD_URL", "")).rstrip("/")
        self.slskd_api_key = (
            slskd_api_key if slskd_api_key is not None else os.environ.get("SLSKD_API_KEY", "")
        ).strip()
        self.download_dir = (
            download_dir if download_dir is not None else os.environ.get("SLSKD_DOWNLOAD_DIR", "/downloads/slskd")
        ).rstrip("/")
        self.lidarr_wait_seconds = lidarr_wait_seconds
        self.search_timeout_seconds = search_timeout_seconds
        self.transfer_timeout_seconds = transfer_timeout_seconds
        self._in_flight: set[int] = set()
        self._last_attempt: dict[int, float] = {}

    def is_configured(self) -> bool:
        return bool(self.slskd_url and self.slskd_api_key)

    async def get_status(self) -> dict[str, Any]:
        """Return live slskd connectivity and active transfer progress."""
        if not self.is_configured():
            return {"configured": False, "online": False, "active_downloads": 0, "downloads": []}

        headers = {"X-API-Key": self.slskd_api_key}
        try:
            async with httpx.AsyncClient(timeout=4.0, trust_env=False) as client:
                health = await client.get(f"{self.slskd_url}/health")
                online = health.status_code == 200
                downloads: list[dict[str, Any]] = []
                if online:
                    dls = await client.get(f"{self.slskd_url}/api/v0/transfers/downloads", headers=headers)
                    if dls.status_code == 200:
                        for ub in dls.json() or []:
                            user = ub.get("username") or ""
                            for d in ub.get("directories", []):
                                for tf in d.get("files", []):
                                    st = tf.get("state") or ""
                                    if "Completed" in st:
                                        continue
                                    fn = (tf.get("filename") or "").replace("\\", "/").split("/")[-1]
                                    downloads.append({
                                        "username": user,
                                        "filename": fn,
                                        "state": st,
                                        "percent": round(float(tf.get("percentComplete") or 0.0), 1),
                                        "speed_bps": int(tf.get("averageSpeed") or 0),
                                    })
                return {
                    "configured": True,
                    "online": online,
                    "active_downloads": len(downloads),
                    "downloads": downloads[:10],
                }
        except Exception as e:  # noqa: BLE001
            logger.debug("slskd status check failed: %s", e)
            return {"configured": True, "online": False, "active_downloads": 0, "downloads": []}

    def is_in_flight(self, lidarr_album_id: int) -> bool:
        return lidarr_album_id in self._in_flight

    def schedule_fallback(
        self,
        *,
        album_mbid: str,
        lidarr_album_id: int,
        artist_name: str,
        album_title: str,
        song_title: str | None = None,
        request_type: str = "album",
        request_history: Any = None,
        on_import_callback: Any = None,
        wait_seconds: float | None = None,
        force: bool = False,
        cooldown_seconds: float = 600.0,
    ) -> asyncio.Task[bool] | None:
        if not self.is_configured():
            return None

        if lidarr_album_id in self._in_flight:
            logger.info("slskd fallback: album %s already in-flight, skipping duplicate schedule", lidarr_album_id)
            return None

        now = time.monotonic()
        last = self._last_attempt.get(lidarr_album_id)
        if not force and last is not None and (now - last) < cooldown_seconds:
            return None

        self._in_flight.add(lidarr_album_id)
        self._last_attempt[lidarr_album_id] = now

        async def _runner() -> bool:
            try:
                return await self.run_fallback(
                    album_mbid=album_mbid,
                    lidarr_album_id=lidarr_album_id,
                    artist_name=artist_name,
                    album_title=album_title,
                    song_title=song_title,
                    request_type=request_type,
                    request_history=request_history,
                    on_import_callback=on_import_callback,
                    wait_seconds=wait_seconds,
                )
            finally:
                self._in_flight.discard(lidarr_album_id)

        task = asyncio.create_task(_runner(), name=f"slskd-fallback-{lidarr_album_id}")
        _BACKGROUND_TASKS.add(task)
        task.add_done_callback(_BACKGROUND_TASKS.discard)
        return task

    async def run_fallback(
        self,
        *,
        album_mbid: str,
        lidarr_album_id: int,
        artist_name: str,
        album_title: str,
        song_title: str | None = None,
        request_type: str = "album",
        request_history: Any = None,
        on_import_callback: Any = None,
        wait_seconds: float | None = None,
    ) -> bool:
        if not self.is_configured():
            return False

        from core.config import get_settings

        settings = get_settings()
        lidarr_url = (settings.lidarr_url or "").rstrip("/")
        lidarr_key = settings.lidarr_api_key or ""
        if lidarr_key.startswith("gAAAAA"):
            try:
                from core.crypto import decrypt

                lidarr_key, _ = decrypt(lidarr_key)
            except Exception as dec_err:  # noqa: BLE001
                logger.warning("slskd fallback: failed to decrypt Lidarr API key: %s", dec_err)
        if not lidarr_url or not lidarr_key:
            logger.warning("slskd fallback skipped: Lidarr URL or API key unavailable")
            return False

        delay = self.lidarr_wait_seconds if wait_seconds is None else wait_seconds
        if delay > 0:
            await asyncio.sleep(delay)

        slskd_headers = {"X-API-Key": self.slskd_api_key, "Content-Type": "application/json"}
        lidarr_headers = {"X-Api-Key": lidarr_key, "Content-Type": "application/json"}

        try:
            async with httpx.AsyncClient(timeout=25.0, trust_env=False) as client:
                alb_resp = await client.get(f"{lidarr_url}/api/v1/album/{lidarr_album_id}", headers=lidarr_headers)
                if alb_resp.status_code != 200:
                    logger.warning("slskd fallback: Lidarr album %s lookup failed (%s)", lidarr_album_id, alb_resp.status_code)
                    return False
                album = alb_resp.json()
                stats = album.get("statistics") or {}
                total_tracks = int(stats.get("totalTrackCount") or 0)
                file_count = int(stats.get("trackFileCount") or 0)
                if total_tracks > 0 and file_count >= total_tracks:
                    logger.info("slskd fallback: album %s already imported (%d/%d)", lidarr_album_id, file_count, total_tracks)
                    return False

                q_resp = await client.get(
                    f"{lidarr_url}/api/v1/queue?includeUnknownArtistItems=true&pageSize=100",
                    headers=lidarr_headers,
                )
                if q_resp.status_code == 200:
                    for rec in q_resp.json().get("records", []):
                        if rec.get("albumId") == lidarr_album_id:
                            logger.info("slskd fallback: album %s already in Lidarr download queue, skipping", lidarr_album_id)
                            return False

                tracks_resp = await client.get(
                    f"{lidarr_url}/api/v1/track?albumId={lidarr_album_id}",
                    headers=lidarr_headers,
                )
                tracks = tracks_resp.json() if tracks_resp.status_code == 200 else []
                is_single = request_type == "song" or len(tracks) <= 1
                expected_duration_sec: float | None = None
                if is_single and tracks and tracks[0].get("duration"):
                    expected_duration_sec = float(tracks[0]["duration"]) / 1000.0

                target_title = song_title or album.get("title") or album_title
                clean_artist = _clean_search_term(artist_name or album.get("artist", {}).get("artistName", ""))
                clean_title = _clean_search_term(target_title)
                queries = [q for q in (f"{clean_artist} {clean_title}".strip(), f"{clean_title} {clean_artist}".strip()) if q]
                # Deduplicate while preserving order
                queries = list(dict.fromkeys(queries))
                if not queries:
                    return False

                downloaded_folder: str | None = None
                for query in queries:
                    logger.info("slskd fallback: searching Soulseek for %r (album_id=%s)", query, lidarr_album_id)
                    responses = await self._search_slskd(client, slskd_headers, query)
                    if not responses:
                        continue

                    if is_single:
                        downloaded_folder = await self._download_single_track(
                            client, slskd_headers, responses, target_title, expected_duration_sec
                        )
                    else:
                        downloaded_folder = await self._download_album_folder(
                            client, slskd_headers, responses, target_title, max(len(tracks), 1)
                        )
                    if downloaded_folder:
                        break

                if not downloaded_folder:
                    logger.info("slskd fallback: no downloadable match succeeded for album_id=%s", lidarr_album_id)
                    return False

                imported = await self._import_into_lidarr(
                    client,
                    lidarr_url,
                    lidarr_headers,
                    album=album,
                    tracks=tracks,
                    folder_path=f"{self.download_dir}/{downloaded_folder}",
                )
                # Keep recent completed transfers visible in slskd UI; only prune if > 20 entries
                try:
                    cur_dls = await client.get(f"{self.slskd_url}/api/v0/transfers/downloads", headers=slskd_headers)
                    if cur_dls.status_code == 200 and len(cur_dls.json() or []) > 20:
                        await client.delete(f"{self.slskd_url}/api/v0/transfers/downloads/all/completed", headers=slskd_headers)
                except Exception:  # noqa: BLE001
                    pass

                if not imported:
                    return False

                logger.info("slskd fallback: imported %r (album_id=%s) into Lidarr!", queries[0], lidarr_album_id)
                if request_history:
                    now_iso = datetime.now(timezone.utc).isoformat()
                    await request_history.async_update_status(album_mbid, "imported", completed_at=now_iso)
                    if on_import_callback:
                        try:
                            rec = await request_history.async_get_record(album_mbid)
                            if rec:
                                await on_import_callback(rec)
                        except Exception as cb_err:  # noqa: BLE001
                            logger.warning("slskd fallback: import callback error: %s", cb_err)
                return True

        except asyncio.CancelledError:
            raise
        except Exception as e:  # noqa: BLE001
            logger.warning("slskd fallback failed for album %s: %s", lidarr_album_id, e)
            return False

    async def _search_slskd(
        self,
        client: httpx.AsyncClient,
        headers: dict[str, str],
        query: str,
    ) -> list[dict[str, Any]]:
        timeout_ms = int(min(self.search_timeout_seconds, 25.0) * 1000)
        start = await client.post(
            f"{self.slskd_url}/api/v0/searches",
            headers=headers,
            json={"searchText": query, "searchTimeout": timeout_ms},
        )
        if start.status_code not in (200, 201):
            logger.warning("slskd search start failed (%s): %s", start.status_code, start.text[:200])
            return []

        search_id = start.json().get("id")
        if not search_id:
            return []

        try:
            deadline = asyncio.get_running_loop().time() + self.search_timeout_seconds
            while asyncio.get_running_loop().time() < deadline:
                await asyncio.sleep(2.5)
                st = await client.get(f"{self.slskd_url}/api/v0/searches/{search_id}", headers=headers)
                if st.status_code == 200:
                    info = st.json()
                    if info.get("isComplete"):
                        break
                    if info.get("responseCount", 0) >= 25:
                        # Politely stop search so slskd finalizes cleanly without concurrency errors
                        try:
                            await client.put(f"{self.slskd_url}/api/v0/searches/{search_id}", headers=headers)
                        except Exception:  # noqa: BLE001
                            pass
                        await asyncio.sleep(0.5)
                        break

            resps = await client.get(f"{self.slskd_url}/api/v0/searches/{search_id}/responses", headers=headers)
            if resps.status_code != 200:
                return []
            return resps.json() or []
        finally:
            # Keep the latest 10 searches visible in slskd UI; prune older completed ones cleanly
            try:
                all_s = await client.get(f"{self.slskd_url}/api/v0/searches", headers=headers)
                if all_s.status_code == 200:
                    completed = [
                        s for s in (all_s.json() or [])
                        if s.get("isComplete") and s.get("id") != search_id
                    ]
                    if len(completed) > 10:
                        for old_s in completed[:-10]:
                            await client.delete(f"{self.slskd_url}/api/v0/searches/{old_s['id']}", headers=headers)
            except Exception:  # noqa: BLE001
                pass

    async def _download_single_track(
        self,
        client: httpx.AsyncClient,
        headers: dict[str, str],
        responses: list[dict[str, Any]],
        target_title: str,
        expected_duration_sec: float | None = None,
    ) -> str | None:
        clean_target = _clean_search_term(target_title).lower()
        candidates: list[tuple[int, str, dict[str, Any]]] = []

        for r in responses:
            user = r.get("username") or ""
            has_slot = bool(r.get("hasFreeUploadSlot", False))
            speed = int(r.get("uploadSpeed") or 0)
            qlen = int(r.get("queueLength") or 0)
            for f in r.get("files", []):
                fn = f.get("filename") or ""
                low = fn.lower()
                if not any(low.endswith(ext) for ext in _AUDIO_EXTS):
                    continue
                if clean_target and clean_target not in low:
                    continue
                score = _score_audio_file(
                    fn,
                    target_title,
                    has_slot,
                    speed,
                    qlen,
                    file_length_sec=f.get("length"),
                    expected_duration_sec=expected_duration_sec,
                    bit_rate=f.get("bitRate"),
                    file_size_bytes=f.get("size"),
                )
                candidates.append((score, user, f))

        candidates.sort(key=lambda x: -x[0])
        seen: set[tuple[str, str]] = set()
        for score, user, f in candidates:
            if score < -100:
                # Don't download heavily penalized acapellas/wrong durations if nothing better exists
                break
            key = (user, f["filename"])
            if key in seen:
                continue
            seen.add(key)
            if len(seen) > 4:
                break

            ok = await self._enqueue_and_wait(client, headers, user, [f])
            if ok:
                parts = f["filename"].replace("\\", "/").split("/")
                return parts[-2] if len(parts) >= 2 else None
        return None

    async def _download_album_folder(
        self,
        client: httpx.AsyncClient,
        headers: dict[str, str],
        responses: list[dict[str, Any]],
        target_title: str,
        expected_tracks: int,
    ) -> str | None:
        folder_candidates: list[tuple[int, str, str, list[dict[str, Any]]]] = []
        min_tracks = max(1, expected_tracks // 2)

        for r in responses:
            user = r.get("username") or ""
            has_slot = bool(r.get("hasFreeUploadSlot", False))
            speed = int(r.get("uploadSpeed") or 0)
            qlen = int(r.get("queueLength") or 0)
            by_dir: dict[str, list[dict[str, Any]]] = {}
            for f in r.get("files", []):
                fn = f.get("filename") or ""
                if not any(fn.lower().endswith(ext) for ext in _AUDIO_EXTS):
                    continue
                parts = fn.replace("\\", "/").split("/")
                if len(parts) < 2:
                    continue
                dir_path = "/".join(parts[:-1])
                by_dir.setdefault(dir_path, []).append(f)

            for dir_path, files in by_dir.items():
                if len(files) < min_tracks:
                    continue
                folder_name = dir_path.split("/")[-1]
                bitrates = [
                    kbps
                    for f in files
                    if (
                        kbps := _estimate_mp3_bitrate_kbps(
                            f.get("filename") or "",
                            bit_rate=f.get("bitRate"),
                            file_size_bytes=f.get("size"),
                            file_length_sec=f.get("length"),
                        )
                    )
                    is not None
                ]
                rep_bitrate = sorted(bitrates)[len(bitrates) // 2] if bitrates else None
                # Score using folder path + .mp3 extension so track 1's title (e.g. Intro/Acoustic) never penalizes the album
                synthetic_fn = f"{dir_path}/{folder_name}.mp3"
                score = _score_audio_file(
                    synthetic_fn,
                    target_title,
                    has_slot,
                    speed,
                    qlen,
                    bit_rate=rep_bitrate,
                )
                if len(files) == expected_tracks:
                    score += 120
                elif abs(len(files) - expected_tracks) <= 2:
                    score += 60
                folder_candidates.append((score, user, folder_name, files))

        folder_candidates.sort(key=lambda x: -x[0])
        for score, user, folder_name, files in folder_candidates[:3]:
            if score < -100:
                break
            if await self._enqueue_and_wait(client, headers, user, files):
                return folder_name
        return None

    async def _enqueue_and_wait(
        self,
        client: httpx.AsyncClient,
        headers: dict[str, str],
        username: str,
        files: list[dict[str, Any]],
    ) -> bool:
        payload = [{"filename": f["filename"], "size": f.get("size", 0)} for f in files]
        enq = await client.post(
            f"{self.slskd_url}/api/v0/transfers/downloads/{quote(username, safe='')}",
            headers=headers,
            json=payload,
        )
        if enq.status_code not in (200, 201, 204):
            return False

        wanted = {f["filename"] for f in files}
        total_timeout = self.transfer_timeout_seconds if len(wanted) == 1 else max(self.transfer_timeout_seconds, 300.0)
        now = asyncio.get_running_loop().time()
        deadline = now + total_timeout
        last_progress_time = now
        last_bytes = 0

        while asyncio.get_running_loop().time() < deadline:
            await asyncio.sleep(2.5)
            dls_resp = await client.get(f"{self.slskd_url}/api/v0/transfers/downloads", headers=headers)
            if dls_resp.status_code != 200:
                continue
            succeeded = 0
            failed = 0
            total_bytes = 0
            for ub in dls_resp.json() or []:
                if ub.get("username") != username:
                    continue
                for d in ub.get("directories", []):
                    for tf in d.get("files", []):
                        if tf.get("filename") not in wanted:
                            continue
                        total_bytes += int(tf.get("bytesTransferred") or 0)
                        st = tf.get("state") or ""
                        if "Succeeded" in st:
                            succeeded += 1
                        elif any(bad in st for bad in _FAILED_STATES):
                            failed += 1
            if total_bytes > last_bytes:
                last_bytes = total_bytes
                last_progress_time = asyncio.get_running_loop().time()
            if succeeded >= len(wanted):
                return True
            # For single track, fail fast; for multi-track albums, fail if >25% of tracks fail
            max_allowed_fails = 0 if len(wanted) == 1 else max(1, len(wanted) // 4)
            if failed > max_allowed_fails:
                logger.info("slskd fallback: peer %s failed (%d/%d tracks), trying next peer", username, failed, len(wanted))
                return False
            if (succeeded + failed) >= len(wanted) and succeeded > 0:
                return True
            # Stall timeout: 45s with zero bytes moved
            if (asyncio.get_running_loop().time() - last_progress_time) > 45.0:
                logger.info("slskd fallback: peer %s stalled (0 bytes for 45s), trying next peer", username)
                return False
        return False

    async def _import_into_lidarr(
        self,
        client: httpx.AsyncClient,
        lidarr_url: str,
        lidarr_headers: dict[str, str],
        *,
        album: dict[str, Any],
        tracks: list[dict[str, Any]],
        folder_path: str,
    ) -> bool:
        mi = await client.get(
            f"{lidarr_url}/api/v1/manualimport?folder={quote(folder_path, safe='')}&filterExistingFiles=false",
            headers=lidarr_headers,
        )
        if mi.status_code != 200:
            return False
        items = mi.json() or []
        if not items:
            return False

        artist_id = album.get("artistId")
        album_id = album.get("id")
        rel_id = (album.get("releases") or [{}])[0].get("id")

        import_files = []
        if len(items) == 1 and len(tracks) == 1:
            import_files.append({
                "path": items[0]["path"],
                "artistId": artist_id,
                "albumId": album_id,
                "albumReleaseId": rel_id,
                "trackIds": [tracks[0]["id"]],
                "quality": items[0]["quality"],
                "disableReleaseSwitching": False,
            })
        else:
            for it in items:
                matched_tracks = [t["id"] for t in (it.get("tracks") or []) if t.get("id")]
                if not matched_tracks:
                    continue
                import_files.append({
                    "path": it["path"],
                    "artistId": artist_id,
                    "albumId": album_id,
                    "albumReleaseId": rel_id,
                    "trackIds": matched_tracks,
                    "quality": it["quality"],
                    "disableReleaseSwitching": False,
                })

        if not import_files:
            await client.post(
                f"{lidarr_url}/api/v1/command",
                headers=lidarr_headers,
                json={"name": "DownloadedAlbumsScan", "path": folder_path},
            )
            return True

        cmd_resp = await client.post(
            f"{lidarr_url}/api/v1/command",
            headers=lidarr_headers,
            json={"name": "ManualImport", "importMode": "move", "files": import_files},
        )
        if cmd_resp.status_code not in (200, 201):
            return False

        cmd_id = cmd_resp.json().get("id")
        for _ in range(12):
            await asyncio.sleep(2.0)
            st = await client.get(f"{lidarr_url}/api/v1/command/{cmd_id}", headers=lidarr_headers)
            if st.status_code == 200 and st.json().get("status") in ("completed", "failed"):
                break

        check = await client.get(f"{lidarr_url}/api/v1/album/{album_id}", headers=lidarr_headers)
        if check.status_code == 200:
            return int((check.json().get("statistics") or {}).get("trackFileCount") or 0) > 0
        return False


_slskd_fallback_singleton: SlskdFallbackService | None = None


def get_slskd_fallback_service() -> SlskdFallbackService:
    global _slskd_fallback_singleton
    if _slskd_fallback_singleton is None:
        _slskd_fallback_singleton = SlskdFallbackService()
    return _slskd_fallback_singleton
