import logging
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query

from api.v1.schemas.local_files import (
    LocalAlbumMatch,
    LocalAlbumSummary,
    LocalArtistsPaginatedResponse,
    LocalGenreInfo,
    LocalMixAlbum,
    LocalPaginatedResponse,
    LocalRadioResponse,
    LocalSongsPaginatedResponse,
    LocalStorageStats,
    LocalSuggestionsResponse,
    LocalTrackInfo,
)
from core.dependencies import get_local_files_service
from core.exceptions import ExternalServiceError
from infrastructure.resilience.retry import CircuitOpenError
from infrastructure.msgspec_fastapi import MsgSpecRoute
from services.local_files_service import LocalFilesService

logger = logging.getLogger(__name__)

router = APIRouter(route_class=MsgSpecRoute, prefix="/local", tags=["local-files"])


@router.get("/albums", response_model=LocalPaginatedResponse)
async def get_local_albums(
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    sort_by: Literal["name", "date_added", "year"] = "name",
    sort_order: Literal["asc", "desc"] = Query(default="asc"),
    q: str | None = Query(default=None, min_length=1),
    genre: str | None = Query(default=None, min_length=1),
    service: LocalFilesService = Depends(get_local_files_service),
) -> LocalPaginatedResponse:
    try:
        return await service.get_albums(
            limit=limit,
            offset=offset,
            sort_by=sort_by,
            sort_order=sort_order,
            search_query=q,
            genre=genre,
        )
    except ExternalServiceError as e:
        logger.error("Failed to get local albums: %s", e)
        raise HTTPException(status_code=502, detail="Failed to get local albums")


@router.get("/albums/match/{musicbrainz_id}", response_model=LocalAlbumMatch)
async def match_local_album(
    musicbrainz_id: str,
    service: LocalFilesService = Depends(get_local_files_service),
) -> LocalAlbumMatch:
    try:
        return await service.match_album_by_mbid(musicbrainz_id)
    except ExternalServiceError as e:
        logger.error("Failed to match local album %s: %s", musicbrainz_id, e)
        raise HTTPException(status_code=502, detail="Failed to match local album")


@router.get(
    "/albums/{album_id}/tracks", response_model=list[LocalTrackInfo]
)
async def get_local_album_tracks(
    album_id: int,
    service: LocalFilesService = Depends(get_local_files_service),
) -> list[LocalTrackInfo]:
    try:
        return await service.get_album_tracks_by_id(album_id)
    except ExternalServiceError as e:
        logger.error("Failed to get local album tracks %d: %s", album_id, e)
        raise HTTPException(
            status_code=502, detail="Failed to get local album tracks"
        )


@router.get("/search", response_model=list[LocalAlbumSummary])
async def search_local(
    q: str = Query(min_length=1),
    service: LocalFilesService = Depends(get_local_files_service),
) -> list[LocalAlbumSummary]:
    try:
        return await service.search(q)
    except ExternalServiceError as e:
        logger.error("Failed to search local files: %s", e)
        raise HTTPException(
            status_code=502, detail="Failed to search local files"
        )


@router.get("/search/all")
async def search_local_all(
    q: str = Query(min_length=1, max_length=120),
    limit: int = Query(default=15, ge=1, le=50),
    service: LocalFilesService = Depends(get_local_files_service),
) -> dict[str, object]:
    try:
        return await service.search_all(q, limit=limit)
    except (ExternalServiceError, CircuitOpenError, ConnectionError, OSError) as e:
        logger.error("Failed to search all local music: %s", e)
        raise HTTPException(
            status_code=502, detail="Failed to search local music"
        )


@router.get("/recent", response_model=list[LocalAlbumSummary])
async def get_local_recent(
    limit: int = Query(default=20, ge=1, le=50),
    service: LocalFilesService = Depends(get_local_files_service),
) -> list[LocalAlbumSummary]:
    try:
        return await service.get_recently_added(limit=limit)
    except ExternalServiceError as e:
        logger.error("Failed to get recent local albums: %s", e)
        raise HTTPException(
            status_code=502, detail="Failed to get recent local albums"
        )


@router.get("/stats", response_model=LocalStorageStats)
async def get_local_stats(
    service: LocalFilesService = Depends(get_local_files_service),
) -> LocalStorageStats:
    return await service.get_storage_stats()


@router.get("/artists", response_model=LocalArtistsPaginatedResponse)
async def get_local_artists(
    limit: int = Query(default=48, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    sort_by: Literal["name", "album_count", "track_count"] = "name",
    sort_order: Literal["asc", "desc"] = Query(default="asc"),
    q: str | None = Query(default=None, min_length=1),
    genre: str | None = Query(default=None, min_length=1),
    service: LocalFilesService = Depends(get_local_files_service),
) -> LocalArtistsPaginatedResponse:
    try:
        return await service.get_artists(
            limit=limit,
            offset=offset,
            sort_by=sort_by,
            sort_order=sort_order,
            search_query=q,
            genre=genre,
        )
    except (ExternalServiceError, CircuitOpenError, ConnectionError, OSError) as e:
        logger.error("Failed to get local artists: %s", e)
        raise HTTPException(status_code=502, detail="Failed to get local artists")


@router.get("/songs", response_model=LocalSongsPaginatedResponse)
async def get_local_songs(
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    sort_by: Literal["title", "artist", "album"] = "title",
    sort_order: Literal["asc", "desc"] = Query(default="asc"),
    q: str | None = Query(default=None, min_length=1),
    genre: str | None = Query(default=None, min_length=1),
    service: LocalFilesService = Depends(get_local_files_service),
) -> LocalSongsPaginatedResponse:
    try:
        return await service.get_songs(
            limit=limit,
            offset=offset,
            sort_by=sort_by,
            sort_order=sort_order,
            search_query=q,
            genre=genre,
        )
    except (ExternalServiceError, CircuitOpenError, ConnectionError, OSError) as e:
        logger.error("Failed to get local songs: %s", e)
        raise HTTPException(status_code=502, detail="Failed to get local songs")


@router.get("/genres", response_model=list[LocalGenreInfo])
async def get_local_genres(
    limit: int = Query(default=40, ge=1, le=100),
    service: LocalFilesService = Depends(get_local_files_service),
) -> list[LocalGenreInfo]:
    try:
        return await service.get_genres(limit=limit)
    except (ExternalServiceError, CircuitOpenError, ConnectionError, OSError):
        raise HTTPException(status_code=502, detail="Could not load genres from Lidarr")


@router.get("/suggestions", response_model=LocalSuggestionsResponse)
async def get_local_suggestions(
    service: LocalFilesService = Depends(get_local_files_service),
) -> LocalSuggestionsResponse:
    try:
        return await service.get_suggestions()
    except (ExternalServiceError, CircuitOpenError, ConnectionError, OSError):
        raise HTTPException(status_code=502, detail="Could not build library suggestions")


@router.get("/mix", response_model=list[LocalMixAlbum])
async def get_local_mix(
    mode: Literal["recent", "shuffle", "genre", "decade", "artist", "deep_cuts"],
    genre: str | None = Query(default=None, min_length=1),
    decade: int | None = Query(default=None, ge=1920, le=2039),
    artist: str | None = Query(default=None, min_length=1),
    service: LocalFilesService = Depends(get_local_files_service),
) -> list[LocalMixAlbum]:
    try:
        return await service.get_mix(mode, genre=genre, decade=decade, artist=artist)
    except (ExternalServiceError, CircuitOpenError, ConnectionError, OSError):
        raise HTTPException(status_code=502, detail="Could not build a mix from Lidarr")


@router.get("/radio", response_model=LocalRadioResponse)
async def get_local_radio(
    genre: str | None = Query(default=None, min_length=1),
    artist: str | None = Query(default=None, min_length=1),
    exclude: str | None = Query(default=None),
    count: int = Query(default=12, ge=1, le=30),
    service: LocalFilesService = Depends(get_local_files_service),
) -> LocalRadioResponse:
    exclude_ids: set[int] = set()
    if exclude:
        for part in exclude.split(","):
            part = part.strip()
            if part.isdigit():
                exclude_ids.add(int(part))
    try:
        return await service.get_radio_batch(
            genre=genre,
            artist=artist,
            exclude_track_ids=exclude_ids,
            count=count,
        )
    except (ExternalServiceError, CircuitOpenError, ConnectionError, OSError):
        raise HTTPException(status_code=502, detail="Could not build radio queue from Lidarr")


@router.post("/refresh", status_code=204)
async def refresh_local_catalog(
    service: LocalFilesService = Depends(get_local_files_service),
) -> None:
    try:
        await service.refresh_catalog()
    except (ExternalServiceError, CircuitOpenError, ConnectionError, OSError):
        raise HTTPException(status_code=502, detail="Could not refresh the library from Lidarr")
