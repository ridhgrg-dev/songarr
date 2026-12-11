import msgspec.structs
from fastapi import APIRouter, Depends, HTTPException, Request
from api.v1.schemas.request import (
    AlbumRequest,
    BatchAlbumRequest,
    BatchCancelRequest,
    BatchCancelResponse,
    BatchRequestResponse,
    QueueStatusResponse,
    RequestAcceptedResponse,
    SongRequest,
)
from core.dependencies import get_request_service
from core.dependencies.type_aliases import CurrentUserDep
from infrastructure.msgspec_fastapi import MsgSpecBody, MsgSpecRoute
from infrastructure.validators import validate_mbid
from services.request_service import RequestService

router = APIRouter(route_class=MsgSpecRoute, prefix="/requests", tags=["requests"])


@router.post("/new", response_model=RequestAcceptedResponse, status_code=202)
async def request_album(
    current_user: CurrentUserDep,
    album_request: AlbumRequest = MsgSpecBody(AlbumRequest),
    request_service: RequestService = Depends(get_request_service),
):
    return await request_service.request_album(
        album_request.musicbrainz_id,
        artist=album_request.artist,
        album=album_request.album,
        year=album_request.year,
        artist_mbid=album_request.artist_mbid,
        monitor_artist=album_request.monitor_artist,
        auto_download_artist=album_request.auto_download_artist,
        user_id=current_user.id,
        user_role=current_user.role,
        requested_by_name=current_user.display_name,
    )


@router.post("/batch", response_model=BatchRequestResponse, status_code=202)
async def request_batch(
    current_user: CurrentUserDep,
    batch: BatchAlbumRequest = MsgSpecBody(BatchAlbumRequest),
    request_service: RequestService = Depends(get_request_service),
):
    return await request_service.request_batch(
        items=[msgspec.structs.asdict(item) for item in batch.items],
        monitor_artist=batch.monitor_artist,
        auto_download_artist=batch.auto_download_artist,
        user_id=current_user.id,
        user_role=current_user.role,
        requested_by_name=current_user.display_name,
    )


@router.post("/batch/cancel", response_model=BatchCancelResponse)
async def cancel_batch(
    current_user: CurrentUserDep,
    body: BatchCancelRequest = MsgSpecBody(BatchCancelRequest),
    request_service: RequestService = Depends(get_request_service),
):
    user_id = None if current_user.role == "admin" else current_user.id
    return await request_service.cancel_batch(body.musicbrainz_ids, user_id=user_id)


@router.get("/new/queue-status", response_model=QueueStatusResponse)
async def get_queue_status(
    request_service: RequestService = Depends(get_request_service)
):
    return request_service.get_queue_status()


@router.post("/song", response_model=RequestAcceptedResponse, status_code=202)
async def request_song(
    current_user: CurrentUserDep,
    song_request: SongRequest = MsgSpecBody(SongRequest),
    request_service: RequestService = Depends(get_request_service),
):
    return await request_service.request_song(
        recording_mbid=song_request.recording_mbid,
        song_title=song_request.song_title,
        artist=song_request.artist,
        artist_mbid=song_request.artist_mbid,
        release_group_id=song_request.release_group_id,
        release_title=song_request.release_title,
        release_type=song_request.release_type,
        year=song_request.year,
        user_id=current_user.id,
        user_role=current_user.role,
        requested_by_name=current_user.display_name,
    )


@router.get("/slskd/status")
async def get_slskd_status(_current_user: CurrentUserDep):
    from services.slskd_fallback_service import get_slskd_fallback_service

    return await get_slskd_fallback_service().get_status()


@router.post("/{musicbrainz_id}/slskd-retry")
async def retry_via_slskd(
    musicbrainz_id: str,
    current_user: CurrentUserDep,
    request_service: RequestService = Depends(get_request_service),
):
    from core.exceptions import ExternalServiceError
    from services.slskd_fallback_service import get_slskd_fallback_service

    try:
        validate_mbid(musicbrainz_id)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid MusicBrainz ID")

    slskd_svc = get_slskd_fallback_service()
    if not slskd_svc.is_configured():
        raise ExternalServiceError("Soulseek (slskd) fallback is not configured.")

    record = await request_service._request_history.async_get_record(musicbrainz_id)
    if not record or not record.lidarr_album_id:
        raise ExternalServiceError("No Lidarr album record found for this request yet.")

    if current_user.role != "admin" and record.user_id != current_user.id:
        raise HTTPException(status_code=403, detail="Not authorized to retry this request")

    await request_service._request_history.async_update_status(musicbrainz_id, "downloading")
    slskd_svc.schedule_fallback(
        album_mbid=musicbrainz_id,
        lidarr_album_id=int(record.lidarr_album_id),
        artist_name=record.artist_name,
        album_title=record.album_title,
        song_title=record.song_title,
        request_type=record.request_type or "album",
        request_history=request_service._request_history,
        on_import_callback=request_service._request_queue._on_import_callback,
        wait_seconds=0.0,
        force=True,
    )
    return {
        "success": True,
        "message": f"Triggered Soulseek search for '{record.song_title or record.album_title}'",
    }
