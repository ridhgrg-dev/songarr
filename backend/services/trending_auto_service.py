"""Built-in daily Soulseek (MP3-320) trending auto-download scheduler & history tracker."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import httpx

logger = logging.getLogger(__name__)

MAX_HISTORY_ITEMS = 250
MAX_RUN_SUMMARIES = 30


def _iso_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _config_dir() -> Path:
    env_dir = os.environ.get("CONFIG_DIR")
    if env_dir:
        return Path(env_dir)
    default_dir = Path("/app/config")
    if default_dir.exists():
        return default_dir
    return Path.cwd() / "config"


def _atomic_write_json(path: Path, data: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, indent=2), encoding="utf-8")
    os.replace(tmp, path)


class TrendingAutoService:
    """Schedules daily Lidarr import-list sync + Soulseek MP3-320 downloads with full history."""

    def __init__(self, config_dir: Path | None = None) -> None:
        base = config_dir or _config_dir()
        self._settings_path = base / "trending_auto.json"
        self._history_path = base / "trending_auto_history.json"

        self._settings: dict[str, Any] = self._load_settings()
        self._history: dict[str, Any] = self._load_history()

        self._sweep_task: asyncio.Task[None] | None = None
        self._scheduler_task: asyncio.Task[None] | None = None
        self._stop_requested: bool = False
        self._last_scheduled_date: str | None = self._history.get("last_scheduled_date")

        self._live: dict[str, Any] = {
            "running": False,
            "phase": "idle",
            "trigger": None,
            "started_at": None,
            "current_index": 0,
            "total_targets": 0,
            "current_artist": None,
            "current_album": None,
            "imported_count": 0,
            "skipped_count": 0,
            "error_count": 0,
            "last_error": None,
        }

    def _load_settings(self) -> dict[str, Any]:
        defaults = {
            "enabled": True,
            "run_hour": 4,
            "max_albums_per_run": 40,
            "sync_lidarr_lists_first": True,
        }
        try:
            if self._settings_path.exists():
                raw = json.loads(self._settings_path.read_text(encoding="utf-8"))
                if isinstance(raw, dict):
                    defaults.update(
                        {
                            "enabled": bool(raw.get("enabled", defaults["enabled"])),
                            "run_hour": max(0, min(23, int(raw.get("run_hour", defaults["run_hour"])))),
                            "max_albums_per_run": max(
                                1, min(100, int(raw.get("max_albums_per_run", defaults["max_albums_per_run"])))
                            ),
                            "sync_lidarr_lists_first": bool(
                                raw.get("sync_lidarr_lists_first", defaults["sync_lidarr_lists_first"])
                            ),
                        }
                    )
        except Exception as exc:  # noqa: BLE001
            logger.warning("Failed to load trending_auto.json, using defaults: %s", exc)
        return defaults

    def _save_settings(self) -> None:
        try:
            _atomic_write_json(self._settings_path, self._settings)
        except Exception as exc:  # noqa: BLE001
            logger.warning("Failed to persist trending_auto.json: %s", exc)

    def _load_history(self) -> dict[str, Any]:
        defaults: dict[str, Any] = {
            "items": [],
            "runs": [],
            "total_imported_all_time": 0,
            "last_scheduled_date": None,
        }
        try:
            if self._history_path.exists():
                raw = json.loads(self._history_path.read_text(encoding="utf-8"))
                if isinstance(raw, dict):
                    defaults["items"] = list(raw.get("items") or [])[:MAX_HISTORY_ITEMS]
                    defaults["runs"] = list(raw.get("runs") or [])[:MAX_RUN_SUMMARIES]
                    defaults["total_imported_all_time"] = int(raw.get("total_imported_all_time") or 0)
                    defaults["last_scheduled_date"] = raw.get("last_scheduled_date")
        except Exception as exc:  # noqa: BLE001
            logger.warning("Failed to load trending_auto_history.json: %s", exc)
        return defaults

    def _save_history(self) -> None:
        try:
            _atomic_write_json(self._history_path, self._history)
        except Exception as exc:  # noqa: BLE001
            logger.warning("Failed to persist trending_auto_history.json: %s", exc)

    def _compute_next_run_iso(self) -> str | None:
        if not self._settings.get("enabled"):
            return None
        now = datetime.now().astimezone()
        target_hour = int(self._settings.get("run_hour", 4))
        candidate = now.replace(hour=target_hour, minute=0, second=0, microsecond=0)
        today_str = now.strftime("%Y-%m-%d")
        if candidate <= now or self._last_scheduled_date == today_str:
            candidate = candidate + timedelta(days=1)
        return candidate.isoformat()

    def get_settings(self) -> dict[str, Any]:
        return dict(self._settings)

    def update_settings(
        self,
        *,
        enabled: bool | None = None,
        run_hour: int | None = None,
        max_albums_per_run: int | None = None,
        sync_lidarr_lists_first: bool | None = None,
    ) -> dict[str, Any]:
        if enabled is not None:
            self._settings["enabled"] = bool(enabled)
        if run_hour is not None:
            self._settings["run_hour"] = max(0, min(23, int(run_hour)))
        if max_albums_per_run is not None:
            self._settings["max_albums_per_run"] = max(1, min(100, int(max_albums_per_run)))
        if sync_lidarr_lists_first is not None:
            self._settings["sync_lidarr_lists_first"] = bool(sync_lidarr_lists_first)
        self._save_settings()
        return self.get_settings()

    async def get_status(self) -> dict[str, Any]:
        from services.slskd_fallback_service import get_slskd_fallback_service

        slskd = get_slskd_fallback_service()
        slskd_online = False
        slskd_configured = slskd.is_configured()
        if slskd_configured:
            try:
                st = await slskd.get_status()
                slskd_online = bool(st.get("online"))
            except Exception:  # noqa: BLE001
                slskd_online = False

        runs = self._history.get("runs") or []
        last_run = runs[0] if runs else None

        return {
            "settings": self.get_settings(),
            "slskd_configured": slskd_configured,
            "slskd_online": slskd_online,
            "live": dict(self._live),
            "next_run_at": self._compute_next_run_iso(),
            "last_run": last_run,
            "total_imported_all_time": int(self._history.get("total_imported_all_time") or 0),
            "recent_items_count": len(self._history.get("items") or []),
        }

    def get_history(self, *, limit: int = 100, status_filter: str | None = None) -> dict[str, Any]:
        items: list[dict[str, Any]] = list(self._history.get("items") or [])
        if status_filter and status_filter != "all":
            if status_filter == "skipped":
                items = [it for it in items if it.get("status") in ("no_match", "in_queue", "error")]
            else:
                items = [it for it in items if it.get("status") == status_filter]
        return {
            "items": items[: max(1, min(limit, MAX_HISTORY_ITEMS))],
            "runs": list(self._history.get("runs") or [])[:MAX_RUN_SUMMARIES],
            "total_imported_all_time": int(self._history.get("total_imported_all_time") or 0),
        }

    def clear_history(self) -> None:
        self._history["items"] = []
        self._save_history()

    def is_running(self) -> bool:
        return bool(self._sweep_task and not self._sweep_task.done())

    def trigger_run(self, *, max_albums: int | None = None, trigger: str = "manual") -> bool:
        if self.is_running():
            return False
        self._stop_requested = False
        limit = max_albums if max_albums is not None else int(self._settings.get("max_albums_per_run", 40))
        limit = max(1, min(100, int(limit)))
        self._sweep_task = asyncio.create_task(self._execute_sweep(max_albums=limit, trigger=trigger))
        return True

    def stop_run(self) -> bool:
        if not self.is_running():
            return False
        self._stop_requested = True
        self._live["phase"] = "stopping"
        return True

    def start_scheduler(self) -> asyncio.Task[None]:
        if self._scheduler_task and not self._scheduler_task.done():
            return self._scheduler_task
        self._scheduler_task = asyncio.create_task(self._scheduler_loop())
        return self._scheduler_task

    async def _scheduler_loop(self) -> None:
        logger.info(
            "TrendingAutoService daily scheduler started (enabled=%s, hour=%02d:00, max=%d)",
            self._settings.get("enabled"),
            self._settings.get("run_hour"),
            self._settings.get("max_albums_per_run"),
        )
        while True:
            try:
                await asyncio.sleep(60)
                if not self._settings.get("enabled") or self.is_running():
                    continue
                now = datetime.now().astimezone()
                today_str = now.strftime("%Y-%m-%d")
                target_hour = int(self._settings.get("run_hour", 4))
                if now.hour == target_hour and self._last_scheduled_date != today_str:
                    self._last_scheduled_date = today_str
                    self._history["last_scheduled_date"] = today_str
                    self._save_history()
                    logger.info("Starting scheduled daily Soulseek MP3-320 trending sweep")
                    self.trigger_run(trigger="scheduled")
            except asyncio.CancelledError:
                break
            except Exception as exc:  # noqa: BLE001
                logger.error("TrendingAutoService scheduler error: %s", exc, exc_info=True)

    def _record_item(self, entry: dict[str, Any]) -> None:
        items: list[dict[str, Any]] = self._history.setdefault("items", [])
        items.insert(0, entry)
        if len(items) > MAX_HISTORY_ITEMS:
            del items[MAX_HISTORY_ITEMS:]
        if entry.get("status") == "imported":
            self._history["total_imported_all_time"] = (
                int(self._history.get("total_imported_all_time") or 0) + 1
            )
        self._save_history()

    async def _execute_sweep(self, *, max_albums: int, trigger: str) -> None:
        from core.config import get_settings
        from core.dependencies import get_library_service, get_preferences_service
        from services.slskd_fallback_service import get_slskd_fallback_service

        started_at = _iso_now()
        self._live = {
            "running": True,
            "phase": "checking",
            "trigger": trigger,
            "started_at": started_at,
            "current_index": 0,
            "total_targets": 0,
            "current_artist": None,
            "current_album": None,
            "imported_count": 0,
            "skipped_count": 0,
            "error_count": 0,
            "last_error": None,
        }

        imported = 0
        no_match = 0
        errors = 0
        total_targets = 0
        cancelled = False

        try:
            slskd = get_slskd_fallback_service()
            if not slskd.is_configured():
                self._live["last_error"] = "Soulseek (slskd) is not configured."
                return

            st = await slskd.get_status()
            if not st.get("online"):
                self._live["last_error"] = "Soulseek (slskd) is currently offline."
                return

            prefs = get_preferences_service()
            lidarr_conn = prefs.get_lidarr_connection()
            app_settings = get_settings()
            lidarr_url = (lidarr_conn.lidarr_url or app_settings.lidarr_url or "").rstrip("/")
            lidarr_key = lidarr_conn.lidarr_api_key or app_settings.lidarr_api_key or ""
            if not lidarr_url or not lidarr_key:
                self._live["last_error"] = "Lidarr is not configured."
                return

            headers = {"X-Api-Key": lidarr_key, "Content-Type": "application/json"}

            async with httpx.AsyncClient(timeout=45.0, trust_env=False) as client:
                if self._settings.get("sync_lidarr_lists_first", True) and not self._stop_requested:
                    self._live["phase"] = "syncing_lists"
                    try:
                        await client.post(
                            f"{lidarr_url}/api/v1/command",
                            headers=headers,
                            json={"name": "ImportListSync"},
                        )
                        for _ in range(25):
                            if self._stop_requested:
                                break
                            await asyncio.sleep(1.0)
                    except Exception as exc:  # noqa: BLE001
                        logger.warning("TrendingAutoService ImportListSync warning: %s", exc)

                if self._stop_requested:
                    cancelled = True
                    return

                self._live["phase"] = "loading_missing"
                wanted_resp = await client.get(
                    f"{lidarr_url}/api/v1/wanted/missing",
                    headers=headers,
                    params={
                        "monitored": "true",
                        "sortKey": "releaseDate",
                        "sortDirection": "descending",
                        "pageSize": str(max(max_albums * 2, 80)),
                    },
                )
                wanted_resp.raise_for_status()
                records = (wanted_resp.json() or {}).get("records") or []

                queue_resp = await client.get(
                    f"{lidarr_url}/api/v1/queue",
                    headers=headers,
                    params={"pageSize": "200"},
                )
                in_queue: set[int] = set()
                if queue_resp.status_code == 200:
                    for qr in (queue_resp.json() or {}).get("records") or []:
                        if qr.get("albumId"):
                            in_queue.add(int(qr["albumId"]))

            targets: list[dict[str, Any]] = []
            for rec in records:
                aid = rec.get("id")
                if not aid or int(aid) in in_queue:
                    continue
                images = rec.get("images") or []
                cover_url = None
                for img in images:
                    if img.get("coverType") == "cover" and img.get("remoteUrl"):
                        cover_url = img["remoteUrl"]
                        break
                targets.append(
                    {
                        "lidarr_album_id": int(aid),
                        "album_mbid": rec.get("foreignAlbumId") or "",
                        "artist_name": (rec.get("artist") or {}).get("artistName") or "Unknown Artist",
                        "album_title": rec.get("title") or "Unknown Album",
                        "release_date": (rec.get("releaseDate") or "")[:10],
                        "cover_url": cover_url,
                    }
                )
                if len(targets) >= max_albums:
                    break

            total_targets = len(targets)
            self._live["total_targets"] = total_targets
            self._live["phase"] = "downloading"

            for idx, item in enumerate(targets, 1):
                if self._stop_requested:
                    cancelled = True
                    break

                self._live["current_index"] = idx
                self._live["current_artist"] = item["artist_name"]
                self._live["current_album"] = item["album_title"]

                t0 = time.monotonic()
                status_val = "no_match"
                err_msg: str | None = None
                try:
                    await asyncio.sleep(2.0)
                    if self._stop_requested:
                        cancelled = True
                        break
                    ok = await slskd.run_fallback(
                        album_mbid=item["album_mbid"],
                        lidarr_album_id=item["lidarr_album_id"],
                        artist_name=item["artist_name"],
                        album_title=item["album_title"],
                        request_type="album",
                        wait_seconds=0,
                    )
                    if ok:
                        status_val = "imported"
                        imported += 1
                        self._live["imported_count"] = imported
                    else:
                        status_val = "no_match"
                        no_match += 1
                        self._live["skipped_count"] = no_match
                except Exception as exc:  # noqa: BLE001
                    status_val = "error"
                    err_msg = str(exc)[:200]
                    errors += 1
                    self._live["error_count"] = errors
                    logger.warning(
                        "TrendingAutoService error on %s - %s: %s",
                        item["artist_name"],
                        item["album_title"],
                        exc,
                    )

                self._record_item(
                    {
                        "id": f"{item['lidarr_album_id']}-{int(time.time() * 1000)}",
                        "lidarr_album_id": item["lidarr_album_id"],
                        "album_mbid": item["album_mbid"],
                        "artist_name": item["artist_name"],
                        "album_title": item["album_title"],
                        "release_date": item["release_date"],
                        "cover_url": item["cover_url"],
                        "status": status_val,
                        "source": "soulseek",
                        "quality": "MP3-320",
                        "timestamp": _iso_now(),
                        "duration_seconds": round(time.monotonic() - t0, 1),
                        "error": err_msg,
                    }
                )

            if imported > 0:
                self._live["phase"] = "syncing_library"
                try:
                    await get_library_service().sync_library()
                except Exception as exc:  # noqa: BLE001
                    logger.warning("TrendingAutoService library sync failed: %s", exc)

        except Exception as exc:  # noqa: BLE001
            self._live["last_error"] = str(exc)[:240]
            logger.error("TrendingAutoService sweep failed: %s", exc, exc_info=True)
        finally:
            run_summary = {
                "started_at": started_at,
                "finished_at": _iso_now(),
                "trigger": trigger,
                "total_targets": total_targets,
                "imported": imported,
                "no_match": no_match,
                "errors": errors,
                "cancelled": cancelled,
                "error": self._live.get("last_error"),
            }
            runs: list[dict[str, Any]] = self._history.setdefault("runs", [])
            runs.insert(0, run_summary)
            if len(runs) > MAX_RUN_SUMMARIES:
                del runs[MAX_RUN_SUMMARIES:]
            self._save_history()

            self._live["running"] = False
            self._live["phase"] = "idle"
            self._live["current_artist"] = None
            self._live["current_album"] = None
            self._stop_requested = False


_trending_auto_singleton: TrendingAutoService | None = None


def get_trending_auto_service() -> TrendingAutoService:
    global _trending_auto_singleton
    if _trending_auto_singleton is None:
        _trending_auto_singleton = TrendingAutoService()
    return _trending_auto_singleton
