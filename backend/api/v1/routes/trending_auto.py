"""API routes for SongArr's built-in daily Soulseek (MP3-320) trending auto-downloader."""

from __future__ import annotations

from fastapi import APIRouter, Query
from pydantic import BaseModel, Field

from core.dependencies.type_aliases import CurrentAdminDep, CurrentUserDep
from infrastructure.msgspec_fastapi import MsgSpecRoute
from services.trending_auto_service import get_trending_auto_service

router = APIRouter(route_class=MsgSpecRoute, prefix="/trending-auto", tags=["trending-auto"])


class TrendingAutoSettingsUpdate(BaseModel):
    enabled: bool | None = None
    run_hour: int | None = Field(default=None, ge=0, le=23)
    max_albums_per_run: int | None = Field(default=None, ge=1, le=100)
    sync_lidarr_lists_first: bool | None = None


class TrendingAutoRunRequest(BaseModel):
    max_albums: int | None = Field(default=None, ge=1, le=100)


@router.get("/status")
async def get_trending_auto_status(_current_user: CurrentUserDep):
    return await get_trending_auto_service().get_status()


@router.get("/history")
async def get_trending_auto_history(
    _current_user: CurrentUserDep,
    limit: int = Query(100, ge=1, le=250),
    status: str | None = Query(default=None),
):
    return get_trending_auto_service().get_history(limit=limit, status_filter=status)


@router.put("/settings")
async def update_trending_auto_settings(
    payload: TrendingAutoSettingsUpdate,
    _admin: CurrentAdminDep,
):
    service = get_trending_auto_service()
    settings = service.update_settings(
        enabled=payload.enabled,
        run_hour=payload.run_hour,
        max_albums_per_run=payload.max_albums_per_run,
        sync_lidarr_lists_first=payload.sync_lidarr_lists_first,
    )
    return {"settings": settings, "next_run_at": (await service.get_status()).get("next_run_at")}


@router.post("/run")
async def run_trending_auto_now(
    _admin: CurrentAdminDep,
    payload: TrendingAutoRunRequest | None = None,
):
    service = get_trending_auto_service()
    max_albums = payload.max_albums if payload else None
    started = service.trigger_run(max_albums=max_albums, trigger="manual")
    return {"started": started, "running": service.is_running()}


@router.post("/stop")
async def stop_trending_auto(_admin: CurrentAdminDep):
    service = get_trending_auto_service()
    stopping = service.stop_run()
    return {"stopping": stopping, "running": service.is_running()}


@router.delete("/history")
async def clear_trending_auto_history(_admin: CurrentAdminDep):
    get_trending_auto_service().clear_history()
    return {"cleared": True}
