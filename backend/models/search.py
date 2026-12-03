from infrastructure.msgspec_fastapi import AppStruct


class SearchResult(AppStruct):
    type: str
    title: str
    musicbrainz_id: str
    artist: str | None = None
    year: int | None = None
    in_library: bool = False
    requested: bool = False
    monitored: bool = False
    cover_url: str | None = None
    album_thumb_url: str | None = None
    thumb_url: str | None = None
    fanart_url: str | None = None
    banner_url: str | None = None
    disambiguation: str | None = None
    type_info: str | None = None
    score: int = 0


class SongSearchResult(AppStruct):
    type: str = "song"
    title: str = ""
    recording_mbid: str = ""
    artist: str | None = None
    artist_mbid: str | None = None
    duration_ms: int | None = None
    year: int | None = None
    disambiguation: str | None = None
    score: int = 0
    request_mbid: str | None = None
    request_release_title: str | None = None
    request_release_type: str | None = None
    is_single_release: bool = False
    album_mbid: str | None = None
    album_title: str | None = None
    cover_url: str | None = None
    in_library: bool = False
    requested: bool = False
    monitored: bool = False
