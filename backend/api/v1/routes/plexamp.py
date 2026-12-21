"""Plexamp feature suite API routes: Ratings, History, Aural Fixations, Stations, Sonic Adventure, Mix Builder, Guest DJs, Smart Playlists."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from core.dependencies import get_plexamp_service
from infrastructure.msgspec_fastapi import MsgSpecRoute
from services.plexamp_service import PlexampService

router = APIRouter(route_class=MsgSpecRoute, prefix="/plexamp", tags=["plexamp"])


class RatingRequest(BaseModel):
    source_type: str = "local"
    track_source_id: str
    rating: float = Field(ge=0.0, le=5.0)
    track_name: str = ""
    artist_name: str = ""
    album_name: str = ""
    album_id: str = ""
    cover_url: str | None = None
    stream_url: str | None = None
    format: str | None = None
    duration_seconds: float | None = None


class PlayRecordRequest(BaseModel):
    source_type: str = "local"
    track_source_id: str
    track_name: str
    artist_name: str
    album_name: str = ""
    album_id: str = ""
    cover_url: str | None = None
    stream_url: str | None = None
    format: str | None = None
    duration_seconds: float | None = None


class SonicAdventureRequest(BaseModel):
    seeds: list[str] = Field(min_length=2, max_length=5)
    track_count: int = Field(default=20, ge=6, le=50)


class MixBuilderRequest(BaseModel):
    artists: list[str] = Field(default_factory=list)
    genres: list[str] = Field(default_factory=list)
    decades: list[int] = Field(default_factory=list)
    min_rating: float = Field(default=0.0, ge=0.0, le=5.0)
    unplayed_only: bool = False
    include_similar: bool = False
    sort: str = "shuffle"
    limit: int = Field(default=25, ge=5, le=60)


class SmartPlaylistCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    rules: MixBuilderRequest


class SonicSageRequest(BaseModel):
    prompt: str = Field(min_length=2, max_length=240)
    track_count: int = Field(default=20, ge=6, le=50)


@router.get("/ratings")
async def get_ratings(
    min_rating: float = Query(default=0.0, ge=0.0, le=5.0),
    service: PlexampService = Depends(get_plexamp_service),
) -> list[dict[str, Any]]:
    return await service.get_ratings(min_rating=min_rating)


@router.put("/ratings")
async def set_rating(
    body: RatingRequest,
    service: PlexampService = Depends(get_plexamp_service),
) -> dict[str, Any]:
    return await service.set_rating(body.model_dump())


@router.post("/plays")
async def record_play(
    body: PlayRecordRequest,
    service: PlexampService = Depends(get_plexamp_service),
) -> dict[str, Any]:
    return await service.record_play(body.model_dump())


@router.get("/history")
async def get_history(
    limit: int = Query(default=50, ge=1, le=200),
    service: PlexampService = Depends(get_plexamp_service),
) -> list[dict[str, Any]]:
    return await service.get_history(limit=limit)


@router.get("/fixations")
async def get_aural_fixations(
    days: int | None = Query(default=30, ge=0, le=3650),
    limit: int = Query(default=12, ge=1, le=50),
    service: PlexampService = Depends(get_plexamp_service),
) -> dict[str, Any]:
    effective_days = days if days and days > 0 else None
    return await service.get_aural_fixations(days=effective_days, limit=limit)


@router.get("/stations")
async def get_stations(
    service: PlexampService = Depends(get_plexamp_service),
) -> dict[str, Any]:
    return await service.get_stations()


@router.post("/stations/{station_id:path}/play")
async def play_station(
    station_id: str,
    limit: int = Query(default=24, ge=5, le=60),
    service: PlexampService = Depends(get_plexamp_service),
) -> dict[str, Any]:
    return await service.play_station(station_id, limit=limit)


@router.post("/sonic-adventure")
async def build_sonic_adventure(
    body: SonicAdventureRequest,
    service: PlexampService = Depends(get_plexamp_service),
) -> dict[str, Any]:
    return await service.build_sonic_adventure(body.seeds, track_count=body.track_count)


@router.post("/mix-builder")
async def build_mix(
    body: MixBuilderRequest,
    service: PlexampService = Depends(get_plexamp_service),
) -> dict[str, Any]:
    return await service.build_custom_mix(body.model_dump())


@router.get("/guest-dj")
async def get_guest_dj(
    mode: str = Query(default="stretch"),
    artist: str | None = Query(default=None),
    genre: str | None = Query(default=None),
    year: int | None = Query(default=None),
    exclude: str | None = Query(default=None),
    count: int = Query(default=10, ge=1, le=30),
    service: PlexampService = Depends(get_plexamp_service),
) -> dict[str, Any]:
    excluded = {part.strip() for part in (exclude or "").split(",") if part.strip()}
    return await service.get_guest_dj_tracks(
        mode=mode,
        current_artist=artist,
        current_genre=genre,
        current_year=year,
        exclude_ids=excluded,
        count=count,
    )


@router.get("/smart-playlists")
async def list_smart_playlists(
    service: PlexampService = Depends(get_plexamp_service),
) -> list[dict[str, Any]]:
    return await service.list_smart_playlists()


@router.post("/smart-playlists")
async def create_smart_playlist(
    body: SmartPlaylistCreateRequest,
    service: PlexampService = Depends(get_plexamp_service),
) -> dict[str, Any]:
    return await service.save_smart_playlist(body.name, body.rules.model_dump())


@router.delete("/smart-playlists/{playlist_id}")
async def delete_smart_playlist(
    playlist_id: str,
    service: PlexampService = Depends(get_plexamp_service),
) -> dict[str, bool]:
    deleted = await service.delete_smart_playlist(playlist_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Smart playlist not found")
    return {"deleted": True}


@router.post("/smart-playlists/{playlist_id}/play")
async def play_smart_playlist(
    playlist_id: str,
    service: PlexampService = Depends(get_plexamp_service),
) -> dict[str, Any]:
    result = await service.play_smart_playlist(playlist_id)
    if result is None:
        raise HTTPException(status_code=404, detail="Smart playlist not found")
    return result


@router.get("/similar")
async def get_sonically_similar(
    artist: str | None = Query(default=None),
    album: str | None = Query(default=None),
    year: int | None = Query(default=None),
    limit: int = Query(default=12, ge=4, le=30),
    service: PlexampService = Depends(get_plexamp_service),
) -> dict[str, Any]:
    return await service.get_sonically_similar(artist=artist, album=album, year=year, limit=limit)


@router.post("/sonic-sage")
async def build_sonic_sage(
    body: SonicSageRequest,
    service: PlexampService = Depends(get_plexamp_service),
) -> dict[str, Any]:
    return await service.build_sonic_sage(body.prompt, track_count=body.track_count)
