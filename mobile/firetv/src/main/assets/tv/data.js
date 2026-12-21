(function () {
    'use strict';

    const api = '/api/v1';
    const pageSize = 16;
    const albumSort = {
        recent: ['date_added', 'DateCreated', 'desc'],
        alphabet: ['name', 'SortName', 'asc'],
        year: ['year', 'ProductionYear', 'desc']
    };
    const librarySources = [
        ['local', 'Local music', 'localfiles', 'lidarr_album_id'],
        ['navidrome', 'Navidrome', 'navidrome', 'navidrome_id'],
        ['jellyfin', 'Jellyfin', 'jellyfin', 'jellyfin_id'],
        ['plex', 'Plex', 'plex', 'plex_id']
    ];

    async function request(path, signal, body) {
        const controller = typeof AbortController === 'undefined' ? null : new AbortController();
        const stop = () => controller.abort();
        let timedOut = false;
        let timer;
        if (controller) {
            if (signal && signal.aborted) stop();
            else if (signal) signal.addEventListener('abort', stop, { once: true });
            timer = setTimeout(() => {
                timedOut = true;
                stop();
            }, 18000);
        }
        try {
            const options = { credentials: 'same-origin', signal: controller ? controller.signal : signal };
            if (body !== undefined) {
                options.method = 'POST';
                options.headers = { 'Content-Type': 'application/json' };
                options.body = JSON.stringify(body);
            }
            const response = await fetch(api + path, options);
            const result = response.status === 204 ? null : await response.json().catch(() => null);
            if (timedOut) throw new Error('SongArr took too long to respond.');
            if (!response.ok) {
                const detail = result && (result.detail || (result.error && result.error.message));
                const error = new Error(typeof detail === 'string' && detail ? detail : 'Could not reach SongArr.');
                error.status = response.status;
                throw error;
            }
            if (response.status !== 204 && result === null) throw new Error('SongArr returned an unexpected response.');
            return result;
        } catch (error) {
            if (timedOut) throw new Error('SongArr took too long to respond.');
            throw error;
        } finally {
            clearTimeout(timer);
            if (controller && signal) signal.removeEventListener('abort', stop);
        }
    }

    function sources(integrations) {
        return librarySources.filter(source => integrations[source[2]]);
    }

    function album(row, source) {
        const id = row[source[3]];
        return {
            id,
            source: source[0],
            title: row.name || '',
            artist: row.artist_name || '',
            image: row.cover_url || row.image_url,
            year: row.year,
            count: row.track_count
        };
    }

    async function albums(source, view, signal) {
        const endpoint = '/' + source[0] + '/albums';
        const search = new URLSearchParams({ limit: pageSize, offset: view.page * pageSize });
        const [field, jellyfinField, direction] = albumSort[view.order || 'recent'];
        if (source[0] === 'jellyfin') {
            search.set('sort_by', jellyfinField);
            search.set('sort_order', direction === 'asc' ? 'Ascending' : 'Descending');
        } else {
            search.set('sort_by', field);
            search.set('sort_order', direction);
        }
        if (source[0] === 'local' && view.query) search.set('q', view.query);
        if (source[0] === 'local' && view.genre) search.set('genre', view.genre);
        const result = await request(endpoint + '?' + search, signal);
        return {
            rows: result.items.map(row => album(row, source)).filter(item => item.id),
            total: result.total,
            pages: Math.max(1, Math.ceil(result.total / pageSize))
        };
    }

    function streamUrl(source, id) {
        if (!id || !librarySources.some(item => item[0] === source)) return '';
        const trackId = source === 'plex'
            ? String(id).split('/').map(encodeURIComponent).join('/')
            : encodeURIComponent(id);
        return api + '/stream/' + source + '/' + trackId;
    }

    function albumTracks(rows, item) {
        return rows.map(row => ({
            title: row.title,
            artist: row.artist_name || item.artist,
            album: row.album_name || item.title,
            format: row.format || row.codec,
            image: row.image_url || item.image,
            duration: row.duration_seconds,
            stream: streamUrl(item.source, row.track_file_id || row.part_key || row.jellyfin_id || row.navidrome_id),
            number: row.track_number,
            disc: row.disc_number || 1
        })).filter(track => track.stream).sort((a, b) => a.disc - b.disc || a.number - b.number);
    }

    async function tracks(item, signal) {
        const path = '/' + item.source + '/albums/' + encodeURIComponent(item.id);
        const result = await request(path + (item.source === 'local' ? '/tracks' : ''), signal);
        return albumTracks(item.source === 'local' ? result : result.tracks, item);
    }

    async function playlist(id, signal) {
        const result = await request('/playlists/' + encodeURIComponent(id), signal);
        return result.tracks.map(track => ({
            title: track.track_name,
            artist: track.artist_name,
            album: track.album_name,
            format: track.format,
            image: track.cover_url,
            duration: track.duration,
            stream: streamUrl(track.source_type, track.track_source_id)
        })).filter(track => track.stream);
    }

    async function mix(mode, signal, opts) {
        const params = new URLSearchParams({ mode });
        if (opts && opts.genre) params.set('genre', opts.genre);
        if (opts && opts.decade !== undefined && opts.decade !== null) params.set('decade', String(opts.decade));
        if (opts && opts.artist) params.set('artist', opts.artist);
        const result = await request('/local/mix?' + params, signal);
        return result.reduce((items, row) => items.concat(albumTracks(row.tracks, album(row.album, librarySources[0]))), []);
    }

    async function localSuggestions(signal) {
        return request('/local/suggestions', signal);
    }

    async function localGenres(limit, signal) {
        return request('/local/genres?limit=' + (limit || 24), signal);
    }

    async function localRadio(opts, signal) {
        const params = new URLSearchParams();
        if (opts && opts.genre) params.set('genre', opts.genre);
        if (opts && opts.artist) params.set('artist', opts.artist);
        if (opts && opts.exclude && opts.exclude.length) params.set('exclude', opts.exclude.slice(-60).join(','));
        params.set('count', String((opts && opts.count) || 12));
        const res = await request('/local/radio?' + params, signal);
        const tracksList = (res.items || []).reduce(
            (items, row) => items.concat(albumTracks(row.tracks || [], album(row.album, librarySources[0]))),
            []
        );
        return { label: res.label || 'All-Genre Radio', tracks: tracksList };
    }

    async function localArtists(view, signal) {
        const params = new URLSearchParams({
            limit: pageSize,
            offset: (view.page || 0) * pageSize,
            sort_by: view.artistOrder || 'name',
            sort_order: (view.artistOrder || 'name') === 'name' ? 'asc' : 'desc'
        });
        if (view.genre) params.set('genre', view.genre);
        const res = await request('/local/artists?' + params, signal);
        return {
            rows: res.items || [],
            total: res.total || 0,
            pages: Math.max(1, Math.ceil((res.total || 0) / pageSize))
        };
    }

    async function localSongs(view, signal) {
        const limit = 24;
        const params = new URLSearchParams({
            limit,
            offset: (view.page || 0) * limit,
            sort_by: view.songOrder || 'title',
            sort_order: 'asc'
        });
        if (view.genre) params.set('genre', view.genre);
        const res = await request('/local/songs?' + params, signal);
        return {
            rows: res.items || [],
            total: res.total || 0,
            pages: Math.max(1, Math.ceil((res.total || 0) / limit))
        };
    }

    async function localAlbumMatch(mbid, signal) {
        return request('/local/albums/match/' + encodeURIComponent(mbid), signal);
    }

    async function localSearch(query, signal) {
        try {
            const result = await request('/local/search/all?limit=16&q=' + encodeURIComponent(query), signal);
            return {
                albums: (result.albums || []).map(row => album(row, librarySources[0])),
                artists: result.artists || [],
                songs: (result.songs || []).filter(row => row.lidarr_album_id > 0)
            };
        } catch (error) {
            if (error.status !== 404) throw error;
            const rows = await request('/local/search?q=' + encodeURIComponent(query), signal);
            return { albums: rows.slice(0, pageSize).map(row => album(row, librarySources[0])), artists: [], songs: [] };
        }
    }

    async function genreMix(terms, signal) {
        const list = Array.isArray(terms) ? terms : [terms];
        const albumMap = new Map();
        const responses = await Promise.all(
            list.map(term => localSearch(term, signal).catch(() => ({ albums: [], artists: [], songs: [] })))
        );
        responses.forEach(res => {
            (res.albums || []).forEach(al => {
                if (al.id && !albumMap.has(al.id)) albumMap.set(al.id, al);
            });
            (res.songs || []).forEach(song => {
                if (song.lidarr_album_id && !albumMap.has(song.lidarr_album_id)) {
                    albumMap.set(song.lidarr_album_id, {
                        id: song.lidarr_album_id,
                        source: 'local',
                        title: song.album_name || '',
                        artist: song.artist_name || '',
                        image: song.cover_url
                    });
                }
            });
        });
        const chosen = Array.from(albumMap.values()).sort(() => Math.random() - 0.5).slice(0, 8);
        if (!chosen.length) {
            return mix('shuffle', signal);
        }
        const trackGroups = await Promise.all(
            chosen.map(al => tracks(al, signal).catch(() => []))
        );
        const seen = new Set();
        const combined = [];
        trackGroups.forEach(group => {
            group.forEach(tr => {
                if (!seen.has(tr.stream)) {
                    seen.add(tr.stream);
                    combined.push(tr);
                }
            });
        });
        for (let i = combined.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [combined[i], combined[j]] = [combined[j], combined[i]];
        }
        return combined.slice(0, 40);
    }

    function discover(signal) {
        return request('/discover', signal);
    }

    function requestAlbum(item) {
        return request('/requests/new', undefined, {
            musicbrainz_id: item.mbid,
            artist: item.artist_name || '',
            album: item.name || '',
            year: item.release_date ? parseInt(String(item.release_date).slice(0, 4), 10) || undefined : undefined,
            artist_mbid: item.artist_mbid || undefined
        });
    }

    function requestSong(song) {
        return request('/requests/song', undefined, {
            recording_mbid: song.recording_mbid,
            song_title: song.title,
            artist: song.artist,
            artist_mbid: song.artist_mbid,
            release_group_id: song.request_mbid,
            release_title: song.request_release_title || song.album_title || song.title,
            release_type: song.request_release_type || (song.is_single_release ? 'Single' : 'Album'),
            year: song.year
        });
    }

    async function plexampStation(stationId, signal) {
        const res = await request('/plexamp/stations/' + encodeURIComponent(stationId) + '/play', signal, {});
        const rows = (res && res.tracks) || [];
        return {
            label: (res && res.label) || 'Station',
            tracks: rows.map(row => ({
                title: row.trackName || '',
                artist: row.artistName || '',
                album: row.albumName || '',
                format: row.format,
                image: row.coverUrl,
                duration: row.duration,
                stream: row.streamUrl || streamUrl('local', row.trackSourceId),
                number: row.trackNumber || 1,
                disc: row.discNumber || 1
            })).filter(t => t.stream)
        };
    }

    function recordPlexampPlay(track) {
        if (!track || !track.stream) return;
        const m = String(track.stream).match(/\/api\/v1\/stream\/local\/(\d+)/);
        if (!m) return;
        void request('/plexamp/plays', undefined, {
            source_type: 'local',
            track_source_id: m[1],
            track_name: track.title || '',
            artist_name: track.artist || '',
            album_name: track.album || '',
            cover_url: track.image || null,
            stream_url: track.stream,
            format: track.format || null,
            duration_seconds: track.duration || null
        }).catch(() => {});
    }

    window.songarrData = {
        request,
        sources,
        albums,
        tracks,
        playlist,
        mix,
        genreMix,
        localSearch,
        discover,
        requestAlbum,
        requestSong,
        localSuggestions,
        localGenres,
        localRadio,
        localArtists,
        localSongs,
        localAlbumMatch,
        plexampStation,
        recordPlexampPlay
    };
})();
