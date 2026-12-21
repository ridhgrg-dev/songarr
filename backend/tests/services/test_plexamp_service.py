"""Unit tests for PlexampStore and PlexampService (ratings, history, Aural Fixations, stations, Sonic Adventure, Mix Builder, Guest DJs, Smart Playlists)."""

from __future__ import annotations

import threading
from pathlib import Path

import pytest

from api.v1.schemas.local_files import LocalAlbumSummary, LocalTrackInfo
from infrastructure.persistence.plexamp_store import PlexampStore
from services.plexamp_service import PlexampService


class _FakeLocalFiles:
    def __init__(self) -> None:
        import asyncio
        self._mix_album_slots = asyncio.Semaphore(4)
        self._albums = [
            {
                "id": 1,
                "title": "OK Computer",
                "foreignAlbumId": "mbid-1",
                "releaseDate": "1997-05-21",
                "added": "2024-01-01T00:00:00Z",
                "genres": ["Alternative Rock", "Art Rock"],
                "artist": {"artistName": "Radiohead", "foreignArtistId": "art-1", "genres": ["Alternative Rock"]},
                "statistics": {"trackFileCount": 2},
            },
            {
                "id": 2,
                "title": "In Rainbows",
                "foreignAlbumId": "mbid-2",
                "releaseDate": "2007-10-10",
                "added": "2025-05-01T00:00:00Z",
                "genres": ["Alternative Rock", "Electronic"],
                "artist": {"artistName": "Radiohead", "foreignArtistId": "art-1", "genres": ["Alternative Rock"]},
                "statistics": {"trackFileCount": 2},
            },
            {
                "id": 3,
                "title": "Discovery",
                "foreignAlbumId": "mbid-3",
                "releaseDate": "2001-03-12",
                "added": "2024-06-01T00:00:00Z",
                "genres": ["Electronic", "House"],
                "artist": {"artistName": "Daft Punk", "foreignArtistId": "art-2", "genres": ["Electronic"]},
                "statistics": {"trackFileCount": 2},
            },
            {
                "id": 4,
                "title": "Random Access Memories",
                "foreignAlbumId": "mbid-4",
                "releaseDate": "2013-05-17",
                "added": "2026-01-15T00:00:00Z",
                "genres": ["Electronic", "Disco"],
                "artist": {"artistName": "Daft Punk", "foreignArtistId": "art-2", "genres": ["Electronic"]},
                "statistics": {"trackFileCount": 2},
            },
            {
                "id": 5,
                "title": "Currents",
                "foreignAlbumId": "mbid-5",
                "releaseDate": "2015-07-17",
                "added": "2025-11-01T00:00:00Z",
                "genres": ["Psychedelic Pop", "Electronic", "Alternative Rock"],
                "artist": {"artistName": "Tame Impala", "foreignArtistId": "art-3", "genres": ["Electronic"]},
                "statistics": {"trackFileCount": 2},
            },
        ]

    async def _fetch_all_albums(self):
        return self._albums

    def _playable_raw_albums(self, albums):
        return albums

    def _library_album_to_summary(self, raw, album_id, track_count):
        return LocalAlbumSummary(
            lidarr_album_id=album_id,
            name=raw["title"],
            artist_name=raw["artist"]["artistName"],
            artist_mbid=raw["artist"]["foreignArtistId"],
            musicbrainz_id=raw["foreignAlbumId"],
            cover_url=None,
            track_count=track_count,
        )

    async def get_album_tracks_by_id(self, album_id: int):
        return [
            LocalTrackInfo(
                track_file_id=album_id * 100 + 1,
                title=f"Track {album_id}.1",
                track_number=1,
                disc_number=1,
                format="flac",
                duration_seconds=215.0,
            ),
            LocalTrackInfo(
                track_file_id=album_id * 100 + 2,
                title=f"Track {album_id}.2",
                track_number=2,
                disc_number=1,
                format="flac",
                duration_seconds=240.0,
            ),
        ]


@pytest.fixture
def plexamp_service(tmp_path: Path) -> PlexampService:
    store = PlexampStore(db_path=tmp_path / "plexamp.db", write_lock=threading.Lock())
    return PlexampService(store=store, local_files=_FakeLocalFiles())  # type: ignore[arg-type]


@pytest.mark.asyncio
async def test_ratings_half_star_and_clear(plexamp_service: PlexampService):
    res = await plexamp_service.set_rating(
        {"source_type": "local", "track_source_id": "101", "rating": 4.5, "track_name": "Airbag", "artist_name": "Radiohead"}
    )
    assert res["rating"] == 4.5
    rows = await plexamp_service.get_ratings(min_rating=4.0)
    assert len(rows) == 1
    assert rows[0]["track_name"] == "Airbag"

    # Clear with 0
    await plexamp_service.set_rating({"source_type": "local", "track_source_id": "101", "rating": 0})
    assert await plexamp_service.get_ratings() == []


@pytest.mark.asyncio
async def test_play_history_and_aural_fixations(plexamp_service: PlexampService):
    await plexamp_service.record_play(
        {"source_type": "local", "track_source_id": "101", "track_name": "Airbag", "artist_name": "Radiohead", "album_name": "OK Computer", "duration_seconds": 284}
    )
    await plexamp_service.record_play(
        {"source_type": "local", "track_source_id": "301", "track_name": "One More Time", "artist_name": "Daft Punk", "album_name": "Discovery", "duration_seconds": 320}
    )
    history = await plexamp_service.get_history(limit=10)
    assert len(history) == 2
    assert history[0]["track_name"] == "One More Time"

    fixations = await plexamp_service.get_aural_fixations(days=30, limit=5)
    assert fixations["total_plays"] == 2
    assert fixations["unique_artists"] == 2
    assert fixations["total_minutes"] > 9


@pytest.mark.asyncio
async def test_stations_and_time_travel_order(plexamp_service: PlexampService):
    stations = await plexamp_service.get_stations()
    core_ids = {s["id"] for s in stations["core"]}
    assert {"library_radio", "time_travel", "deep_cuts", "random_album", "top_rated", "fresh_imports"} <= core_ids
    assert len(stations["decades"]) >= 3

    tt = await plexamp_service.play_station("time_travel", limit=20)
    years = [t["year"] for t in tt["tracks"] if t.get("year")]
    assert years == sorted(years)
    assert tt["tracks"][0]["duration"] in (215.0, 240.0)
    assert tt["tracks"][0]["availableSources"] == ["local"]
    assert tt["tracks"][0]["streamUrl"].startswith("/api/v1/stream/local/")

    dec = await plexamp_service.play_station("decade:2010", limit=10)
    assert len(dec["tracks"]) >= 2

    genre = await plexamp_service.play_station("genre:Electronic", limit=10)
    assert len(genre["tracks"]) >= 2

    ra = await plexamp_service.play_station("random_album", limit=20)
    assert len(ra["tracks"]) >= 2


@pytest.mark.asyncio
async def test_sonic_adventure_bridges_artists(plexamp_service: PlexampService):
    adv = await plexamp_service.build_sonic_adventure(["Radiohead", "Daft Punk"], track_count=12)
    assert adv["seeds"] == ["Radiohead", "Daft Punk"]
    assert adv["waypoints"][0] == "Radiohead"
    assert adv["waypoints"][-1] == "Daft Punk"
    assert "Tame Impala" in adv["waypoints"]
    assert len(adv["tracks"]) >= 3


@pytest.mark.asyncio
async def test_mix_builder_guest_djs_and_smart_playlists(plexamp_service: PlexampService):
    mix = await plexamp_service.build_custom_mix({"genres": ["Electronic"], "decades": [2000, 2010], "limit": 10})
    assert len(mix["tracks"]) > 0

    for dj_mode in ("stretch", "freeze", "contagious", "twofer", "groupie", "gemini", "fresh", "time_machine"):
        dj = await plexamp_service.get_guest_dj_tracks(mode=dj_mode, current_artist="Radiohead", count=6)
        assert len(dj["tracks"]) > 0

    saved = await plexamp_service.save_smart_playlist("2000s Electronic", {"genres": ["Electronic"], "decades": [2000]})
    listed = await plexamp_service.list_smart_playlists()
    assert any(p["id"] == saved["id"] for p in listed)

    played = await plexamp_service.play_smart_playlist(saved["id"])
    assert played is not None
    assert len(played["tracks"]) > 0

    assert await plexamp_service.delete_smart_playlist(saved["id"]) is True


@pytest.mark.asyncio
async def test_plexamp_pro_sonic_sage_and_similar(plexamp_service: PlexampService):
    sage = await plexamp_service.build_sonic_sage("late night chill electronic 2010s", track_count=10)
    assert len(sage["tracks"]) > 0
    assert "Late Night" in sage["matched_vibes"] or "2010s" in sage["matched_vibes"]

    sim = await plexamp_service.get_sonically_similar(artist="Radiohead", limit=6)
    assert len(sim["similar_tracks"]) > 0
    assert len(sim["similar_albums"]) > 0


@pytest.mark.asyncio
async def test_mix_builder_min_rating_prioritizes_rated_tracks(plexamp_service: PlexampService):
    await plexamp_service.set_rating(
        {
            "source_type": "local",
            "track_source_id": "301",
            "rating": 5.0,
            "track_name": "Track 3.1",
            "artist_name": "Daft Punk",
            "album_id": "mbid-3",
        }
    )
    mix = await plexamp_service.build_custom_mix({"min_rating": 4.5, "limit": 10})
    assert len(mix["tracks"]) == 1
    assert mix["tracks"][0]["trackSourceId"] == "301"
    assert mix["tracks"][0]["rating"] == 5.0

