(function () {
    'use strict';

    const empty = () => ({ recent: [], favorites: [], session: null });

    function isTrack(track) {
        return track && typeof track.title === 'string' && typeof track.stream === 'string' &&
            /^\/api\/v1\/stream\/(local|jellyfin|navidrome|plex)\//.test(track.stream);
    }

    function open(userId) {
        const key = 'songarr.tv.listening.v1.' + encodeURIComponent(userId);
        let state = empty();
        try {
            const saved = JSON.parse(localStorage.getItem(key) || 'null');
            if (saved) {
                state.recent = Array.isArray(saved.recent) ? saved.recent.filter(isTrack).slice(0, 12) : [];
                state.favorites = Array.isArray(saved.favorites) ? saved.favorites.filter(isTrack) : [];
                const session = saved.session;
                if (session && Array.isArray(session.queue) && session.queue.every(isTrack) &&
                    Number.isInteger(session.position) && session.queue[session.position]) {
                    state.session = {
                        queue: session.queue,
                        position: session.position,
                        seconds: Number.isFinite(session.seconds) ? Math.max(0, session.seconds) : 0,
                        repeat: ['all', 'one'].includes(session.repeat) ? session.repeat : 'off'
                    };
                }
            }
        } catch {
            state = empty();
        }

        function save() {
            if (!userId) return;
            try {
                localStorage.setItem(key, JSON.stringify(state));
            } catch {
                // Player controls still work when device storage is unavailable.
            }
        }

        return {
            get recent() { return state.recent; },
            get favorites() { return state.favorites; },
            get session() { return state.session; },
            played(track) {
                state.recent = [track, ...state.recent.filter(item => item.stream !== track.stream)].slice(0, 12);
                save();
            },
            savePlayback(queue, position, seconds, repeat) {
                if (!queue[position]) return;
                // Keep a bounded window around the active track so endless radio never overflows localStorage.
                const start = Math.max(0, position - 15);
                const end = Math.min(queue.length, position + 65);
                const slice = queue.slice(start, end);
                state.session = {
                    queue: slice,
                    position: position - start,
                    seconds,
                    repeat
                };
                save();
            },
            isFavorite(track) {
                return state.favorites.some(item => item.stream === track.stream);
            },
            toggleFavorite(track) {
                const index = state.favorites.findIndex(item => item.stream === track.stream);
                if (index >= 0) state.favorites.splice(index, 1);
                else state.favorites = [track, ...state.favorites].slice(0, 500);
                save();
                return index < 0;
            }
        };
    }

    window.songarrListening = { open };
})();
