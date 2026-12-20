"""Tests for TokenBucketRateLimiter and RateLimitMiddleware."""

import pytest
from fastapi import FastAPI
from fastapi.responses import PlainTextResponse, StreamingResponse
import httpx

from infrastructure.resilience.rate_limiter import TokenBucketRateLimiter
from middleware import MediaSafeGZipMiddleware, RateLimitMiddleware


# TokenBucketRateLimiter unit tests


@pytest.mark.asyncio
async def test_remaining_full_at_start():
    limiter = TokenBucketRateLimiter(rate=10.0, capacity=20)
    assert limiter.remaining == 20


@pytest.mark.asyncio
async def test_remaining_decreases_after_acquire():
    limiter = TokenBucketRateLimiter(rate=10.0, capacity=20)
    await limiter.try_acquire()
    assert limiter.remaining == 19


@pytest.mark.asyncio
async def test_retry_after_zero_when_tokens_available():
    limiter = TokenBucketRateLimiter(rate=10.0, capacity=20)
    assert limiter.retry_after() == 0.0


@pytest.mark.asyncio
async def test_retry_after_positive_when_exhausted():
    limiter = TokenBucketRateLimiter(rate=1.0, capacity=1)
    await limiter.try_acquire()
    assert limiter.retry_after() > 0


# Middleware helpers


def _build_app(
    default_rate: float = 100.0,
    default_capacity: int = 200,
    overrides: dict | None = None,
) -> FastAPI:
    app = FastAPI()

    @app.get("/api/v1/test")
    async def api_test():
        return PlainTextResponse("ok")

    @app.get("/health")
    async def health():
        return PlainTextResponse("healthy")

    @app.get("/api/v1/special")
    async def api_special():
        return PlainTextResponse("special")

    @app.get("/api/v1/stream/local/1")
    async def api_stream():
        async def chunks():
            yield b"\x00\x01"

        return StreamingResponse(
            chunks(),
            status_code=206,
            media_type="audio/mpeg",
            headers={"Content-Length": "2", "Content-Range": "bytes 0-1/100"},
        )

    app.add_middleware(
        RateLimitMiddleware,
        default_rate=default_rate,
        default_capacity=default_capacity,
        overrides=overrides,
    )
    return app


# RateLimitMiddleware integration tests


@pytest.mark.asyncio
async def test_middleware_allows_request():
    app = _build_app()
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.get("/api/v1/test")

    assert resp.status_code == 200
    assert "X-RateLimit-Limit" in resp.headers
    assert "X-RateLimit-Remaining" in resp.headers


@pytest.mark.asyncio
async def test_middleware_returns_429_when_exhausted():
    app = _build_app(default_rate=1.0, default_capacity=1)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        await client.get("/api/v1/test")  # consumes the single token
        resp = await client.get("/api/v1/test")

    assert resp.status_code == 429
    assert "Retry-After" in resp.headers


@pytest.mark.asyncio
async def test_middleware_skips_non_api_paths():
    app = _build_app(default_rate=1.0, default_capacity=1)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        # Exhaust the limiter via an API path
        await client.get("/api/v1/test")
        await client.get("/api/v1/test")
        # /health should still work — not rate-limited
        resp = await client.get("/health")

    assert resp.status_code == 200
    assert "X-RateLimit-Limit" not in resp.headers


@pytest.mark.asyncio
async def test_middleware_per_route_override():
    overrides = {"/api/v1/special": (100.0, 500)}
    app = _build_app(default_rate=1.0, default_capacity=1, overrides=overrides)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        # Default limiter has capacity=1, override has capacity=500
        await client.get("/api/v1/test")  # consumes default token
        resp_default = await client.get("/api/v1/test")  # should be 429

        resp_override = await client.get("/api/v1/special")  # uses override, plenty of tokens

    assert resp_default.status_code == 429
    assert resp_override.status_code == 200
    assert resp_override.headers["X-RateLimit-Limit"] == "500"


@pytest.mark.asyncio
async def test_middleware_skips_stream_paths():
    app = _build_app(default_rate=1.0, default_capacity=1)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        await client.get("/api/v1/test")  # exhausts default bucket
        resp = await client.get("/api/v1/stream/local/1")

    assert resp.status_code == 206
    assert "X-RateLimit-Limit" not in resp.headers


@pytest.mark.asyncio
async def test_media_safe_gzip_preserves_206_audio_stream_headers():
    app = FastAPI()

    @app.get("/api/v1/stream/local/1")
    async def stream_audio():
        async def chunks():
            yield b"AB"

        return StreamingResponse(
            chunks(),
            status_code=206,
            media_type="audio/mpeg",
            headers={"Content-Length": "2", "Content-Range": "bytes 0-1/1000"},
        )

    @app.get("/api/v1/large")
    async def large_text():
        return PlainTextResponse("x" * 2048)

    app.add_middleware(MediaSafeGZipMiddleware, minimum_size=1000, compresslevel=6)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        stream_resp = await client.get(
            "/api/v1/stream/local/1", headers={"Accept-Encoding": "gzip"}
        )
        large_resp = await client.get("/api/v1/large", headers={"Accept-Encoding": "gzip"})

    assert stream_resp.status_code == 206
    assert stream_resp.headers.get("content-encoding") is None
    assert stream_resp.headers.get("content-length") == "2"
    assert stream_resp.headers.get("content-range") == "bytes 0-1/1000"
    assert stream_resp.content == b"AB"

    assert large_resp.status_code == 200
    assert large_resp.headers.get("content-encoding") == "gzip"


@pytest.mark.asyncio
async def test_middleware_partitions_buckets_by_client_ip():
    app = _build_app(default_rate=1.0, default_capacity=1)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        r1 = await client.get("/api/v1/test", headers={"X-Forwarded-For": "10.0.0.1"})
        r2 = await client.get("/api/v1/test", headers={"X-Forwarded-For": "10.0.0.1"})
        # Different client IP should still have its own full bucket.
        r3 = await client.get("/api/v1/test", headers={"X-Forwarded-For": "10.0.0.2"})

    assert r1.status_code == 200
    assert r2.status_code == 429
    assert r3.status_code == 200


@pytest.mark.asyncio
async def test_middleware_partitions_buckets_by_authenticated_user():
    from types import SimpleNamespace
    from starlette.middleware.base import BaseHTTPMiddleware

    class FakeAuthMiddleware(BaseHTTPMiddleware):
        async def dispatch(self, request, call_next):
            uid = request.headers.get("x-test-user")
            if uid:
                request.state.user = SimpleNamespace(id=uid)
            return await call_next(request)

    app = FastAPI()

    @app.get("/api/v1/test")
    async def api_test():
        return PlainTextResponse("ok")

    # RateLimitMiddleware added BEFORE FakeAuthMiddleware so Auth runs first.
    app.add_middleware(RateLimitMiddleware, default_rate=1.0, default_capacity=1, max_buckets=4)
    app.add_middleware(FakeAuthMiddleware)

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        # Unauthenticated client floods from same IP
        u1 = await client.get("/api/v1/test", headers={"X-Forwarded-For": "10.0.0.9"})
        u2 = await client.get("/api/v1/test", headers={"X-Forwarded-For": "10.0.0.9"})
        # Authenticated user on same IP still gets their own bucket
        a1 = await client.get(
            "/api/v1/test",
            headers={"X-Forwarded-For": "10.0.0.9", "X-Test-User": "user-1"},
        )
        a2 = await client.get(
            "/api/v1/test",
            headers={"X-Forwarded-For": "10.0.0.9", "X-Test-User": "user-1"},
        )
        # Second authenticated user gets their own independent bucket
        b1 = await client.get(
            "/api/v1/test",
            headers={"X-Forwarded-For": "10.0.0.9", "X-Test-User": "user-2"},
        )

    assert u1.status_code == 200
    assert u2.status_code == 429
    assert a1.status_code == 200
    assert a2.status_code == 429
    assert b1.status_code == 200


@pytest.mark.asyncio
async def test_middleware_evicts_lru_buckets_at_capacity():
    app = _build_app(default_rate=1.0, default_capacity=1)
    # Verify bounded LRU by instantiating directly with small max_buckets
    bounded_app = FastAPI()

    @bounded_app.get("/api/v1/test")
    async def api_test():
        return PlainTextResponse("ok")

    bounded_app.add_middleware(
        RateLimitMiddleware, default_rate=1.0, default_capacity=1, max_buckets=2
    )
    transport = httpx.ASGITransport(app=bounded_app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        assert (await client.get("/api/v1/test", headers={"X-Forwarded-For": "1.1.1.1"})).status_code == 200
        assert (await client.get("/api/v1/test", headers={"X-Forwarded-For": "2.2.2.2"})).status_code == 200
        assert (await client.get("/api/v1/test", headers={"X-Forwarded-For": "3.3.3.3"})).status_code == 200
        # 1.1.1.1 was evicted when 3.3.3.3 was inserted, so it receives a fresh bucket.
        assert (await client.get("/api/v1/test", headers={"X-Forwarded-For": "1.1.1.1"})).status_code == 200
    assert app is not None
