"""SQLite persistence for Plexamp-parity features: ratings, play history, Aural Fixations, and Smart Playlists."""

from __future__ import annotations

import sqlite3
import time
import uuid
from typing import Any

from ._database import PersistenceBase, _decode_json, _encode_json


def make_track_key(source_type: str, track_source_id: str) -> str:
    return f"{source_type.strip().lower()}:{track_source_id.strip()}"


class PlexampStore(PersistenceBase):
    """Persists 5-star/half-star ratings, cross-device listening history, and smart playlists."""

    def _ensure_tables(self) -> None:
        conn = self._connect()
        try:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS plexamp_ratings (
                    track_key TEXT PRIMARY KEY,
                    source_type TEXT NOT NULL,
                    track_source_id TEXT NOT NULL,
                    rating REAL NOT NULL,
                    track_name TEXT NOT NULL DEFAULT '',
                    artist_name TEXT NOT NULL DEFAULT '',
                    album_name TEXT NOT NULL DEFAULT '',
                    album_id TEXT NOT NULL DEFAULT '',
                    cover_url TEXT,
                    stream_url TEXT,
                    format TEXT,
                    duration_seconds REAL,
                    updated_at REAL NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS plexamp_plays (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    track_key TEXT NOT NULL,
                    source_type TEXT NOT NULL,
                    track_source_id TEXT NOT NULL,
                    track_name TEXT NOT NULL DEFAULT '',
                    artist_name TEXT NOT NULL DEFAULT '',
                    album_name TEXT NOT NULL DEFAULT '',
                    album_id TEXT NOT NULL DEFAULT '',
                    cover_url TEXT,
                    stream_url TEXT,
                    format TEXT,
                    duration_seconds REAL,
                    played_at REAL NOT NULL
                )
                """
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_plexamp_plays_played_at ON plexamp_plays(played_at DESC)"
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_plexamp_plays_track_key ON plexamp_plays(track_key)"
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS plexamp_smart_playlists (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    rules_json TEXT NOT NULL,
                    created_at REAL NOT NULL,
                    updated_at REAL NOT NULL
                )
                """
            )
            conn.commit()
        finally:
            conn.close()

    # ── Ratings (0.5 to 5.0 half-star, 0 clears rating) ─────────────────

    async def set_rating(
        self,
        *,
        source_type: str,
        track_source_id: str,
        rating: float,
        track_name: str = "",
        artist_name: str = "",
        album_name: str = "",
        album_id: str = "",
        cover_url: str | None = None,
        stream_url: str | None = None,
        fmt: str | None = None,
        duration_seconds: float | None = None,
    ) -> dict[str, Any]:
        key = make_track_key(source_type, track_source_id)
        clamped = round(max(0.0, min(5.0, float(rating))) * 2) / 2
        now = time.time()

        def _op(conn: sqlite3.Connection) -> dict[str, Any]:
            if clamped <= 0.0:
                conn.execute("DELETE FROM plexamp_ratings WHERE track_key = ?", (key,))
                return {"track_key": key, "rating": 0.0, "updated_at": now}
            conn.execute(
                """
                INSERT INTO plexamp_ratings (
                    track_key, source_type, track_source_id, rating,
                    track_name, artist_name, album_name, album_id,
                    cover_url, stream_url, format, duration_seconds, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(track_key) DO UPDATE SET
                    rating = excluded.rating,
                    track_name = CASE WHEN excluded.track_name != '' THEN excluded.track_name ELSE plexamp_ratings.track_name END,
                    artist_name = CASE WHEN excluded.artist_name != '' THEN excluded.artist_name ELSE plexamp_ratings.artist_name END,
                    album_name = CASE WHEN excluded.album_name != '' THEN excluded.album_name ELSE plexamp_ratings.album_name END,
                    album_id = CASE WHEN excluded.album_id != '' THEN excluded.album_id ELSE plexamp_ratings.album_id END,
                    cover_url = COALESCE(excluded.cover_url, plexamp_ratings.cover_url),
                    stream_url = COALESCE(excluded.stream_url, plexamp_ratings.stream_url),
                    format = COALESCE(excluded.format, plexamp_ratings.format),
                    duration_seconds = COALESCE(excluded.duration_seconds, plexamp_ratings.duration_seconds),
                    updated_at = excluded.updated_at
                """,
                (
                    key,
                    source_type,
                    track_source_id,
                    clamped,
                    track_name,
                    artist_name,
                    album_name,
                    album_id,
                    cover_url,
                    stream_url,
                    fmt,
                    duration_seconds,
                    now,
                ),
            )
            return {"track_key": key, "rating": clamped, "updated_at": now}

        return await self._write(_op)

    async def get_all_ratings(self, min_rating: float = 0.0) -> list[dict[str, Any]]:
        def _op(conn: sqlite3.Connection) -> list[dict[str, Any]]:
            rows = conn.execute(
                """
                SELECT track_key, source_type, track_source_id, rating,
                       track_name, artist_name, album_name, album_id,
                       cover_url, stream_url, format, duration_seconds, updated_at
                FROM plexamp_ratings
                WHERE rating >= ?
                ORDER BY rating DESC, updated_at DESC
                """,
                (min_rating,),
            ).fetchall()
            return [dict(row) for row in rows]

        return await self._read(_op)

    # ── Play History & Aural Fixations ──────────────────────────────────

    async def record_play(
        self,
        *,
        source_type: str,
        track_source_id: str,
        track_name: str,
        artist_name: str,
        album_name: str = "",
        album_id: str = "",
        cover_url: str | None = None,
        stream_url: str | None = None,
        fmt: str | None = None,
        duration_seconds: float | None = None,
    ) -> dict[str, Any]:
        key = make_track_key(source_type, track_source_id)
        now = time.time()

        def _op(conn: sqlite3.Connection) -> dict[str, Any]:
            # Avoid duplicate consecutive spam within 20s for the same track
            recent = conn.execute(
                "SELECT id, track_key, played_at FROM plexamp_plays ORDER BY played_at DESC LIMIT 1"
            ).fetchone()
            if recent and recent["track_key"] == key and (now - float(recent["played_at"])) < 20.0:
                return {"id": recent["id"], "track_key": key, "played_at": recent["played_at"], "deduped": True}
            cur = conn.execute(
                """
                INSERT INTO plexamp_plays (
                    track_key, source_type, track_source_id,
                    track_name, artist_name, album_name, album_id,
                    cover_url, stream_url, format, duration_seconds, played_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    key,
                    source_type,
                    track_source_id,
                    track_name,
                    artist_name,
                    album_name,
                    album_id,
                    cover_url,
                    stream_url,
                    fmt,
                    duration_seconds,
                    now,
                ),
            )
            # Keep last 5000 plays to bound DB growth
            conn.execute(
                """
                DELETE FROM plexamp_plays
                WHERE id NOT IN (SELECT id FROM plexamp_plays ORDER BY played_at DESC LIMIT 5000)
                """
            )
            return {"id": cur.lastrowid, "track_key": key, "played_at": now, "deduped": False}

        return await self._write(_op)

    async def get_history(self, limit: int = 50) -> list[dict[str, Any]]:
        clamped = max(1, min(200, limit))

        def _op(conn: sqlite3.Connection) -> list[dict[str, Any]]:
            rows = conn.execute(
                """
                SELECT p.id, p.track_key, p.source_type, p.track_source_id,
                       p.track_name, p.artist_name, p.album_name, p.album_id,
                       p.cover_url, p.stream_url, p.format, p.duration_seconds, p.played_at,
                       COALESCE(r.rating, 0.0) AS rating
                FROM plexamp_plays p
                LEFT JOIN plexamp_ratings r ON r.track_key = p.track_key
                ORDER BY p.played_at DESC
                LIMIT ?
                """,
                (clamped,),
            ).fetchall()
            return [dict(row) for row in rows]

        return await self._read(_op)

    async def get_played_counts(self) -> dict[str, int]:
        def _op(conn: sqlite3.Connection) -> dict[str, int]:
            rows = conn.execute(
                "SELECT track_key, COUNT(*) AS cnt FROM plexamp_plays GROUP BY track_key"
            ).fetchall()
            return {row["track_key"]: int(row["cnt"]) for row in rows}

        return await self._read(_op)

    async def get_aural_fixations(self, days: int | None = 30, limit: int = 12) -> dict[str, Any]:
        cutoff = (time.time() - days * 86400.0) if days and days > 0 else 0.0
        clamped = max(1, min(50, limit))

        def _op(conn: sqlite3.Connection) -> dict[str, Any]:
            totals = conn.execute(
                """
                SELECT COUNT(*) AS total_plays,
                       COUNT(DISTINCT track_key) AS unique_tracks,
                       COUNT(DISTINCT LOWER(artist_name)) AS unique_artists,
                       COALESCE(SUM(COALESCE(duration_seconds, 210)), 0) AS total_seconds
                FROM plexamp_plays
                WHERE played_at >= ?
                """,
                (cutoff,),
            ).fetchone()

            top_tracks = conn.execute(
                """
                SELECT p.track_key, p.source_type, p.track_source_id,
                       p.track_name, p.artist_name, p.album_name, p.album_id,
                       MAX(p.cover_url) AS cover_url, MAX(p.stream_url) AS stream_url,
                       MAX(p.format) AS format, MAX(p.duration_seconds) AS duration_seconds,
                       COUNT(*) AS play_count, MAX(p.played_at) AS last_played,
                       COALESCE(r.rating, 0.0) AS rating
                FROM plexamp_plays p
                LEFT JOIN plexamp_ratings r ON r.track_key = p.track_key
                WHERE p.played_at >= ?
                GROUP BY p.track_key
                ORDER BY play_count DESC, last_played DESC
                LIMIT ?
                """,
                (cutoff, clamped),
            ).fetchall()

            top_artists = conn.execute(
                """
                SELECT artist_name,
                       COUNT(*) AS play_count,
                       COUNT(DISTINCT track_key) AS unique_tracks,
                       MAX(cover_url) AS cover_url,
                       MAX(played_at) AS last_played
                FROM plexamp_plays
                WHERE played_at >= ? AND artist_name != ''
                GROUP BY LOWER(artist_name)
                ORDER BY play_count DESC, last_played DESC
                LIMIT ?
                """,
                (cutoff, clamped),
            ).fetchall()

            top_albums = conn.execute(
                """
                SELECT album_name, artist_name, album_id,
                       MAX(cover_url) AS cover_url,
                       COUNT(*) AS play_count,
                       MAX(played_at) AS last_played
                FROM plexamp_plays
                WHERE played_at >= ? AND album_name != ''
                GROUP BY LOWER(album_name), LOWER(artist_name)
                ORDER BY play_count DESC, last_played DESC
                LIMIT ?
                """,
                (cutoff, clamped),
            ).fetchall()

            # Forgotten favorites: rated >= 3.5 or played before, not played in last 14 days
            stale_cutoff = time.time() - 14 * 86400.0
            rediscover = conn.execute(
                """
                SELECT p.track_key, p.source_type, p.track_source_id,
                       p.track_name, p.artist_name, p.album_name, p.album_id,
                       MAX(p.cover_url) AS cover_url, MAX(p.stream_url) AS stream_url,
                       MAX(p.format) AS format, MAX(p.duration_seconds) AS duration_seconds,
                       COUNT(*) AS play_count, MAX(p.played_at) AS last_played,
                       COALESCE(r.rating, 0.0) AS rating
                FROM plexamp_plays p
                LEFT JOIN plexamp_ratings r ON r.track_key = p.track_key
                GROUP BY p.track_key
                HAVING MAX(p.played_at) < ?
                ORDER BY COALESCE(r.rating, 0.0) DESC, play_count DESC
                LIMIT ?
                """,
                (stale_cutoff, clamped),
            ).fetchall()

            return {
                "days": days,
                "total_plays": int(totals["total_plays"] or 0),
                "unique_tracks": int(totals["unique_tracks"] or 0),
                "unique_artists": int(totals["unique_artists"] or 0),
                "total_minutes": round(float(totals["total_seconds"] or 0) / 60.0, 1),
                "top_tracks": [dict(r) for r in top_tracks],
                "top_artists": [dict(r) for r in top_artists],
                "top_albums": [dict(r) for r in top_albums],
                "rediscover": [dict(r) for r in rediscover],
            }

        return await self._read(_op)

    # ── Smart Playlists ─────────────────────────────────────────────────

    async def list_smart_playlists(self) -> list[dict[str, Any]]:
        def _op(conn: sqlite3.Connection) -> list[dict[str, Any]]:
            rows = conn.execute(
                "SELECT id, name, rules_json, created_at, updated_at FROM plexamp_smart_playlists ORDER BY updated_at DESC"
            ).fetchall()
            out: list[dict[str, Any]] = []
            for row in rows:
                try:
                    rules = _decode_json(row["rules_json"])
                except Exception:  # noqa: BLE001
                    rules = {}
                out.append(
                    {
                        "id": row["id"],
                        "name": row["name"],
                        "rules": rules,
                        "created_at": row["created_at"],
                        "updated_at": row["updated_at"],
                    }
                )
            return out

        return await self._read(_op)

    async def get_smart_playlist(self, playlist_id: str) -> dict[str, Any] | None:
        def _op(conn: sqlite3.Connection) -> dict[str, Any] | None:
            row = conn.execute(
                "SELECT id, name, rules_json, created_at, updated_at FROM plexamp_smart_playlists WHERE id = ?",
                (playlist_id,),
            ).fetchone()
            if not row:
                return None
            return {
                "id": row["id"],
                "name": row["name"],
                "rules": _decode_json(row["rules_json"]),
                "created_at": row["created_at"],
                "updated_at": row["updated_at"],
            }

        return await self._read(_op)

    async def save_smart_playlist(self, name: str, rules: dict[str, Any], playlist_id: str | None = None) -> dict[str, Any]:
        pid = playlist_id or str(uuid.uuid4())
        now = time.time()
        encoded = _encode_json(rules)

        def _op(conn: sqlite3.Connection) -> dict[str, Any]:
            conn.execute(
                """
                INSERT INTO plexamp_smart_playlists (id, name, rules_json, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    rules_json = excluded.rules_json,
                    updated_at = excluded.updated_at
                """,
                (pid, name.strip(), encoded, now, now),
            )
            return {"id": pid, "name": name.strip(), "rules": rules, "created_at": now, "updated_at": now}

        return await self._write(_op)

    async def delete_smart_playlist(self, playlist_id: str) -> bool:
        def _op(conn: sqlite3.Connection) -> bool:
            cur = conn.execute("DELETE FROM plexamp_smart_playlists WHERE id = ?", (playlist_id,))
            return cur.rowcount > 0

        return await self._write(_op)
