from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest

from core.config import Settings
from core.exceptions import LidarrNotFoundError, NonRetriableExternalServiceError
from infrastructure.cache.memory_cache import InMemoryCache
from infrastructure.crypto import encrypt, init_crypto
from infrastructure.persistence.request_history import RequestHistoryStore
from models.search import SongSearchResult
from repositories.github_repository import GITHUB_API_URL
from repositories.lidarr.base import LidarrBase, reset_lidarr_circuit_breaker, _lidarr_circuit_breaker
from repositories.musicbrainz_base import escape_lucene_phrase, escape_lucene_query
from repositories.musicbrainz_song import MusicBrainzSongMixin, _pick_song_release_groups
from services.request_service import RequestService
from services.search_service import SearchService


def test_github_update_url_points_to_songarr():
    assert GITHUB_API_URL == "https://api.github.com/repos/ridhgrg-dev/songarr/releases"


def test_settings_decrypt_secrets_restores_plaintext_after_restart(tmp_path: Path):
    config_dir = tmp_path / "config"
    init_crypto(config_dir)

    raw_key = "3f6f16a1b2c3d4e5f60718293a4b5c6d"
    s1 = Settings(root_app_dir=tmp_path, lidarr_api_key=raw_key)
    s1.save_to_file()

    # On disk the key must be Fernet-encrypted, not plaintext
    saved_text = (config_dir / "config.json").read_text()
    assert raw_key not in saved_text
    assert "gAAAAA" in saved_text

    # Simulate container restart: load_from_file() before crypto, then decrypt_secrets()
    s2 = Settings(root_app_dir=tmp_path)
    s2.load_from_file()
    assert s2.lidarr_api_key.startswith("gAAAAA")

    s2.decrypt_secrets()
    assert s2.lidarr_api_key == raw_key


def test_settings_user_agent_is_songarr():
    s = Settings(instance_id="12345678-aaaa-bbbb-cccc-1234567890ab")
    ua = s.get_user_agent()
    assert ua.startswith("Songarr/1.0")
    assert "ridhgrg-dev/songarr" in ua


@pytest.mark.asyncio
async def test_lidarr_401_and_404_do_not_retry_three_times():
    reset_lidarr_circuit_breaker()
    settings = Settings(lidarr_url="http://lidarr.local:8686", lidarr_api_key="bad-key")
    client = AsyncMock(spec=httpx.AsyncClient)
    cache = InMemoryCache()
    repo = LidarrBase(settings, client, cache)

    # 401 should fail immediately on attempt 1 (not retry 3x)
    resp_401 = httpx.Response(401, text="Unauthorized")
    client.request = AsyncMock(return_value=resp_401)
    with pytest.raises(NonRetriableExternalServiceError):
        await repo._get("/api/v1/queue")
    assert client.request.await_count == 1

    # 404 should fail immediately on attempt 1 and NOT increment circuit breaker failures
    reset_lidarr_circuit_breaker()
    resp_404 = httpx.Response(404, text="Not Found")
    client.request = AsyncMock(return_value=resp_404)
    with pytest.raises(LidarrNotFoundError):
        await repo._get("/api/v1/album/99999")
    assert client.request.await_count == 1
    assert _lidarr_circuit_breaker.failure_count == 0


def test_lucene_escaping_handles_special_chars():
    assert "\\/" in escape_lucene_query("AC/DC")
    assert "\\!" in escape_lucene_query("P!nk")
    assert "\\(" in escape_lucene_query("Song (Live): Remix")
    assert "\\\"" in escape_lucene_phrase("Say \"Hello\"")


def test_pick_song_release_groups_prefers_official_single_over_album():
    releases = [
        {
            "id": "rel-comp",
            "title": "Greatest Hits",
            "status": "Official",
            "date": "2022-01-01",
            "release-group": {
                "id": "rg-comp",
                "title": "Greatest Hits",
                "primary-type": "Album",
                "secondary-types": ["Compilation"],
            },
        },
        {
            "id": "rel-album",
            "title": "After Hours",
            "status": "Official",
            "date": "2020-03-20",
            "release-group": {
                "id": "rg-album",
                "title": "After Hours",
                "primary-type": "Album",
                "secondary-types": [],
            },
        },
        {
            "id": "rel-single",
            "title": "Blinding Lights",
            "status": "Official",
            "date": "2019-11-29",
            "release-group": {
                "id": "rg-single",
                "title": "Blinding Lights",
                "primary-type": "Single",
                "secondary-types": [],
            },
        },
    ]
    picked = _pick_song_release_groups(releases)
    assert picked["is_single_release"] is True
    assert picked["request_mbid"] == "rg-single"
    assert picked["request_release_type"] == "Single"
    assert picked["album_mbid"] == "rg-album"
    assert picked["album_title"] == "After Hours"
    assert picked["year"] == 2019


def test_pick_song_release_groups_falls_back_to_album_when_no_single():
    releases = [
        {
            "id": "rel-album",
            "title": "Random Access Memories",
            "status": "Official",
            "date": "2013-05-17",
            "release-group": {
                "id": "rg-ram",
                "title": "Random Access Memories",
                "primary-type": "Album",
                "secondary-types": [],
            },
        }
    ]
    picked = _pick_song_release_groups(releases)
    assert picked["is_single_release"] is False
    assert picked["request_mbid"] == "rg-ram"
    assert picked["request_release_type"] == "Album"
    assert picked["album_mbid"] == "rg-ram"


@pytest.mark.asyncio
async def test_search_songs_dedupes_and_prefers_single():
    class _StubRepo(MusicBrainzSongMixin):
        def __init__(self):
            self._cache = InMemoryCache()

    repo = _StubRepo()
    fake_payload = MagicMock()
    fake_payload.recordings = [
        {
            "id": "rec-1",
            "title": "Blinding Lights",
            "score": 98,
            "length": 200040,
            "artist-credit": [{"name": "The Weeknd", "artist": {"id": "art-1", "name": "The Weeknd"}}],
            "releases": [
                {
                    "id": "r1",
                    "status": "Official",
                    "date": "2020-03-20",
                    "release-group": {"id": "rg-album", "title": "After Hours", "primary-type": "Album", "secondary-types": []},
                }
            ],
        },
        {
            "id": "rec-2",
            "title": "Blinding Lights",
            "score": 95,
            "length": 200040,
            "artist-credit": [{"name": "The Weeknd", "artist": {"id": "art-1", "name": "The Weeknd"}}],
            "releases": [
                {
                    "id": "r2",
                    "status": "Official",
                    "date": "2019-11-29",
                    "release-group": {"id": "rg-single", "title": "Blinding Lights", "primary-type": "Single", "secondary-types": []},
                },
                {
                    "id": "r3",
                    "status": "Official",
                    "date": "2020-03-20",
                    "release-group": {"id": "rg-album", "title": "After Hours", "primary-type": "Album", "secondary-types": []},
                },
            ],
        },
    ]

    with patch("repositories.musicbrainz_song.mb_api_get", AsyncMock(return_value=fake_payload)):
        songs = await repo.search_songs("Blinding Lights", limit=10)

    assert len(songs) == 1
    assert songs[0].recording_mbid == "rec-2"
    assert songs[0].is_single_release is True
    assert songs[0].request_mbid == "rg-single"
    assert songs[0].album_mbid == "rg-album"


@pytest.mark.asyncio
async def test_request_song_records_song_history_and_enqueues_single(tmp_path: Path):
    history = RequestHistoryStore(tmp_path / "queue.db")
    lidarr_repo = MagicMock()
    lidarr_repo.is_configured.return_value = True
    request_queue = AsyncMock()
    request_queue.enqueue = AsyncMock(return_value=True)
    mb_repo = AsyncMock()
    mb_repo.resolve_recording_release_group = AsyncMock(return_value={
        "recording_mbid": "rec-123",
        "song_title": "Blinding Lights",
        "artist": "The Weeknd",
        "artist_mbid": "art-1",
        "request_mbid": "rg-single-123",
        "request_release_title": "Blinding Lights",
        "request_release_type": "Single",
        "is_single_release": True,
        "year": 2019,
    })

    svc = RequestService(lidarr_repo, request_queue, history, mb_repo=mb_repo)
    resp = await svc.request_song(
        recording_mbid="rec-123",
        song_title="Blinding Lights",
        user_id="u-1",
        user_role="admin",
        requested_by_name="Ridh",
    )

    assert resp.success is True
    assert resp.musicbrainz_id == "rg-single-123"
    assert resp.status == "pending"
    request_queue.enqueue.assert_awaited_once_with("rg-single-123")

    rec = await history.async_get_record("rg-single-123")
    assert rec is not None
    assert rec.request_type == "song"
    assert rec.song_title == "Blinding Lights"
    assert rec.recording_mbid == "rec-123"
    assert rec.album_title == "Blinding Lights (Single)"


@pytest.mark.asyncio
async def test_search_service_marks_song_in_library_if_album_owned():
    mb_repo = AsyncMock()
    song = SongSearchResult(
        title="Blinding Lights",
        recording_mbid="rec-1",
        artist="The Weeknd",
        request_mbid="rg-single",
        album_mbid="rg-album",
        is_single_release=True,
        request_release_type="Single",
    )
    mb_repo.search_grouped = AsyncMock(return_value={"artists": [], "albums": [], "songs": [song]})

    lidarr_repo = AsyncMock()
    lidarr_repo.get_library_mbids = AsyncMock(return_value={"rg-album"})
    lidarr_repo.get_queue = AsyncMock(return_value=[])
    lidarr_repo.get_monitored_no_files_mbids = AsyncMock(return_value=set())

    prefs = MagicMock()
    prefs.get_preferences.return_value = MagicMock(secondary_types=["studio"])

    SearchService._search_cache.clear()
    svc = SearchService(mb_repo, lidarr_repo, MagicMock(), prefs)
    res = await svc.search("Blinding Lights", limit_artists=5, limit_albums=5, limit_songs=5)
    assert len(res.songs) == 1
    assert res.songs[0].in_library is True
    assert res.songs[0].requested is False


def test_slskd_fallback_clean_and_score():
    from services.slskd_fallback_service import SlskdFallbackService, _clean_search_term, _score_audio_file

    assert _clean_search_term("At My Worst (Single)") == "At My Worst"
    assert _clean_search_term("Pink Sweat$ feat. Kehlani") == "Pink Sweat"
    flac_score = _score_audio_file("01 - Babydoll.flac", "Babydoll", True, 5_000_000, 0)
    mp3_score = _score_audio_file("01 - Babydoll.mp3", "Babydoll", False, 100_000, 10)
    assert flac_score > mp3_score

    unconfigured = SlskdFallbackService(slskd_url="", slskd_api_key="")
    assert not unconfigured.is_configured()
    configured = SlskdFallbackService(slskd_url="http://gluetun:5030", slskd_api_key="testkey")
    assert configured.is_configured()


def test_slskd_fallback_penalizes_acapella():
    from services.slskd_fallback_service import _score_audio_file

    studio = _score_audio_file("music/Ella Langley/01 - Choosin Texas.flac", "Choosin Texas", True, 2_000_000, 0)
    acca = _score_audio_file("DJTools/03.ACCAPELLAS/Ella Langley - Choosin Texas (LDS Acca).mp3", "Choosin Texas", True, 9_000_000, 0)
    assert studio > acca


def test_slskd_fallback_duration_check():
    from services.slskd_fallback_service import _score_audio_file

    good = _score_audio_file("01 - Song.flac", "Song", True, 2_000_000, 0, file_length_sec=182, expected_duration_sec=180)
    preview = _score_audio_file("01 - Song.flac", "Song", True, 2_000_000, 0, file_length_sec=30, expected_duration_sec=180)
    assert good > preview


@pytest.mark.asyncio
async def test_remove_ghost_album_already_absent_in_lidarr():
    from unittest.mock import AsyncMock, MagicMock
    from services.library_service import LibraryService

    lidarr_repo = MagicMock()
    lidarr_repo.get_album_details = AsyncMock(return_value=None)
    library_db = MagicMock()
    library_db.clear = AsyncMock()
    memory_cache = MagicMock()
    memory_cache.delete = AsyncMock()
    memory_cache.clear_prefix = AsyncMock()

    svc = LibraryService(
        lidarr_repo=lidarr_repo,
        cover_repo=None,
        preferences_service=MagicMock(),
        library_db=library_db,
        memory_cache=memory_cache,
    )

    preview = await svc.get_album_removal_preview("50827cae-43e7-46f8-a724-f72c193d0165")
    assert preview.success is True
    assert preview.artist_will_be_removed is False

    res = await svc.remove_album("50827cae-43e7-46f8-a724-f72c193d0165", delete_files=True)
    assert res.success is True
    library_db.clear.assert_awaited_once()
