"""Short-lived sign-in handoffs between the player and the system browser."""

from dataclasses import dataclass
from secrets import choice, token_urlsafe
from time import monotonic

from core.exceptions import AuthenticationError

PLAYER_LINK_TTL = 300
_PLAYER_LINK_LIMIT = 256
_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"


@dataclass(slots=True)
class PlayerLink:
    secret: str
    expires_at: float
    user_id: str | None = None


class PlayerLogin:
    def __init__(self) -> None:
        self._links: dict[str, PlayerLink] = {}
        self._codes: dict[str, str] = {}

    def _remove(self, code: str) -> None:
        self._codes.pop(self._links.pop(code).secret)

    def start(self) -> tuple[str, str] | None:
        now = monotonic()
        for code, link in list(self._links.items()):
            if link.expires_at <= now:
                self._remove(code)
        if len(self._links) >= _PLAYER_LINK_LIMIT:
            return None
        while True:
            code = "".join(choice(_CODE_ALPHABET) for _ in range(10))
            if code not in self._links:
                break
        secret = token_urlsafe(32)
        self._links[code] = PlayerLink(secret=secret, expires_at=now + PLAYER_LINK_TTL)
        self._codes[secret] = code
        return code, secret

    def approve(self, code: str, user_id: str) -> None:
        link = self._links.get(code)
        if link is None or link.expires_at <= monotonic() or link.user_id is not None:
            raise AuthenticationError("This player sign-in code is no longer available")
        link.user_id = user_id

    def redeem(self, secret: str) -> str | None:
        code = self._codes.get(secret)
        if code is None:
            raise AuthenticationError("This player sign-in has expired")
        link = self._links[code]
        if link.expires_at <= monotonic():
            self._remove(code)
            raise AuthenticationError("This player sign-in has expired")
        if link.user_id is not None:
            self._remove(code)
        return link.user_id
