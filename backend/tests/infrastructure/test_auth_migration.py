"""Tests for persistent auth DB placement in /app/config and legacy migration (BE-10)."""

from pathlib import Path
import pytest

from core.config import Settings
from infrastructure.persistence.auth_store import AuthStore


def test_settings_places_auth_db_next_to_config_file(tmp_path: Path) -> None:
    config_file = tmp_path / "config" / "config.json"
    settings = Settings(
        lidarr_url="http://lidarr:8686",
        jellyfin_url="http://jellyfin:8096",
        lidarr_api_key="test-key",
        config_file_path=config_file,
    )
    assert settings.auth_db_path == tmp_path / "config" / "songarr.db"
    assert settings.auth_db_path != settings.library_db_path


@pytest.mark.asyncio
async def test_auth_store_migrates_legacy_library_db_once(tmp_path: Path) -> None:
    legacy_db = tmp_path / "cache" / "library.db"
    new_db = tmp_path / "config" / "songarr.db"

    legacy_store = AuthStore(db_path=legacy_db)
    user = await legacy_store.create_user(
        id="user-1",
        display_name="Admin",
        email="admin@example.com",
        role="admin",
    )
    await legacy_store.create_auth_provider(
        id="prov-1",
        user_id=user.id,
        provider="local",
        provider_uid="admin@example.com",
        provider_data='{"password_hash": "hash123"}',
    )
    raw_token, token_hash = legacy_store.issue_token()
    await legacy_store.store_token(
        id="tok-1",
        user_id=user.id,
        token_hash=token_hash,
        user_agent="pytest",
    )

    migrated_store = AuthStore(db_path=new_db, migrate_from=legacy_db)
    assert await migrated_store.count_users() == 1
    found_user = await migrated_store.get_user_by_id(user.id)
    assert found_user is not None
    assert found_user.email == "admin@example.com"
    assert found_user.role == "admin"

    provider = await migrated_store.get_auth_provider("local", "admin@example.com")
    assert provider is not None
    assert provider.user_id == user.id

    token_rec = await migrated_store.verify_token(raw_token)
    assert token_rec is not None
    assert token_rec.user_id == user.id

    # Clearing /app/cache/library.db afterwards must not erase users.
    legacy_db.unlink()
    reopened = AuthStore(db_path=new_db, migrate_from=legacy_db)
    assert await reopened.count_users() == 1
