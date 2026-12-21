"""Plexamp feature engine: Stations, Sonic Adventure, Mix Builder, 8 Guest DJs, Smart Playlists, Ratings & Aural Fixations."""

from __future__ import annotations

import asyncio
import logging
import random
from typing import Any

from infrastructure.persistence.plexamp_store import PlexampStore, make_track_key
from services.local_files_service import AUDIO_EXTENSIONS, LocalFilesService, _extract_album_genres

logger = logging.getLogger(__name__)


def _album_year(raw: dict[str, Any]) -> int | None:
    rel = raw.get("releaseDate") or ""
    if not rel:
        return None
    try:
        return int(str(rel).split("-")[0])
    except ValueError:
        return None


def _album_artist_name(raw: dict[str, Any]) -> str:
    return ((raw.get("artist") or {}).get("artistName") or "").strip()


class PlexampService:
    """Implements Plexamp's signature music intelligence features over SongArr's local & connected libraries."""

    def __init__(self, store: PlexampStore, local_files: LocalFilesService) -> None:
        self._store = store
        self._local = local_files

    # ── Ratings & History passthrough ───────────────────────────────────

    async def get_ratings(self, min_rating: float = 0.0) -> list[dict[str, Any]]:
        return await self._store.get_all_ratings(min_rating=min_rating)

    async def set_rating(self, payload: dict[str, Any]) -> dict[str, Any]:
        return await self._store.set_rating(
            source_type=str(payload.get("source_type") or "local"),
            track_source_id=str(payload["track_source_id"]),
            rating=float(payload["rating"]),
            track_name=str(payload.get("track_name") or ""),
            artist_name=str(payload.get("artist_name") or ""),
            album_name=str(payload.get("album_name") or ""),
            album_id=str(payload.get("album_id") or ""),
            cover_url=payload.get("cover_url"),
            stream_url=payload.get("stream_url"),
            fmt=payload.get("format"),
            duration_seconds=payload.get("duration_seconds"),
        )

    async def record_play(self, payload: dict[str, Any]) -> dict[str, Any]:
        return await self._store.record_play(
            source_type=str(payload.get("source_type") or "local"),
            track_source_id=str(payload["track_source_id"]),
            track_name=str(payload.get("track_name") or ""),
            artist_name=str(payload.get("artist_name") or ""),
            album_name=str(payload.get("album_name") or ""),
            album_id=str(payload.get("album_id") or ""),
            cover_url=payload.get("cover_url"),
            stream_url=payload.get("stream_url"),
            fmt=payload.get("format"),
            duration_seconds=payload.get("duration_seconds"),
        )

    async def get_history(self, limit: int = 50) -> list[dict[str, Any]]:
        return await self._store.get_history(limit=limit)

    async def get_aural_fixations(self, days: int | None = 30, limit: int = 12) -> dict[str, Any]:
        return await self._store.get_aural_fixations(days=days, limit=limit)

    # ── Internal album track resolution helper ──────────────────────────

    async def _raw_playable_albums(self) -> list[dict[str, Any]]:
        try:
            all_albums = await self._local._fetch_all_albums()
            return self._local._playable_raw_albums(all_albums)
        except Exception as exc:  # noqa: BLE001
            logger.warning("PlexampService could not fetch local albums: %s", exc)
            return []

    async def _tracks_for_raw_albums(
        self,
        raw_albums: list[dict[str, Any]],
        *,
        per_album: int = 2,
        full_album: bool = False,
        exclude_ids: set[str] | None = None,
        ratings_map: dict[str, float] | None = None,
        min_rating: float = 0.0,
        play_counts: dict[str, int] | None = None,
        unplayed_only: bool = False,
    ) -> list[dict[str, Any]]:
        excluded = exclude_ids or set()
        rmap = ratings_map or {}
        pcmap = play_counts or {}

        async def _load(raw: dict[str, Any]) -> list[dict[str, Any]]:
            album_id = int(raw["id"])
            summary = self._local._library_album_to_summary(
                raw, album_id, (raw.get("statistics") or {}).get("trackFileCount", 0)
            )
            try:
                async with self._local._mix_album_slots:
                    tracks = await self._local.get_album_tracks_by_id(album_id)
            except Exception:  # noqa: BLE001
                return []
            playable = [
                t
                for t in tracks
                if f".{t.format}" in AUDIO_EXTENSIONS and str(t.track_file_id) not in excluded
            ]
            if not playable:
                return []

            if full_album:
                chosen = sorted(playable, key=lambda t: (t.disc_number, t.track_number))
            else:
                if min_rating > 0:
                    rated = [
                        t
                        for t in playable
                        if rmap.get(make_track_key("local", str(t.track_file_id)), 0.0) >= min_rating
                    ]
                    playable = rated
                if unplayed_only:
                    playable = [
                        t
                        for t in playable
                        if pcmap.get(make_track_key("local", str(t.track_file_id)), 0) == 0
                    ]
                if not playable:
                    return []
                chosen = random.sample(playable, k=min(per_album, len(playable)))

            genres = _extract_album_genres(raw)
            year = _album_year(raw)
            out: list[dict[str, Any]] = []
            for t in chosen:
                tid = str(t.track_file_id)
                tkey = make_track_key("local", tid)
                out.append(
                    {
                        "trackSourceId": tid,
                        "trackName": t.title,
                        "artistName": summary.artist_name,
                        "artistId": summary.artist_mbid,
                        "trackNumber": t.track_number,
                        "discNumber": t.disc_number,
                        "albumId": summary.musicbrainz_id or str(summary.lidarr_album_id),
                        "albumName": summary.name,
                        "coverUrl": summary.cover_url,
                        "sourceType": "local",
                        "availableSources": ["local"],
                        "streamUrl": f"/api/v1/stream/local/{t.track_file_id}",
                        "format": t.format.lower() if t.format else None,
                        "duration": t.duration_seconds,
                        "year": year,
                        "genres": genres,
                        "rating": rmap.get(tkey, 0.0),
                        "playCount": pcmap.get(tkey, 0),
                    }
                )
            return out

        batches = await asyncio.gather(*(_load(raw) for raw in raw_albums))
        tracks_flat: list[dict[str, Any]] = []
        seen: set[str] = set()
        for batch in batches:
            for item in batch:
                if item["trackSourceId"] not in seen:
                    seen.add(item["trackSourceId"])
                    tracks_flat.append(item)
        return tracks_flat

    # ── Plexamp Stations (Library, Time Travel, Deep Cuts, Top Rated, Random Album, Decades, Genres) ──

    async def get_stations(self) -> dict[str, Any]:
        albums = await self._raw_playable_albums()
        ratings = await self._store.get_all_ratings(min_rating=3.5)

        decades_count: dict[int, int] = {}
        genres_count: dict[str, int] = {}
        for a in albums:
            yr = _album_year(a)
            if yr and 1930 <= yr <= 2039:
                dec = (yr // 10) * 10
                decades_count[dec] = decades_count.get(dec, 0) + 1
            for g in _extract_album_genres(a):
                genres_count[g] = genres_count.get(g, 0) + 1

        core_stations = [
            {
                "id": "library_radio",
                "title": "Library Radio",
                "subtitle": "Balanced continuous mix across your collection",
                "kind": "core",
                "gradient": "from-sky-500/40 via-indigo-600/35 to-slate-900",
            },
            {
                "id": "time_travel",
                "title": "Time Travel Radio",
                "subtitle": "Chronological journey from oldest classics to newest",
                "kind": "core",
                "gradient": "from-violet-500/40 via-fuchsia-600/35 to-slate-900",
            },
            {
                "id": "deep_cuts",
                "title": "Deep Cuts Radio",
                "subtitle": "Unplayed & buried gems from your shelves",
                "kind": "core",
                "gradient": "from-emerald-500/40 via-teal-600/35 to-slate-900",
            },
            {
                "id": "random_album",
                "title": "Random Album Radio",
                "subtitle": "Complete albums queued front-to-back",
                "kind": "core",
                "gradient": "from-amber-500/40 via-orange-600/35 to-slate-900",
            },
            {
                "id": "fresh_imports",
                "title": "Fresh Imports Radio",
                "subtitle": "Your latest Lidarr & Soulseek arrivals",
                "kind": "core",
                "gradient": "from-cyan-500/40 via-blue-600/35 to-slate-900",
            },
            {
                "id": "top_rated",
                "title": "Top Rated Radio",
                "subtitle": f"{len(ratings)} highly-rated tracks & sonic neighbors" if ratings else "Rate tracks 4★+ to train this station",
                "kind": "core",
                "gradient": "from-rose-500/40 via-pink-600/35 to-slate-900",
            },
        ]

        decades = [
            {"id": f"decade:{dec}", "title": f"{dec}s Radio", "decade": dec, "album_count": cnt}
            for dec, cnt in sorted(decades_count.items(), reverse=True)
        ]
        top_genres = [
            {"id": f"genre:{g}", "title": f"{g} Radio", "genre": g, "album_count": cnt}
            for g, cnt in sorted(genres_count.items(), key=lambda kv: (-kv[1], kv[0]))[:24]
        ]
        return {
            "core": core_stations,
            "decades": decades,
            "genres": top_genres,
            "total_playable_albums": len(albums),
        }

    async def play_station(self, station_id: str, limit: int = 24) -> dict[str, Any]:
        albums = await self._raw_playable_albums()
        ratings_list = await self._store.get_all_ratings()
        ratings_map = {r["track_key"]: float(r["rating"]) for r in ratings_list}
        play_counts = await self._store.get_played_counts()

        label = "Library Radio"
        tracks: list[dict[str, Any]] = []

        if station_id == "top_rated":
            label = "Top Rated Radio"
            top_saved = [r for r in ratings_list if float(r["rating"]) >= 3.5]
            random.shuffle(top_saved)
            for r in top_saved[:limit]:
                src_type = r["source_type"] or "local"
                s_url = r.get("stream_url") or (
                    f"/api/v1/stream/local/{r['track_source_id']}" if src_type == "local" else None
                )
                if not s_url:
                    continue
                tracks.append(
                    {
                        "trackSourceId": r["track_source_id"],
                        "trackName": r["track_name"],
                        "artistName": r["artist_name"],
                        "trackNumber": 1,
                        "albumId": r["album_id"] or r["track_source_id"],
                        "albumName": r["album_name"],
                        "coverUrl": r["cover_url"],
                        "sourceType": src_type,
                        "availableSources": [src_type],
                        "streamUrl": s_url,
                        "format": (r.get("format") or "").lower() or None,
                        "duration": r.get("duration_seconds"),
                        "rating": float(r["rating"]),
                    }
                )
            if len(tracks) < limit and albums:
                picked = random.sample(albums, k=min(10, len(albums)))
                extras = await self._tracks_for_raw_albums(picked, per_album=2, ratings_map=ratings_map, play_counts=play_counts)
                existing = {t["trackSourceId"] for t in tracks}
                tracks.extend([t for t in extras if t["trackSourceId"] not in existing][: limit - len(tracks)])
            return {"station_id": station_id, "label": label, "tracks": tracks[:limit]}

        if not albums:
            return {"station_id": station_id, "label": label, "tracks": []}

        if station_id == "time_travel":
            label = "Time Travel Radio"
            dated = [a for a in albums if _album_year(a) is not None]
            dated.sort(key=lambda a: _album_year(a) or 9999)
            if len(dated) > 16:
                # Evenly sample chronologically from earliest to latest
                step = len(dated) / 16.0
                sampled = [dated[int(i * step)] for i in range(16)]
            else:
                sampled = dated or random.sample(albums, k=min(12, len(albums)))
            tracks = await self._tracks_for_raw_albums(sampled, per_album=2, ratings_map=ratings_map, play_counts=play_counts)
            tracks.sort(key=lambda t: (t.get("year") or 9999, t.get("artistName") or ""))
        elif station_id == "random_album":
            label = "Random Album Radio"
            sampled = random.sample(albums, k=min(3, len(albums)))
            tracks = await self._tracks_for_raw_albums(sampled, full_album=True, ratings_map=ratings_map, play_counts=play_counts)
            return {"station_id": station_id, "label": label, "tracks": tracks}
        elif station_id == "deep_cuts":
            label = "Deep Cuts Radio"
            sampled = random.sample(albums, k=min(16, len(albums)))
            tracks = await self._tracks_for_raw_albums(sampled, per_album=2, ratings_map=ratings_map, play_counts=play_counts, unplayed_only=True)
            if not tracks:
                tracks = await self._tracks_for_raw_albums(sampled, per_album=2, ratings_map=ratings_map, play_counts=play_counts)
            random.shuffle(tracks)
        elif station_id == "fresh_imports":
            label = "Fresh Imports Radio"
            newest = sorted(albums, key=lambda a: a.get("added", "") or "", reverse=True)[:12]
            tracks = await self._tracks_for_raw_albums(newest, per_album=2, ratings_map=ratings_map, play_counts=play_counts)
        elif station_id.startswith("decade:"):
            try:
                dec = int(station_id.split(":", 1)[1])
            except ValueError:
                return {"station_id": station_id, "label": "Decade Radio", "tracks": []}
            label = f"{dec}s Radio"
            pool = [a for a in albums if (yr := _album_year(a)) is not None and dec <= yr < dec + 10]
            sampled = random.sample(pool, k=min(14, len(pool))) if pool else []
            tracks = await self._tracks_for_raw_albums(sampled, per_album=2, ratings_map=ratings_map, play_counts=play_counts)
            random.shuffle(tracks)
        elif station_id.startswith("genre:"):
            genre = station_id.split(":", 1)[1].strip()
            needle = genre.lower()
            label = f"{genre} Radio"
            pool = [a for a in albums if any(needle in g.lower() for g in _extract_album_genres(a))]
            sampled = random.sample(pool, k=min(14, len(pool))) if pool else []
            tracks = await self._tracks_for_raw_albums(sampled, per_album=2, ratings_map=ratings_map, play_counts=play_counts)
            random.shuffle(tracks)
        else:
            label = "Library Radio"
            sampled = random.sample(albums, k=min(14, len(albums)))
            tracks = await self._tracks_for_raw_albums(sampled, per_album=2, ratings_map=ratings_map, play_counts=play_counts)
            random.shuffle(tracks)

        return {"station_id": station_id, "label": label, "tracks": tracks[:limit]}

    # ── Sonic Adventure ("Aural Journey" connecting 2-5 seed artists) ───

    async def build_sonic_adventure(self, seeds: list[str], track_count: int = 20) -> dict[str, Any]:
        clean_seeds = [s.strip() for s in seeds if s and s.strip()]
        if len(clean_seeds) < 2:
            return {"seeds": clean_seeds, "waypoints": [], "tracks": []}

        albums = await self._raw_playable_albums()
        if not albums:
            return {"seeds": clean_seeds, "waypoints": [], "tracks": []}

        # Build artist -> (albums, genres, avg_year) graph
        by_artist: dict[str, dict[str, Any]] = {}
        for a in albums:
            aname = _album_artist_name(a)
            if not aname:
                continue
            key = aname.lower()
            entry = by_artist.setdefault(key, {"name": aname, "albums": [], "genres": set(), "years": []})
            entry["albums"].append(a)
            for g in _extract_album_genres(a):
                entry["genres"].add(g.lower())
            yr = _album_year(a)
            if yr:
                entry["years"].append(yr)

        for entry in by_artist.values():
            yrs = entry["years"]
            entry["median_year"] = sorted(yrs)[len(yrs) // 2] if yrs else 2010

        def _find_artist(query: str) -> dict[str, Any] | None:
            q = query.lower()
            if q in by_artist:
                return by_artist[q]
            for k, v in by_artist.items():
                if q in k or k in q:
                    return v
            return None

        resolved_seeds: list[dict[str, Any]] = []
        seen_seed_keys: set[str] = set()
        for s in clean_seeds:
            found = _find_artist(s)
            if found is not None and found["name"].lower() not in seen_seed_keys:
                seen_seed_keys.add(found["name"].lower())
                resolved_seeds.append(found)
        if len(resolved_seeds) < 2:
            return {"seeds": clean_seeds, "waypoints": [], "tracks": []}

        def _similarity(a: dict[str, Any], b: dict[str, Any]) -> float:
            g1, g2 = a["genres"], b["genres"]
            jaccard = (len(g1 & g2) / len(g1 | g2)) if (g1 and g2) else 0.0
            year_diff = abs(a["median_year"] - b["median_year"])
            year_score = max(0.0, 1.0 - year_diff / 40.0)
            return jaccard * 0.72 + year_score * 0.28

        # Build stepping-stone artist chain between every consecutive pair of seeds
        legs = len(resolved_seeds) - 1
        bridges_per_leg = max(1, min(4, (track_count // max(1, legs * 2)) - 1))
        journey_artists: list[dict[str, Any]] = [resolved_seeds[0]]
        used_keys = {resolved_seeds[0]["name"].lower()}

        for leg_idx in range(legs):
            start = resolved_seeds[leg_idx]
            end = resolved_seeds[leg_idx + 1]
            # Pick bridge artists whose combined similarity to both start and end is highest,
            # ordered progressively closer to `end`
            candidates = [
                v for k, v in by_artist.items()
                if k not in used_keys and k != end["name"].lower()
            ]
            scored = []
            for cand in candidates:
                s_start = _similarity(start, cand)
                s_end = _similarity(end, cand)
                bridge_score = (s_start + s_end) * 0.5 + min(s_start, s_end) * 0.5
                progress = s_end - s_start  # negative = closer to start, positive = closer to end
                scored.append((bridge_score, progress, cand))
            scored.sort(key=lambda item: -item[0])
            chosen_bridges = [item for item in scored[:bridges_per_leg]]
            chosen_bridges.sort(key=lambda item: item[1])
            for _, _, cand in chosen_bridges:
                journey_artists.append(cand)
                used_keys.add(cand["name"].lower())
            journey_artists.append(end)
            used_keys.add(end["name"].lower())

        ratings_map = {r["track_key"]: float(r["rating"]) for r in await self._store.get_all_ratings()}
        play_counts = await self._store.get_played_counts()

        per_stop = max(1, min(3, track_count // max(1, len(journey_artists))))
        ordered_tracks: list[dict[str, Any]] = []
        seen_ids: set[str] = set()
        for stop in journey_artists:
            stop_albums = random.sample(stop["albums"], k=min(2, len(stop["albums"])))
            stop_tracks = await self._tracks_for_raw_albums(
                stop_albums,
                per_album=per_stop,
                exclude_ids=seen_ids,
                ratings_map=ratings_map,
                play_counts=play_counts,
            )
            for t in stop_tracks[:per_stop]:
                seen_ids.add(t["trackSourceId"])
                ordered_tracks.append(t)

        return {
            "seeds": [a["name"] for a in resolved_seeds],
            "waypoints": [a["name"] for a in journey_artists],
            "tracks": ordered_tracks[:track_count],
        }

    # ── Mix Builder & Smart Playlist Evaluator ──────────────────────────

    async def build_custom_mix(self, rules: dict[str, Any]) -> dict[str, Any]:
        artists = [str(a).strip().lower() for a in (rules.get("artists") or []) if str(a).strip()]
        genres = [str(g).strip().lower() for g in (rules.get("genres") or []) if str(g).strip()]
        decades = [int(d) for d in (rules.get("decades") or []) if str(d).isdigit()]
        min_rating = float(rules.get("min_rating") or 0.0)
        unplayed_only = bool(rules.get("unplayed_only", False))
        include_similar = bool(rules.get("include_similar", False))
        sort_mode = str(rules.get("sort") or "shuffle")
        limit = max(5, min(60, int(rules.get("limit") or 25)))

        albums = await self._raw_playable_albums()
        ratings_list = await self._store.get_all_ratings()
        ratings_map = {r["track_key"]: float(r["rating"]) for r in ratings_list}
        play_counts = await self._store.get_played_counts()

        if not albums:
            return {"tracks": [], "matched_albums": 0}

        matched = albums
        if artists:
            direct = [a for a in matched if any(q in _album_artist_name(a).lower() for q in artists)]
            if include_similar and direct:
                seed_genres = {g.lower() for a in direct for g in _extract_album_genres(a)}
                similar = [
                    a for a in matched
                    if a not in direct and any(g.lower() in seed_genres for g in _extract_album_genres(a))
                ]
                matched = direct + random.sample(similar, k=min(8, len(similar)))
            else:
                matched = direct

        if genres:
            matched = [
                a for a in matched
                if any(any(needle in g.lower() for needle in genres) for g in _extract_album_genres(a))
            ]

        if decades:
            matched = [
                a for a in matched
                if (yr := _album_year(a)) is not None and any(dec <= yr < dec + 10 for dec in decades)
            ]

        if not matched:
            return {"tracks": [], "matched_albums": 0}

        sample_count = min(max(12, limit), len(matched))
        if min_rating > 0:
            # Prioritize albums that actually contain rated tracks so high-rating filters work on large libraries
            qualifying_ratings = [r for r in ratings_list if float(r["rating"]) >= min_rating]
            rated_album_ids = {str(r.get("album_id") or "") for r in qualifying_ratings if r.get("album_id")}
            rated_artists = {str(r.get("artist_name") or "").lower() for r in qualifying_ratings if r.get("artist_name")}
            priority_albums = [
                a
                for a in matched
                if str(a.get("foreignAlbumId") or "") in rated_album_ids
                or str(a.get("id") or "") in rated_album_ids
                or _album_artist_name(a).lower() in rated_artists
            ]
            if priority_albums:
                sampled = priority_albums[:sample_count]
            else:
                sampled = random.sample(matched, k=sample_count) if sort_mode == "shuffle" else matched[:sample_count]
        else:
            sampled = random.sample(matched, k=sample_count) if sort_mode == "shuffle" else matched[:sample_count]

        tracks = await self._tracks_for_raw_albums(
            sampled,
            per_album=3 if len(sampled) <= 8 else 2,
            ratings_map=ratings_map,
            min_rating=min_rating,
            play_counts=play_counts,
            unplayed_only=unplayed_only,
        )

        if sort_mode == "chronological":
            tracks.sort(key=lambda t: (t.get("year") or 9999, t.get("artistName") or ""))
        elif sort_mode == "highest_rated":
            tracks.sort(key=lambda t: (-float(t.get("rating") or 0), -int(t.get("playCount") or 0)))
        elif sort_mode == "most_played":
            tracks.sort(key=lambda t: -int(t.get("playCount") or 0))
        elif sort_mode == "least_played":
            tracks.sort(key=lambda t: int(t.get("playCount") or 0))
        else:
            random.shuffle(tracks)

        return {"tracks": tracks[:limit], "matched_albums": len(matched)}

    # ── All 8 Plexamp Guest DJs ─────────────────────────────────────────

    async def get_guest_dj_tracks(
        self,
        *,
        mode: str,
        current_artist: str | None = None,
        current_genre: str | None = None,
        current_year: int | None = None,
        exclude_ids: set[str] | None = None,
        count: int = 10,
    ) -> dict[str, Any]:
        excluded = exclude_ids or set()
        albums = await self._raw_playable_albums()
        ratings_map = {r["track_key"]: float(r["rating"]) for r in await self._store.get_all_ratings()}
        play_counts = await self._store.get_played_counts()

        labels = {
            "stretch": "DJ Stretch",
            "freeze": "DJ Freeze",
            "contagious": "DJ Contagious",
            "twofer": "DJ Twofer",
            "groupie": "DJ Groupie",
            "gemini": "DJ Gemini",
            "fresh": "DJ Fresh",
            "time_machine": "DJ Time Machine",
        }
        label = labels.get(mode, "DJ Stretch")
        if not albums:
            return {"mode": mode, "label": label, "tracks": []}

        artist_needle = (current_artist or "").strip().lower()
        genre_needle = (current_genre or "").strip().lower()

        # Infer genre/year from current artist's albums if not passed
        artist_albums = [a for a in albums if artist_needle and _album_artist_name(a).lower() == artist_needle]
        inferred_genres = {g.lower() for a in artist_albums for g in _extract_album_genres(a)}
        if genre_needle:
            inferred_genres.add(genre_needle)
        inferred_years = [yr for a in artist_albums if (yr := _album_year(a)) is not None]
        target_year = current_year or (inferred_years[0] if inferred_years else None)

        pool: list[dict[str, Any]] = []
        if mode in ("twofer", "groupie") and artist_albums:
            # DJ Twofer / Groupie: pull more tracks by the exact same artist first
            pool = artist_albums
            if mode == "twofer":
                # Mix with a few neighbors after the second track
                others = [a for a in albums if a not in artist_albums]
                pool = artist_albums[:3] + (random.sample(others, k=min(4, len(others))) if others else [])
        elif mode == "freeze":
            # Lock strictly onto current genre + nearby era (+/- 8 years)
            pool = [
                a for a in albums
                if (not inferred_genres or any(g.lower() in inferred_genres for g in _extract_album_genres(a)))
                and (target_year is None or (yr := _album_year(a)) is None or abs(yr - target_year) <= 8)
            ]
        elif mode == "contagious":
            # Related artists sharing genres with current artist (excluding same artist)
            pool = [
                a for a in albums
                if _album_artist_name(a).lower() != artist_needle
                and inferred_genres
                and any(g.lower() in inferred_genres for g in _extract_album_genres(a))
            ]
        elif mode == "gemini":
            # Twin tracks from different artists in same decade/genre
            pool = [
                a for a in albums
                if _album_artist_name(a).lower() != artist_needle
                and (
                    (target_year is not None and (yr := _album_year(a)) is not None and abs(yr - target_year) <= 5)
                    or (inferred_genres and any(g.lower() in inferred_genres for g in _extract_album_genres(a)))
                )
            ]
        elif mode == "fresh":
            pool = sorted(albums, key=lambda a: a.get("added", "") or "", reverse=True)[:12]
        elif mode == "time_machine":
            # Deep cuts / oldest added / least played
            pool = sorted(albums, key=lambda a: a.get("added", "") or "")[: max(12, len(albums) // 2)]
        else:
            # DJ Stretch: wide genre-bridging variety
            pool = albums

        if not pool:
            pool = albums

        sampled = pool if mode in ("twofer", "groupie", "fresh") else random.sample(pool, k=min(10, len(pool)))
        tracks = await self._tracks_for_raw_albums(
            sampled,
            per_album=3 if mode in ("twofer", "groupie") else 2,
            exclude_ids=excluded,
            ratings_map=ratings_map,
            play_counts=play_counts,
            unplayed_only=(mode == "time_machine"),
        )
        if not tracks and mode == "time_machine":
            tracks = await self._tracks_for_raw_albums(
                sampled, per_album=2, exclude_ids=excluded, ratings_map=ratings_map, play_counts=play_counts
            )
        if mode not in ("twofer", "groupie"):
            random.shuffle(tracks)
        return {"mode": mode, "label": label, "tracks": tracks[:count]}

    # ── Smart Playlists CRUD & Evaluation ───────────────────────────────

    async def list_smart_playlists(self) -> list[dict[str, Any]]:
        return await self._store.list_smart_playlists()

    async def save_smart_playlist(self, name: str, rules: dict[str, Any], playlist_id: str | None = None) -> dict[str, Any]:
        return await self._store.save_smart_playlist(name, rules, playlist_id=playlist_id)

    async def delete_smart_playlist(self, playlist_id: str) -> bool:
        return await self._store.delete_smart_playlist(playlist_id)

    async def play_smart_playlist(self, playlist_id: str) -> dict[str, Any] | None:
        sp = await self._store.get_smart_playlist(playlist_id)
        if not sp:
            return None
        built = await self.build_custom_mix(sp["rules"])
        return {"playlist": sp, "tracks": built["tracks"], "matched_albums": built["matched_albums"]}

    # ── Plexamp Pro: Sonically Similar Tracks & Albums ──────────────────

    async def get_sonically_similar(
        self,
        *,
        artist: str | None = None,
        album: str | None = None,
        year: int | None = None,
        limit: int = 12,
    ) -> dict[str, Any]:
        albums = await self._raw_playable_albums()
        if not albums:
            return {"similar_tracks": [], "similar_albums": []}

        artist_needle = (artist or "").strip().lower()
        album_needle = (album or "").strip().lower()

        seed_albums = [
            a for a in albums
            if (artist_needle and _album_artist_name(a).lower() == artist_needle)
            or (album_needle and (a.get("title") or "").strip().lower() == album_needle)
        ]
        seed_genres = {g.lower() for a in seed_albums for g in _extract_album_genres(a)}
        seed_years = [yr for a in seed_albums if (yr := _album_year(a)) is not None]
        target_year = year or (seed_years[0] if seed_years else None)

        scored: list[tuple[float, dict[str, Any]]] = []
        for cand in albums:
            cand_artist = _album_artist_name(cand).lower()
            cand_title = (cand.get("title") or "").strip().lower()
            if artist_needle and cand_artist == artist_needle and (not album_needle or cand_title == album_needle):
                continue
            cand_genres = {g.lower() for g in _extract_album_genres(cand)}
            jaccard = (
                len(seed_genres & cand_genres) / len(seed_genres | cand_genres)
                if (seed_genres and cand_genres)
                else 0.0
            )
            yr = _album_year(cand)
            year_score = max(0.0, 1.0 - abs(yr - target_year) / 30.0) if (yr and target_year) else 0.35
            same_artist_penalty = -0.15 if (artist_needle and cand_artist == artist_needle) else 0.0
            score = jaccard * 0.72 + year_score * 0.28 + same_artist_penalty + random.uniform(0.0, 0.04)
            scored.append((score, cand))

        scored.sort(key=lambda item: -item[0])
        top_raw = [cand for _, cand in scored[: max(8, limit)]]
        ratings_map = {r["track_key"]: float(r["rating"]) for r in await self._store.get_all_ratings()}
        play_counts = await self._store.get_played_counts()

        similar_albums = []
        for raw in top_raw[:8]:
            summary = self._local._library_album_to_summary(
                raw, int(raw["id"]), (raw.get("statistics") or {}).get("trackFileCount", 0)
            )
            similar_albums.append(
                {
                    "lidarr_album_id": summary.lidarr_album_id,
                    "musicbrainz_id": summary.musicbrainz_id,
                    "name": summary.name,
                    "artist_name": summary.artist_name,
                    "year": _album_year(raw),
                    "cover_url": summary.cover_url,
                    "genres": _extract_album_genres(raw)[:3],
                }
            )

        similar_tracks = await self._tracks_for_raw_albums(
            top_raw[: max(6, limit // 2 + 2)],
            per_album=2,
            ratings_map=ratings_map,
            play_counts=play_counts,
        )
        return {
            "similar_tracks": similar_tracks[:limit],
            "similar_albums": similar_albums,
        }

    # ── Plexamp Pro: Sonic Sage (Natural-Language AI Playlist Generator) ─

    async def build_sonic_sage(self, prompt: str, track_count: int = 20) -> dict[str, Any]:
        import re

        clean_prompt = prompt.strip()
        lower = clean_prompt.lower()
        albums = await self._raw_playable_albums()
        if not albums:
            return {
                "title": clean_prompt or "Sonic Sage Mix",
                "prompt": clean_prompt,
                "explanation": "No playable library tracks found yet.",
                "matched_vibes": [],
                "tracks": [],
            }

        vibe_map: dict[str, tuple[str, list[str], tuple[int, int] | None]] = {
            "chill": ("Chill", ["ambient", "chill", "lo-fi", "downtempo", "acoustic", "indie", "jazz", "soul", "r&b", "electronic"], None),
            "relax": ("Relaxing", ["ambient", "acoustic", "folk", "jazz", "classical", "piano", "chill", "indie"], None),
            "late night": ("Late Night", ["electronic", "r&b", "soul", "trip-hop", "ambient", "jazz", "synth", "indie", "dark"], None),
            "night": ("After Hours", ["electronic", "r&b", "synth", "ambient", "jazz", "alternative"], None),
            "rain": ("Rainy Day", ["indie", "acoustic", "folk", "ambient", "piano", "alternative", "jazz", "melancholic"], None),
            "workout": ("Workout", ["hip-hop", "rap", "electronic", "dance", "edm", "rock", "metal", "pop", "punk", "house"], None),
            "gym": ("High Energy", ["hip-hop", "rap", "rock", "metal", "electronic", "edm", "dance"], None),
            "energy": ("High Energy", ["dance", "electronic", "pop", "rock", "hip-hop", "punk", "funk"], None),
            "party": ("Party", ["pop", "dance", "hip-hop", "rap", "electronic", "disco", "funk", "house", "r&b"], None),
            "dance": ("Dance", ["dance", "electronic", "house", "disco", "pop", "edm", "funk"], None),
            "focus": ("Deep Focus", ["ambient", "classical", "electronic", "instrumental", "jazz", "post-rock", "lo-fi"], None),
            "study": ("Study Flow", ["ambient", "classical", "jazz", "lo-fi", "instrumental", "acoustic"], None),
            "sad": ("Melancholic", ["indie", "alternative", "folk", "acoustic", "singer-songwriter", "blues", "ballad"], None),
            "melanchol": ("Melancholic", ["indie", "alternative", "folk", "acoustic", "ambient", "post-rock"], None),
            "happy": ("Upbeat", ["pop", "funk", "disco", "indie pop", "soul", "dance", "reggae"], None),
            "upbeat": ("Upbeat", ["pop", "dance", "funk", "disco", "rock", "indie"], None),
            "road trip": ("Road Trip", ["rock", "classic rock", "country", "pop", "alternative", "indie", "folk"], None),
            "drive": ("Driving", ["rock", "synthwave", "electronic", "alternative", "pop", "hip-hop"], None),
            "acoustic": ("Acoustic", ["acoustic", "folk", "singer-songwriter", "country", "indie"], None),
            "heavy": ("Heavy", ["metal", "hard rock", "punk", "grunge", "industrial", "rock"], None),
            "nostalg": ("Nostalgic", ["classic rock", "pop", "rock", "r&b", "soul", "disco"], (1970, 2005)),
            "classic": ("Classics", ["classic rock", "rock", "soul", "jazz", "pop", "disco"], (1960, 1999)),
            "modern": ("Modern", ["pop", "electronic", "hip-hop", "indie", "r&b"], (2015, 2029)),
            "fresh": ("Fresh Picks", ["pop", "hip-hop", "indie", "electronic", "r&b"], (2020, 2029)),
        }

        target_genres: set[str] = set()
        matched_vibes: list[str] = []
        target_decades: set[int] = set()

        for kw, (vibe_label, genres, year_span) in vibe_map.items():
            if kw in lower:
                matched_vibes.append(vibe_label)
                target_genres.update(genres)
                if year_span:
                    for d in range((year_span[0] // 10) * 10, year_span[1] + 1, 10):
                        target_decades.add(d)

        # Extract explicit decades like 80s, 90s, 1990s, 2010s, 2020s
        for m in re.finditer(r"\b(19[5-9]0|20[0-2]0|[5-9]0)s?\b", lower):
            token = m.group(1)
            dec = int(token) if len(token) == 4 else (1900 + int(token))
            target_decades.add(dec)
            matched_vibes.append(f"{dec}s")

        # Extract direct words for genre/artist matching
        words = [w for w in re.findall(r"[a-z0-9&'-]+", lower) if len(w) >= 3]
        ratings_list = await self._store.get_all_ratings()
        ratings_map = {r["track_key"]: float(r["rating"]) for r in ratings_list}
        play_counts = await self._store.get_played_counts()

        scored: list[tuple[float, dict[str, Any]]] = []
        for a in albums:
            ag = [g.lower() for g in _extract_album_genres(a)]
            aname = _album_artist_name(a).lower()
            atitle = (a.get("title") or "").lower()
            yr = _album_year(a)

            score = 0.0
            # Direct artist or title mention in prompt gets huge priority
            if aname and aname in lower:
                score += 4.5
            for w in words:
                if w in aname:
                    score += 1.6
                if w in atitle:
                    score += 0.9
                if any(w in g for g in ag):
                    score += 2.2
            # Vibe genre affinity
            for tg in target_genres:
                if any(tg in g or g in tg for g in ag):
                    score += 1.15
            # Decade affinity
            if target_decades and yr:
                dec = (yr // 10) * 10
                if dec in target_decades:
                    score += 2.4
            # Slight randomness so repeated prompts stay fresh
            score += random.uniform(0.0, 0.35)
            scored.append((score, a))

        scored.sort(key=lambda item: -item[0])
        top_albums = [a for _, a in scored[: max(12, track_count // 2 + 4)]]
        tracks = await self._tracks_for_raw_albums(
            top_albums,
            per_album=2,
            ratings_map=ratings_map,
            play_counts=play_counts,
        )
        # Boost higher-rated tracks slightly toward the front while keeping variety
        tracks.sort(key=lambda t: -(float(t.get("rating") or 0) * 0.25 + random.uniform(0.0, 1.0)))

        unique_vibes = list(dict.fromkeys(matched_vibes))[:5]
        vibe_summary = ", ".join(unique_vibes) if unique_vibes else "Custom Library Vibe"
        explanation = f"Curated {min(len(tracks), track_count)} tracks matching {vibe_summary} from your library."
        title = clean_prompt.title()[:48] if clean_prompt else "Sonic Sage Mix"
        return {
            "title": title,
            "prompt": clean_prompt,
            "explanation": explanation,
            "matched_vibes": unique_vibes,
            "tracks": tracks[:track_count],
        }
