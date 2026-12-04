import pytest

from infrastructure.persistence.request_history import RequestHistoryStore


@pytest.mark.asyncio
async def test_request_history_combines_search_type_and_user_before_paging(tmp_path):
    history = RequestHistoryStore(tmp_path / "requests.db")
    await history.async_record_request(
        "song-1", "An Artist", "First Album", user_id="one",
        request_type="song", song_title="Blue Light", initial_status="completed",
    )
    await history.async_record_request(
        "another-users-song", "An Artist", "Album", user_id="two",
        request_type="song", song_title="Blue Light", initial_status="completed",
    )
    await history.async_record_request(
        "album-1", "An Artist", "Blue Album", user_id="one", initial_status="completed",
    )
    await history.async_record_request(
        "song-2", "An Artist", "Second Album", user_id="one",
        request_type="song", song_title="Blue Skies", initial_status="completed",
    )

    filters = {"page_size": 1, "request_type": "song", "search": "bLuE", "status_filter": "completed"}
    first, total = await history.async_get_history_for_user("one", **filters)
    second, second_total = await history.async_get_history_for_user("one", page=2, **filters)
    assert second_total == total == 2
    assert {first[0].musicbrainz_id, second[0].musicbrainz_id} == {"song-1", "song-2"}

    _, global_total = await history.async_get_history(**filters)
    assert global_total == 3
