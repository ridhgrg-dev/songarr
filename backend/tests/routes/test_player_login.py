from unittest.mock import AsyncMock

from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.v1.routes import auth as auth_routes
from core.dependencies import auth_providers
from core.dependencies.auth_providers import get_auth_service
from infrastructure.persistence.auth_store import UserRecord
from middleware import AuthMiddleware


def test_player_link_requires_an_account_and_redeems_once(monkeypatch):
    user = UserRecord(
        id="user-1", display_name="Listener", role="user", created_at="2026-12-04",
        email="user@example.com",
    )
    auth_service = AsyncMock()
    auth_service.verify_token.side_effect = (
        lambda token: (user, None) if token == "browser-session" else None
    )
    auth_service.create_player_session.return_value = (user, "player-session")

    app = FastAPI()
    app.add_middleware(AuthMiddleware)
    app.include_router(auth_routes.router, prefix="/api/v1")
    app.dependency_overrides[get_auth_service] = lambda: auth_service
    monkeypatch.setattr(auth_providers, "get_auth_service", lambda: auth_service)

    with TestClient(app, base_url="https://songarr.example.com") as client:
        start = client.post("/api/v1/auth/player/start", json={})
        assert start.status_code == 200
        assert start.headers["cache-control"] == "no-store"
        code = start.json()["code"]
        secret = start.json()["secret"]

        assert client.post("/api/v1/auth/player/redeem", json={"code": code}).status_code == 410
        assert client.post("/api/v1/auth/player/approve", json={"code": code}).status_code == 401
        assert client.post("/api/v1/auth/player/redeem", json={"code": secret}).json()["user"] is None

        headers = {"Authorization": "Bearer browser-session"}
        assert client.post("/api/v1/auth/player/approve", json={"code": code}, headers=headers).status_code == 204
        assert client.post("/api/v1/auth/player/approve", json={"code": code}, headers=headers).status_code == 410

        approved = client.post("/api/v1/auth/player/redeem", json={"code": secret})
        assert approved.json()["user"]["id"] == user.id
        assert "HttpOnly" in approved.headers["set-cookie"]
        assert "Secure" in approved.headers["set-cookie"]
        assert "token" not in approved.json()
        assert client.post("/api/v1/auth/player/redeem", json={"code": secret}).status_code == 410
        auth_service.create_player_session.assert_awaited_once()
