from collections import OrderedDict
import logging
import time
from typing import Annotated

from fastapi import Depends, HTTPException, Request, status
from fastapi.middleware.gzip import GZipMiddleware
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.types import ASGIApp, Receive, Scope, Send

from infrastructure.degradation import (
    init_degradation_context,
    try_get_degradation_context,
    clear_degradation_context,
)
from infrastructure.persistence.auth_store import TokenRecord, UserRecord
from infrastructure.resilience.rate_limiter import TokenBucketRateLimiter
from infrastructure.msgspec_fastapi import MsgSpecJSONResponse

logger = logging.getLogger(__name__)

SLOW_REQUEST_THRESHOLD = 1.0

# Exact paths that require no authentication.
# Keep this list narrow, the old "/api/v1/auth/" prefix exempted admin routes too.
_PUBLIC_PATHS: frozenset[str] = frozenset({
    "/health",
    # Auth bootstrap
    "/api/v1/auth/setup/status",
    "/api/v1/auth/setup",
    "/api/v1/auth/providers",
    "/api/v1/auth/login",
    "/api/v1/auth/player/start",
    "/api/v1/auth/player/redeem",
    # Logout is public so an expired session can still clear the cookie
    "/api/v1/auth/logout",
    # Third-party login flows
    "/api/v1/auth/plex/pin",
    "/api/v1/auth/plex/poll",
    "/api/v1/auth/jellyfin/login",
    "/api/v1/auth/oidc/authorize",
    "/api/v1/auth/oidc/callback",
    "/api/v1/auth/oidc/exchange",
    # OpenAPI spec (single file)
    "/api/v1/openapi.json",
})

# Prefix matches for paths that have sub-routes (Swagger UI assets, etc.)
_PUBLIC_PREFIXES: tuple[str, ...] = (
    "/api/v1/docs",
    "/api/v1/redoc",
)


class MediaSafeGZipMiddleware:
    """ASGI wrapper around GZipMiddleware that never compresses audio/media
    streaming endpoints. Starlette's GZipMiddleware otherwise gzips 206
    Partial Content StreamingResponse chunks and strips Content-Length,
    breaking iOS Safari / AVFoundation byte-range playback and seeking."""

    def __init__(self, app: ASGIApp, minimum_size: int = 1000, compresslevel: int = 6):
        self._app = app
        self._gzip = GZipMiddleware(
            app, minimum_size=minimum_size, compresslevel=compresslevel
        )

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and scope.get("path", "").startswith("/api/v1/stream/"):
            await self._app(scope, receive, send)
            return
        await self._gzip(scope, receive, send)


class RateLimitMiddleware(BaseHTTPMiddleware):
    """Per-client / per-user token-bucket rate limiter with per-path overrides.

    Buckets are partitioned in a bounded LRU keyed by `(principal, prefix)`:
    - Authenticated requests (populated by `AuthMiddleware` in `request.state.user`)
      use `user:<user.id>` so one client cannot exhaust another user's quota.
    - Unauthenticated/public requests use `ip:<client_ip>`.
    """

    def __init__(
        self,
        app: ASGIApp,
        default_rate: float = 30.0,
        default_capacity: int = 60,
        overrides: dict[str, tuple[float, int]] | None = None,
        max_buckets: int = 4096,
    ):
        super().__init__(app)
        self._default_config = (default_rate, default_capacity)
        # Longest-prefix first so specific auth endpoints match before broader prefixes.
        self._override_configs: list[tuple[str, float, int]] = sorted(
            ((prefix, rate, capacity) for prefix, (rate, capacity) in (overrides or {}).items()),
            key=lambda item: len(item[0]),
            reverse=True,
        )
        self._max_buckets = max(1, max_buckets)
        self._buckets: OrderedDict[tuple[str, str], TokenBucketRateLimiter] = OrderedDict()

    def _match_route_config(self, path: str) -> tuple[str, float, int]:
        for prefix, rate, capacity in self._override_configs:
            if path.startswith(prefix):
                return prefix, rate, capacity
        return "__default__", self._default_config[0], self._default_config[1]

    @staticmethod
    def _client_key(request: Request) -> str:
        user = getattr(request.state, "user", None)
        if user is not None and getattr(user, "id", None):
            return f"user:{user.id}"
        forwarded = request.headers.get("x-forwarded-for", "")
        if forwarded:
            first_ip = forwarded.split(",", 1)[0].strip()
            if first_ip:
                return f"ip:{first_ip}"
        client = request.client
        if client and client.host:
            return f"ip:{client.host}"
        return "ip:unknown"

    def _get_limiter(self, request: Request, path: str) -> TokenBucketRateLimiter:
        prefix, rate, capacity = self._match_route_config(path)
        key = (self._client_key(request), prefix)
        limiter = self._buckets.get(key)
        if limiter is not None:
            self._buckets.move_to_end(key)
            return limiter
        limiter = TokenBucketRateLimiter(rate=rate, capacity=capacity)
        self._buckets[key] = limiter
        while len(self._buckets) > self._max_buckets:
            self._buckets.popitem(last=False)
        return limiter

    async def dispatch(self, request: Request, call_next):
        path = request.url.path
        if not path.startswith("/api/") or path.startswith("/api/v1/stream/"):
            return await call_next(request)

        limiter = self._get_limiter(request, path)
        acquired = await limiter.try_acquire()

        if acquired:
            response = await call_next(request)
            response.headers["X-RateLimit-Limit"] = str(limiter.capacity)
            response.headers["X-RateLimit-Remaining"] = str(limiter.remaining)
            return response

        retry_after = limiter.retry_after()
        return MsgSpecJSONResponse(
            status_code=429,
            content={
                "error": {
                    "code": "RATE_LIMITED",
                    "message": "Too many requests",
                    "details": None,
                }
            },
            headers={
                "Retry-After": str(int(retry_after)),
                "X-RateLimit-Limit": str(limiter.capacity),
                "X-RateLimit-Remaining": "0",
            },
        )


class DegradationMiddleware(BaseHTTPMiddleware):
    """Initialise a per-request DegradationContext and surface results in a header."""

    async def dispatch(self, request: Request, call_next):
        init_degradation_context()
        try:
            response = await call_next(request)
            ctx = try_get_degradation_context()
            if ctx and ctx.has_degradation():
                sources = ",".join(
                    name for name, status in ctx.summary().items() if status != "ok"
                )
                if sources:
                    response.headers["X-Degraded-Services"] = sources
            return response
        finally:
            clear_degradation_context()


class PerformanceMiddleware(BaseHTTPMiddleware):
    
    def __init__(self, app: ASGIApp):
        super().__init__(app)
    
    async def dispatch(self, request: Request, call_next):
        start_time = time.perf_counter()
        response = await call_next(request)
        process_time = time.perf_counter() - start_time
        
        response.headers["X-Response-Time"] = f"{process_time:.3f}s"
        
        if process_time > SLOW_REQUEST_THRESHOLD:
            logger.warning(
                f"Slow request: {request.method} {request.url.path} "
                f"took {process_time:.2f}s"
            )
        
        return response


class AuthMiddleware(BaseHTTPMiddleware):
    """Global Bearer token validation for all /api/* routes.
 
    Non-/api/* paths (frontend SPA, static assets) are skipped entirely.
    Public API routes are allowlisted above. All others return 401 if the
    token is missing, invalid, or expired.
 
    On success, injects into request.state:
        - user: UserRecord
        - token: TokenRecord
    """
 
    async def dispatch(self, request: Request, call_next):
        path = request.url.path
 
        # Non-API paths: SPA routes, static files, favicons, etc.
        if not path.startswith("/api/") and path != "/health":
            return await call_next(request)
 
        # Allowlisted public API routes
        if self._is_public(path):
            return await call_next(request)
 
        # All other /api/* routes require a valid token
        raw_token = self._extract_bearer(request)
        if not raw_token:
            return self._unauthorized("Not authenticated")
 
        # Lazy import to avoid circular imports at module load time
        from core.dependencies.auth_providers import get_auth_service
        auth_service = get_auth_service()
 
        result = await auth_service.verify_token(raw_token)
        if result is None:
            return self._unauthorized("Invalid or expired token")
 
        user, token = result
        request.state.user = user
        request.state.token = token
 
        return await call_next(request)

    @staticmethod
    def _is_public(path: str) -> bool:
        if path in _PUBLIC_PATHS:
            return True
        for prefix in _PUBLIC_PREFIXES:
            if path.startswith(prefix):
                return True
        return False

    @staticmethod
    def _extract_bearer(request: Request) -> str | None:
        # Bearer token (programmatic / API clients)
        auth = request.headers.get("Authorization", "")
        if auth.lower().startswith("bearer "):
            return auth[7:].strip() or None
        # httpOnly session cookie (browser)
        return request.cookies.get("musicseerr_session") or None

    @staticmethod
    def _unauthorized(detail: str) -> MsgSpecJSONResponse:
        return MsgSpecJSONResponse(
            status_code = status.HTTP_401_UNAUTHORIZED,
            content = {"error": {"code": "UNAUTHORIZED", "message": detail, "details": None}},
            headers = {"WWW-Authenticate": "Bearer"},
        )


class HSTSMiddleware(BaseHTTPMiddleware):
    """Adds Strict-Transport-Security when hsts_max_age > 0 in security settings."""

    async def dispatch(self, request: Request, call_next):
        response = await call_next(request)
        is_https = (
            request.url.scheme == "https"
            or request.headers.get("x-forwarded-proto", "").lower() == "https"
        )
        if not is_https:
            return response
        from core.dependencies.cache_providers import get_preferences_service
        sec = get_preferences_service().get_security_settings()
        if sec.hsts_max_age > 0:
            value = f"max-age={sec.hsts_max_age}"
            if sec.hsts_include_subdomains:
                value += "; includeSubDomains"
            if sec.hsts_preload:
                value += "; preload"
            response.headers["Strict-Transport-Security"] = value
        return response


def _get_current_user(request: Request) -> UserRecord:
    """Extract the already verified user from request.state.

    The middleware has already validated the token by the time any route
    handler runs, so this is a zero-cost lookup with no DB call.
    """
    user = getattr(request.state, "user", None)
    if user is None:
        raise HTTPException(
            status_code = status.HTTP_401_UNAUTHORIZED,
            detail = "Not authenticated",
            headers = {"WWW-Authenticate": "Bearer"},
        )
    return user


def _get_current_admin(request: Request) -> UserRecord:
    """Like _get_current_user but also enforces admin role."""
    user = _get_current_user(request)
    if user.role != "admin":
        raise HTTPException(
            status_code = status.HTTP_403_FORBIDDEN,
            detail = "Admin access required",
        )
    return user


def _get_current_token(request: Request) -> TokenRecord:
    """Extract the already verified token record from request.state."""
    token = getattr(request.state, "token", None)
    if token is None:
        raise HTTPException(
            status_code = status.HTTP_401_UNAUTHORIZED,
            detail = "Not authenticated",
            headers = {"WWW-Authenticate": "Bearer"},
        )
    return token


CurrentUserDep = Annotated[UserRecord, Depends(_get_current_user)]
CurrentAdminDep = Annotated[UserRecord, Depends(_get_current_admin)]
CurrentTokenDep = Annotated[TokenRecord, Depends(_get_current_token)]
