import pytest

from infrastructure.cache.memory_cache import InMemoryCache
from services.local_files_service import LocalFilesService


class _FakePrefs:
    class _Conn:
        music_path = "/tmp/music"
        lidarr_root_path = "/music"

    def get_local_files_connection(self):
        return self._Conn()


class _FakeLidarr:
    def __init__(self, albums: list[dict], tracks_by_album: dict[int, list[dict]]):
        self._albums = albums
        self._tracks_by_album = tracks_by_album

    async def get_all_albums(self):
        return self._albums

    async def get_recently_imported(self, limit: int = 20):
        return []

    async def get_track_files_by_album(self, album_id: int):
        return self._tracks_by_album.get(album_id, [])

    async def get_album_tracks(self, album_id: int):
        return [
            {
                "track_file_id": tf["id"],
                "has_file": True,
                "title": tf["title"],
                "track_number": tf["trackNumber"],
                "disc_number": 1,
                "duration_seconds": 210.0,
            }
            for tf in self._tracks_by_album.get(album_id, [])
        ]


def _make_album(
    album_id: int,
    title: str,
    artist: str,
    genres: list[str],
    year: int = 2018,
    added: str = "2025-01-01T00:00:00Z",
    track_count: int = 3,
):
    return {
        "id": album_id,
        "foreignAlbumId": f"mbid-{album_id}",
        "title": title,
        "releaseDate": f"{year}-06-01T00:00:00Z",
        "added": added,
        "genres": genres,
        "artist": {
            "artistName": artist,
            "foreignArtistId": f"artist-{artist.lower().replace(' ', '-')}",
            "genres": [],
        },
        "images": [{"coverType": "cover", "remoteUrl": f"https://img.example/{album_id}.jpg"}],
        "statistics": {"trackFileCount": track_count, "sizeOnDisk": 30_000_000},
    }


def _make_track_files(album_id: int, count: int = 3) -> list[dict]:
    base = album_id * 100
    return [
        {
            "id": base + i,
            "title": f"Album {album_id} Track {i}",
            "trackNumber": i,
            "path": f"/music/artist/album{album_id}/0{i} - Track {i}.flac",
            "size": 10_000_000,
            "mediaInfo": {"audioBitRate": 1000},
        }
        for i in range(1, count + 1)
    ]


def _build_service() -> LocalFilesService:
    albums = [
        _make_album(1, "Neon Lights", "Artist A", ["Rock", "Indie"], year=2015, added="2024-01-01"),
        _make_album(2, "Electric Dreams", "Artist B", ["Electronic", "Synth"], year=2022, added="2025-06-01"),
        _make_album(3, "Midnight Jazz", "Artist C", ["Jazz"], year=1996, added="2023-05-01"),
        _make_album(4, "Guitar Echoes", "Artist A", ["Rock"], year=2019, added="2025-09-01"),
        _make_album(5, "Pulse Wave", "Artist D", ["Electronic"], year=2021, added="2025-10-01"),
    ]
    tracks = {a["id"]: _make_track_files(a["id"], 3) for a in albums}
    return LocalFilesService(_FakeLidarr(albums, tracks), _FakePrefs(), InMemoryCache())


@pytest.mark.asyncio
async def test_get_genres_returns_sorted_counts():
    svc = _build_service()
    genres = await svc.get_genres()
    names = [g.name for g in genres]
    assert "Rock" in names
    assert "Electronic" in names
    assert "Jazz" in names
    rock = next(g for g in genres if g.name == "Rock")
    assert rock.album_count == 2
    assert rock.track_count == 6


@pytest.mark.asyncio
async def test_get_albums_filters_by_genre():
    svc = _build_service()
    res = await svc.get_albums(genre="electronic")
    assert res.total == 2
    assert {a.name for a in res.items} == {"Electric Dreams", "Pulse Wave"}
    assert all("Electronic" in a.genres for a in res.items)


@pytest.mark.asyncio
async def test_get_suggestions_includes_mixes_genres_decades_and_artists():
    svc = _build_service()
    suggestions = await svc.get_suggestions()
    kinds = {c.kind for c in suggestions.cards}
    assert "shuffle" in kinds
    assert "recent" in kinds
    assert "deep_cuts" in kinds
    assert "genre" in kinds
    assert "decade" in kinds
    assert "artist" in kinds
    assert len(suggestions.genres) >= 3
    assert 2020 in suggestions.decades


@pytest.mark.asyncio
async def test_get_mix_supports_genre_decade_and_deep_cuts():
    svc = _build_service()
    genre_mix = await svc.get_mix("genre", genre="Jazz")
    assert len(genre_mix) == 1
    assert genre_mix[0].album.name == "Midnight Jazz"

    decade_mix = await svc.get_mix("decade", decade=1990)
    assert len(decade_mix) == 1
    assert decade_mix[0].album.year == 1996

    deep_mix = await svc.get_mix("deep_cuts")
    assert len(deep_mix) >= 1


@pytest.mark.asyncio
async def test_get_radio_batch_genre_and_exclusions_and_diversity():
    svc = _build_service()
    # Genre radio
    rock_radio = await svc.get_radio_batch(genre="Rock", count=4)
    assert rock_radio.label == "Rock Radio"
    assert rock_radio.total_tracks > 0
    assert all("Rock" in item.album.genres for item in rock_radio.items)

    # Exclusion filtering
    all_rock_ids = {101, 102, 103, 401, 402}
    filtered = await svc.get_radio_batch(genre="Rock", exclude_track_ids=all_rock_ids, count=4)
    returned_ids = {t.track_file_id for item in filtered.items for t in item.tracks}
    assert 403 in returned_ids

    # All-genre diverse radio
    diverse = await svc.get_radio_batch(count=6)
    assert diverse.label == "All-Genre Radio"
    assert diverse.total_tracks == 6
    artists = [item.album.artist_name for item in diverse.items]
    assert len(set(artists)) >= 2


@pytest.mark.asyncio
async def test_get_artists_sorting_and_genre_filter():
    svc = _build_service()
    all_artists = await svc.get_artists(sort_by="track_count", sort_order="desc")
    assert all_artists.total == 4
    assert all_artists.items[0].name == "Artist A"
    assert all_artists.items[0].album_count == 2
    assert all_artists.items[0].track_count == 6
    assert len(all_artists.items[0].album_ids) == 2

    elec = await svc.get_artists(genre="Electronic")
    assert elec.total == 2
    assert {a.name for a in elec.items} == {"Artist B", "Artist D"}


@pytest.mark.asyncio
async def test_get_songs_resolves_and_filters(tmp_path):
    # Create a tiny local music tree matching _build_service albums
    artist_dir = tmp_path / "Artist A" / "Neon Lights"
    artist_dir.mkdir(parents=True)
    (artist_dir / "01 - Opening Spark.flac").write_bytes(b"fake")
    (artist_dir / "02 - City Glow.mp3").write_bytes(b"fake")
    jazz_dir = tmp_path / "Artist C" / "Midnight Jazz"
    jazz_dir.mkdir(parents=True)
    (jazz_dir / "01 - Blue Note.flac").write_bytes(b"fake")

    svc = _build_service()
    svc._preferences._Conn.music_path = str(tmp_path)
    try:
        all_songs = await svc.get_songs(sort_by="title", sort_order="asc")
        assert all_songs.total == 3
        assert [s.title for s in all_songs.items] == ["Blue Note", "City Glow", "Opening Spark"]
        assert all_songs.items[0].lidarr_album_id == 3

        rock_songs = await svc.get_songs(genre="Rock")
        assert rock_songs.total == 2
        assert {s.title for s in rock_songs.items} == {"Opening Spark", "City Glow"}
    finally:
        svc._preferences._Conn.music_path = "/tmp/music"
