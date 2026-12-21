(function () {
    'use strict';

    const data = window.songarrData;
    const screen = document.getElementById('screen');
    const sidebar = document.querySelector('.sidebar');
    const player = document.querySelector('.player');
    const audio = document.querySelector('audio');
    const useNativeAudio = Boolean(window.SongArrTV && typeof window.SongArrTV.nativePlay === 'function');
    let nativeState = { paused: true, ended: false, currentTime: 0, duration: 0, hasSrc: false };
    const seek = player.querySelector('input');
    const playerTimeEl = player.querySelector('.timeline .time');
    const playerDurEl = player.querySelector('.timeline .duration');
    const alert = document.querySelector('.notice');
    const views = [];
    const albumCache = new Map();
    const trackCache = new Map();
    let discoverCache = null;
    let playlistsCache = null;
    const requested = new Set();
    const labels = { home: 'Home', discover: 'Discover', library: 'Library', search: 'Search', playlists: 'Playlists', requests: 'Requests' };
    const libraryOrders = [['recent', 'Recently added'], ['alphabet', 'A–Z'], ['year', 'Release year']];
    const artistOrders = [['name', 'A–Z'], ['album_count', 'Most albums'], ['track_count', 'Most tracks']];
    const songOrders = [['title', 'Title'], ['artist', 'Artist'], ['album', 'Album']];
    const newLibraryView = () => ({ tab: 'library', page: 0, order: 'recent', artistOrder: 'name', songOrder: 'title', browse: 'albums', genre: '', query: '' });
    let account;
    let integrations = {};
    let sourceList = [];
    let source;
    let libraryView = newLibraryView();
    let activeView = { tab: 'home', page: 0 };
    let requestController;
    let requestNumber = 0;
    let queue = [];
    let position = -1;
    let playbackNumber = 0;
    let listening;
    let repeat = 'off';
    let autoplayEnabled = true;
    let autoplayGenre = null;
    let autoplayArtist = null;
    let autoplayLabel = 'All-Genre Radio';
    let autoplayLoading = false;
    let recentlyPlayedIds = [];
    let cachedLocalGenres = [];
    let cachedSuggestions = null;
    let playbackSpeed = 1.0;
    const sleepPresets = [0, 15, 30, 45, 60, 'end-of-track'];
    let sleepPreset = 0;
    let sleepEndsAt = 0;
    let sleepInterval = null;
    let resumeAt = null;
    let authScreen = 'chooser';
    let isBuffering = false;
    let consecutiveErrors = 0;
    let trendingRefreshTimer = null;

    function isAudioPaused() {
        return useNativeAudio ? nativeState.paused : audio.paused;
    }

    function isAudioEnded() {
        return useNativeAudio ? nativeState.ended : audio.ended;
    }

    function getAudioCurrentTime() {
        return useNativeAudio
            ? (Number.isFinite(nativeState.currentTime) ? nativeState.currentTime : 0)
            : (Number.isFinite(audio.currentTime) ? audio.currentTime : 0);
    }

    function getAudioDuration() {
        return useNativeAudio
            ? (Number.isFinite(nativeState.duration) ? nativeState.duration : 0)
            : (Number.isFinite(audio.duration) ? audio.duration : 0);
    }

    function setAudioCurrentTime(sec) {
        const clamped = Math.max(0, Number(sec) || 0);
        if (useNativeAudio) {
            nativeState.currentTime = clamped;
            window.SongArrTV.nativeSeekTo(Math.round(clamped * 1000));
        } else {
            audio.currentTime = clamped;
        }
    }

    function setAudioRate(rate) {
        if (useNativeAudio) {
            if (window.SongArrTV.nativeSetSpeed) window.SongArrTV.nativeSetSpeed(rate);
        } else {
            audio.defaultPlaybackRate = rate;
            audio.playbackRate = rate;
        }
    }

    function pauseAudio() {
        if (useNativeAudio) {
            nativeState.paused = true;
            window.SongArrTV.nativePause();
        } else {
            audio.pause();
        }
    }

    function stopAudio() {
        if (useNativeAudio) {
            nativeState = { paused: true, ended: false, currentTime: 0, duration: 0, hasSrc: false };
            if (window.SongArrTV.nativeStop) window.SongArrTV.nativeStop();
        } else {
            audio.pause();
            audio.removeAttribute('src');
            audio.load();
        }
    }

    function getGreeting() {
        const hour = new Date().getHours();
        if (hour < 12) return 'Good morning';
        if (hour < 18) return 'Good afternoon';
        return 'Good evening';
    }

    function updateAccountBadge() {
        const btn = sidebar.querySelector('.account');
        if (!btn) return;
        const avatar = btn.querySelector('.account-avatar');
        const label = btn.querySelector('.account-label');
        const name = (account && (account.display_name || account.email)) || 'Account';
        const initial = name.trim().charAt(0).toUpperCase() || 'A';
        if (avatar) avatar.textContent = initial;
        if (label) label.textContent = name;
    }

    function extractTrackIdFromStream(stream) {
        const m = String(stream || '').match(/\/api\/v1\/stream\/local\/(\d+)/);
        return m ? m[1] : null;
    }

    function recordPlayed(track) {
        const id = track && extractTrackIdFromStream(track.stream);
        if (!id) return;
        recentlyPlayedIds = recentlyPlayedIds.filter(x => x !== id).concat([id]).slice(-60);
        if (data.recordPlexampPlay) data.recordPlexampPlay(track);
    }

    async function topUpRadio(force) {
        if (autoplayLoading || !integrations.localfiles) return 0;
        if (!force && (!autoplayEnabled || repeat === 'one')) return 0;
        const remaining = queue.length - position - 1;
        if (!force && remaining > 2) return 0;
        const owner = account;
        autoplayLoading = true;
        try {
            const res = await data.localRadio({
                genre: autoplayGenre,
                artist: autoplayArtist,
                exclude: recentlyPlayedIds,
                count: 10
            });
            if (account !== owner) return 0;
            const existing = new Set(queue.map(t => t.stream));
            const fresh = (res.tracks || []).filter(t => !existing.has(t.stream));
            const toAdd = fresh.length ? fresh : (res.tracks || []);
            if (toAdd.length) {
                autoplayLabel = res.label || autoplayLabel;
                queue.push(...toAdd);
                updateTransport();
                updateNowPlaying();
                savePlayback(true);
            }
            return toAdd.length;
        } catch {
            return 0;
        } finally {
            autoplayLoading = false;
        }
    }

    async function startRadio(genre, artist) {
        const owner = account;
        autoplayGenre = genre || null;
        autoplayArtist = artist || null;
        autoplayEnabled = true;
        autoplayLabel = genre ? (genre + ' Radio') : artist ? (artist + ' Radio') : 'All-Genre Radio';
        try {
            const res = await data.localRadio({
                genre: autoplayGenre,
                artist: autoplayArtist,
                exclude: recentlyPlayedIds,
                count: 14
            });
            if (account !== owner) return false;
            if (!res.tracks || !res.tracks.length) {
                notify('No playable tracks found for ' + autoplayLabel + '.');
                return false;
            }
            autoplayLabel = res.label || autoplayLabel;
            setQueue(res.tracks, 0, false, true);
            notify('Playing ' + autoplayLabel + ' (continuous)');
            openNowPlaying();
            return true;
        } catch (err) {
            if (account !== owner) return false;
            notify((err && err.message) || 'Could not start radio.');
            return false;
        }
    }

    function normalizeTitle(text) {
        return String(text || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    }

    const SUGGESTED_MIXES = [
        { id: 'time_travel', stationId: 'time_travel', name: 'Time Travel Radio', sub: 'Chronological journey across eras', theme: 't-violet' },
        { id: 'deep_cuts', stationId: 'deep_cuts', name: 'Deep Cuts Radio', sub: 'Unplayed & buried gems', theme: 't-emerald' },
        { id: 'random_album', stationId: 'random_album', name: 'Random Album Radio', sub: 'Complete albums front-to-back', theme: 't-amber' },
        { id: 'top_rated', stationId: 'top_rated', name: 'Top Rated Radio', sub: 'Your 4★+ favorites & neighbors', theme: 't-rose' },
        { id: 'hiphop', name: 'Hip-Hop & Rap', sub: 'Beats, bars & classics', terms: ['hip hop', 'rap', '2pac', 'jay-z', 'kanye', 'drake', 'kendrick', 'eminem', 'lil wayne'], theme: 't-indigo' },
        { id: 'pop', name: 'Pop Hits', sub: 'Chart toppers & hooks', terms: ['pop', 'taylor', 'weeknd', 'billie', 'dua lipa', 'adele', 'bieber', 'bruno'], theme: 't-rose' },
        { id: 'rock', name: 'Rock & Alt', sub: 'Guitars, anthems & riffs', terms: ['rock', 'alternative', 'metallica', 'nirvana', 'queen', 'linkin park', 'coldplay', 'goo goo'], theme: 't-amber' },
        { id: 'rnb', name: 'R&B & Soul', sub: 'Smooth vocals & grooves', terms: ['r&b', 'soul', 'usher', 'sza', 'frank ocean', 'beyonce', 'whitney', 'sam smith'], theme: 't-indigo' },
        { id: 'electronic', name: 'Electronic & Dance', sub: 'Synths, club & energy', terms: ['electronic', 'dance', 'house', 'edm', 'daft punk', 'calvin harris', 'justice', 'avicii'], theme: 't-sapphire' },
        { id: 'chill', name: 'Chill & Acoustic', sub: 'Laid-back & late night', terms: ['acoustic', 'chill', 'jazz', 'piano', 'indie', 'lana del rey', 'john mayer', 'norah'], theme: 't-emerald' },
        { id: 'country', name: 'Country Roads', sub: 'Modern & classic country', terms: ['country', 'shania', 'morgan wallen', 'luke combs', 'chris stapleton', 'johnny cash'], theme: 't-amber' }
    ];

    async function playGenreMix(trigger, mixDef) {
        if (trigger.disabled) return;
        const owner = account;
        trigger.disabled = true;
        const origSub = trigger.querySelector('small');
        const oldText = origSub ? origSub.textContent : '';
        if (origSub) origSub.textContent = 'Building mix…';
        try {
            let tracks;
            let shuffle = true;
            if (mixDef.stationId && data.plexampStation) {
                const st = await data.plexampStation(mixDef.stationId);
                tracks = st.tracks || [];
                shuffle = mixDef.stationId !== 'time_travel' && mixDef.stationId !== 'random_album';
            } else {
                tracks = await data.genreMix(mixDef.terms);
            }
            if (account !== owner) return;
            if (!tracks.length) {
                notify('No playable tracks found for ' + mixDef.name + '.');
                return;
            }
            setQueue(tracks, 0, shuffle);
            notify('Playing ' + mixDef.name + ' (' + tracks.length + ' tracks)');
            openNowPlaying();
        } catch (err) {
            if (account !== owner) return;
            notify(err.message || 'Could not build mix.');
        } finally {
            trigger.disabled = false;
            if (origSub) origSub.textContent = oldText;
        }
    }

    const MIX_THEMES = ['t-sapphire', 't-violet', 't-emerald', 't-rose', 't-amber', 't-indigo'];

    async function playSuggestionCard(trigger, card) {
        if (trigger.disabled) return;
        const owner = account;
        trigger.disabled = true;
        const origSub = trigger.querySelector('small');
        const oldText = origSub ? origSub.textContent : '';
        if (origSub) origSub.textContent = 'Building mix…';
        try {
            const tracks = await data.mix(card.kind || 'shuffle', undefined, {
                genre: card.genre,
                decade: card.decade,
                artist: card.artist_name
            });
            if (account !== owner) return;
            if (!tracks.length) {
                notify('No playable tracks found for ' + card.title + '.');
                return;
            }
            setQueue(tracks, 0, card.kind !== 'recent');
            notify('Playing ' + card.title + ' (' + tracks.length + ' tracks)');
            openNowPlaying();
        } catch (err) {
            if (account !== owner) return;
            if (err && err.status === 401) resetSession();
            else notify((err && err.message) || 'Could not build mix.');
        } finally {
            trigger.disabled = false;
            if (origSub) origSub.textContent = oldText;
        }
    }

    function suggestedMixesSection(headingText, limit, signal, version) {
        const host = element('div', 'mix-grid');
        const renderFallback = () => {
            host.textContent = '';
            SUGGESTED_MIXES.slice(0, limit || 6).forEach(mixDef => {
                const tile = button('', () => void playGenreMix(tile, mixDef), 'mix-tile ' + mixDef.theme);
                add(tile, element('strong', '', mixDef.name), element('small', '', mixDef.sub));
                host.appendChild(tile);
            });
        };
        const renderCards = (cards) => {
            host.textContent = '';
            cards.slice(0, limit || 6).forEach((card, i) => {
                const theme = MIX_THEMES[i % MIX_THEMES.length];
                const tile = button('', () => void playSuggestionCard(tile, card), 'mix-tile ' + theme);
                add(tile, element('strong', '', card.title || 'Mix'), element('small', '', card.subtitle || ''));
                host.appendChild(tile);
            });
        };
        if (cachedSuggestions && cachedSuggestions.length) {
            renderCards(cachedSuggestions);
        } else {
            renderFallback();
            void data.localSuggestions(signal).then(res => {
                if (version !== requestNumber) return;
                const cards = (res && Array.isArray(res.cards))
                    ? res.cards.filter(c => c && c.kind !== 'recent' && c.kind !== 'shuffle')
                    : [];
                if (cards.length) {
                    cachedSuggestions = cards;
                    renderCards(cards);
                }
            }).catch(() => {});
        }
        return section(headingText || 'Made from your library', host);
    }
    let lastPlaybackSave = 0;
    let noticeTimer;
    let pairingTimer;
    let pairingNumber = 0;

    function element(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text) node.textContent = text;
        return node;
    }

    function add(parent, ...children) {
        children.filter(Boolean).forEach(child => parent.appendChild(child));
        return parent;
    }

    function button(label, action, className) {
        const node = element('button', className || 'secondary', label);
        node.type = 'button';
        node.addEventListener('click', action);
        return node;
    }

    function sizedCoverUrl(url, priority) {
        if (!url || priority) return url;
        if (url.startsWith('/api/v1/covers/')) {
            if (/[?&]size=/.test(url)) return url.replace(/([?&]size=)[^&]+/, '$1250');
            return url + (url.includes('?') ? '&' : '?') + 'size=250';
        }
        return url;
    }

    function imageSlot(slot, url, priority) {
        slot.textContent = '';
        if (!url) {
            slot.textContent = '♪';
            return slot;
        }
        const image = element('img');
        image.alt = '';
        image.decoding = 'async';
        if (!priority) {
            image.loading = 'lazy';
            image.width = 200;
            image.height = 200;
        }
        image.addEventListener('error', () => {
            if (image.parentElement === slot) slot.textContent = '♪';
        });
        image.src = sizedCoverUrl(url, priority);
        return add(slot, image);
    }

    function notify(message) {
        window.clearTimeout(noticeTimer);
        alert.textContent = message;
        alert.hidden = false;
        noticeTimer = window.setTimeout(() => { alert.hidden = true; }, 4200);
    }

    function title(name, ...actions) {
        return add(element('header', 'heading'), element('h1', '', name),
            actions.length ? add(element('div', 'actions'), ...actions) : null);
    }

    function section(name, contents) {
        return add(element('section', 'section'), element('h2', '', name), contents);
    }

    function focusView() {
        const saved = activeView.focus;
        const restored = saved && Array.from(screen.querySelectorAll('[data-restore]')).find(node => node.dataset.restore === saved);
        const target = restored || screen.querySelector('[data-initial]') || screen.querySelector('.primary, .album-card, .artist-card, .song-row, button.track-row, .mix-card');
        window.scrollTo(0, restored ? activeView.scroll : 0);
        if (!target) return;
        target.focus({ preventScroll: true });
        const bounds = target.getBoundingClientRect();
        const bottom = player.hidden || activeView.nowPlaying ? window.innerHeight : player.getBoundingClientRect().top;
        if (bounds.top < 0 || bounds.bottom > bottom) {
            target.scrollIntoView({ block: 'center', inline: 'nearest' });
        }
    }

    function shell(visible) {
        document.body.classList.toggle('signed-in', visible);
        sidebar.hidden = !visible;
    }

    function welcome(name, detail, ...actions) {
        screen.textContent = '';
        screen.setAttribute('aria-busy', 'false');
        const content = add(element('div', 'welcome'), element('h1', '', name), element('p', '', detail));
        const row = add(element('div', 'actions'), ...actions);
        add(screen, add(content, row));
        if (row.firstElementChild) row.firstElementChild.focus();
        return content;
    }

    function cancelViewRequest() {
        if (requestController) requestController.abort();
        window.clearTimeout(trendingRefreshTimer);
        trendingRefreshTimer = null;
        requestNumber++;
    }

    function stopPairing() {
        window.clearTimeout(pairingTimer);
        pairingNumber++;
    }

    async function signInFromPhone(trigger) {
        trigger.disabled = true;
        stopPairing();
        authScreen = 'phone';
        const ticket = pairingNumber;
        try {
            const pair = await data.request('/auth/player/start', undefined, {});
            if (ticket !== pairingNumber) return;
            const cancel = button('Back', showSignIn);
            const content = welcome('Approve on your phone',
                'Open this address on a phone or computer. Sign in and approve the matching code.',
                cancel);
            const formattedCode = pair.code && pair.code.length >= 8
                ? pair.code.slice(0, Math.floor(pair.code.length / 2)) + ' ' + pair.code.slice(Math.floor(pair.code.length / 2))
                : pair.code;
            const code = element('code', '', formattedCode);
            const address = element('p', 'address', location.origin + '/auth/link?code=' + pair.code);
            const status = element('p', '', 'Waiting for approval…');
            status.setAttribute('role', 'status');
            content.insertBefore(code, cancel.parentElement);
            content.insertBefore(address, cancel.parentElement);
            content.insertBefore(status, cancel.parentElement);
            const expires = Date.now() + pair.expires_in * 1000;

            function remainingLabel() {
                const secs = Math.max(0, Math.ceil((expires - Date.now()) / 1000));
                return 'Waiting for approval… (' + formatTime(secs) + ' left)';
            }
            status.textContent = remainingLabel();

            async function poll() {
                if (ticket !== pairingNumber) return;
                try {
                    const result = await data.request('/auth/player/redeem', undefined, { code: pair.secret });
                    if (ticket !== pairingNumber) return;
                    if (result.user) {
                        await boot(result.user);
                        return;
                    }
                    status.textContent = remainingLabel();
                } catch (error) {
                    if (ticket !== pairingNumber) return;
                    if (error.status === 410) {
                        showSignIn('The sign-in code expired. Start again to get a new code.');
                        return;
                    }
                    status.textContent = 'Waiting for the server…';
                }
                if (Date.now() >= expires) {
                    showSignIn('The sign-in code expired. Start again to get a new code.');
                } else {
                    pairingTimer = window.setTimeout(poll, 2500);
                }
            }
            pairingTimer = window.setTimeout(poll, 2500);
        } catch (error) {
            if (ticket === pairingNumber) showSignIn(error.message);
        }
    }

    function showSignIn(message) {
        cancelViewRequest();
        stopPairing();
        authScreen = 'chooser';
        shell(false);
        const phone = button('Sign in with your phone', () => void signInFromPhone(phone), 'primary');
        welcome('Sign in to SongArr', message || 'Connect this TV to your SongArr account.',
            phone, button('Use email and password', showPassword));
    }

    function showPassword() {
        stopPairing();
        authScreen = 'password';
        const content = welcome('Sign in to SongArr', 'Enter your SongArr account details.');
        const form = element('form', 'password-form');
        const email = element('input');
        email.type = 'email';
        email.placeholder = 'Email';
        email.autocomplete = 'username';
        email.setAttribute('aria-label', 'Email');
        email.required = true;
        const password = element('input');
        password.type = 'password';
        password.placeholder = 'Password';
        password.autocomplete = 'current-password';
        password.setAttribute('aria-label', 'Password');
        password.required = true;
        const submit = element('button', 'primary', 'Sign in');
        const status = element('p');
        status.setAttribute('role', 'status');
        add(form, email, password, add(element('div', 'actions'), submit, button('Back', showSignIn)), status);
        content.appendChild(form);
        email.focus();
        form.addEventListener('submit', async event => {
            event.preventDefault();
            submit.disabled = true;
            status.textContent = 'Signing in…';
            try {
                const result = await data.request('/auth/login', undefined, { email: email.value, password: password.value });
                await boot(result.user);
            } catch (error) {
                status.textContent = error.message;
                submit.disabled = false;
                submit.focus();
            }
        });
    }

    async function boot(signedInUser) {
        stopPairing();
        try {
            account = signedInUser || await data.request('/auth/me');
            if (window.SongArrTV && window.SongArrTV.flushCookies) {
                try { window.SongArrTV.flushCookies(); } catch {}
            }
            authScreen = 'chooser';
            listening = window.songarrListening.open(account.id);
            integrations = await data.request('/home/integration-status') || {};
            sourceList = data.sources(integrations);
            source = sourceList[0];
            updateAccountBadge();
            shell(true);
            const initialTab = location.hash.slice(1);
            go(labels[initialTab] ? initialTab : 'home', true);
            if (initialTab === 'nowPlaying') openNowPlaying();
        } catch (error) {
            if (error.status === 401) {
                const setup = await data.request('/auth/setup/status').catch(() => null);
                if (setup && setup.required) {
                    authScreen = 'chooser';
                    welcome('Set up your server', 'Complete SongArr setup in your web browser.',
                        button('Check again', () => void boot(), 'primary'));
                } else {
                    showSignIn();
                }
            } else {
                authScreen = 'chooser';
                const detail = (error && error.message ? error.message + ' — ' : '') + location.origin;
                const actions = [button('Retry', () => void boot(), 'primary')];
                if (window.SongArrTV && window.SongArrTV.openServerDialog) {
                    actions.push(button('Change Server', () => window.SongArrTV.openServerDialog(), 'secondary'));
                }
                welcome('Could not reach SongArr', detail, ...actions);
            }
        }
    }

    function openTab(tab) {
        if (tab === 'nowPlaying') return openNowPlaying();
        if (!labels[tab]) return;
        if (activeView.tab === tab && !activeView.detail && !activeView.artistDetail && !activeView.queue && !activeView.nowPlaying && !activeView.settings) return;
        go(tab, true);
    }

    function go(tab, restore = false) {
        if (activeView === libraryView) libraryView.scroll = window.scrollY;
        views.length = 0;
        activeView = tab === 'library' ? libraryView : { tab, page: 0 };
        draw(restore || (tab === 'library' && Boolean(libraryView.focus || libraryView.scroll)));
    }

    function pushView(next) {
        const focused = document.activeElement;
        activeView.focus = focused && focused.dataset.restore;
        activeView.scroll = window.scrollY;
        views.push(activeView);
        activeView = Object.assign({ tab: activeView.tab, page: 0 }, next);
        draw(true);
    }

    function back() {
        const active = document.activeElement;
        if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA') && active.type !== 'range') {
            active.blur();
            if (window.SongArrTV && window.SongArrTV.setTextInputActive) {
                window.SongArrTV.setTextInputActive(false);
            }
            return true;
        }
        if (!account) {
            if (authScreen === 'phone' || authScreen === 'password') {
                showSignIn();
                return true;
            }
            return false;
        }
        if (!views.length) {
            if (activeView.tab === 'home') return false;
            go('home', true);
            return true;
        }
        activeView = views.pop();
        draw(true);
        return true;
    }

    function resetSession(message) {
        cancelViewRequest();
        albumCache.clear();
        trackCache.clear();
        discoverCache = null;
        playlistsCache = null;
        requested.clear();
        recentlyPlayedIds = [];
        cachedLocalGenres = [];
        cachedSuggestions = null;
        autoplayGenre = null;
        autoplayArtist = null;
        autoplayLabel = 'All-Genre Radio';
        autoplayLoading = false;
        libraryView = newLibraryView();
        clearPlayer();
        listening = null;
        account = null;
        document.body.classList.remove('full-player');
        showSignIn(message || 'Your session ended. Sign in to continue.');
    }

    async function draw(restore) {
        cancelViewRequest();
        const version = requestNumber;
        requestController = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const signal = requestController ? requestController.signal : undefined;
        const view = activeView;
        document.body.classList.toggle('full-player', Boolean(view.nowPlaying));
        sidebar.querySelectorAll('[data-tab]').forEach(item => {
            if (item.dataset.tab === view.tab) item.setAttribute('aria-current', 'page');
            else item.removeAttribute('aria-current');
        });

        screen.textContent = '';
        screen.setAttribute('aria-busy', 'true');
        const status = element('p', 'muted', 'Loading…');
        status.setAttribute('role', 'status');
        add(screen, title(view.detail ? view.detail.title
            : view.artistDetail ? view.artistDetail.name
            : view.nowPlaying ? 'Now Playing' : view.queue ? 'Play queue' : view.settings ? 'Account' : labels[view.tab]), status);
        window.scrollTo(0, 0);
        try {
            let contents;
            if (view.detail) contents = await collection(view, signal);
            else if (view.artistDetail) contents = await artistDetailView(view, signal);
            else if (view.queue) contents = playQueueView();
            else if (view.nowPlaying) contents = nowPlayingView();
            else if (view.tab === 'home' && !view.settings) contents = homeView(view, signal, version);
            else if (view.tab === 'discover') contents = await discoverView(signal);
            else if (view.settings) contents = accountView();
            else if (view.tab === 'library') contents = library(view, signal, restore, version);
            else if (view.tab === 'playlists') contents = await playlists(signal);
            else if (view.tab === 'requests') contents = await requests(view, signal);
            else contents = searchView(view);
            if (version !== requestNumber) return;
            screen.textContent = '';
            screen.appendChild(contents);
            if (view.nowPlaying) {
                updateNowPlaying();
                updateTime();
            }
            if (restore && (view !== libraryView || (view.focus && !view.focus.startsWith('item-') && !view.focus.startsWith('artist-') && !view.focus.startsWith('song-')))) focusView();
        } catch (error) {
            if (version !== requestNumber || error.name === 'AbortError') return;
            if (error.status === 401) {
                resetSession();
                return;
            }
            status.textContent = error.message;
            screen.appendChild(add(element('div', 'actions'), button('Retry', () => draw(true), 'primary')));
        } finally {
            if (version === requestNumber) screen.setAttribute('aria-busy', 'false');
        }
    }

    function albumGrid(items, onSelect, libraryCards) {
        const grid = element('div', libraryCards ? 'albums library-grid' : 'albums');
        items.forEach(item => {
            const card = document.getElementById('album-card').content.firstElementChild.cloneNode(true);
            const art = card.querySelector('.album-cover');
            imageSlot(art, item.image, false);
            card.querySelector('.album-title').textContent = item.title;
            card.querySelector('.artist').textContent = libraryCards
                ? [item.artist, item.year].filter(Boolean).join(' · ')
                : item.artist || (item.count === undefined ? '' : item.count + ' tracks');
            card.dataset.restore = 'item-' + item.id;
            if (libraryCards && grid.childElementCount === 0) card.dataset.initial = '';
            card.addEventListener('click', () => onSelect(item));
            grid.appendChild(card);
        });
        return grid;
    }

    function changePage(view, page) {
        view.page = page;
        view.focus = null;
        view.scroll = 0;
        draw(true);
    }

    async function shuffle(trigger, mode = 'shuffle', reveal = false) {
        const owner = account;
        trigger.disabled = true;
        try {
            const tracks = await data.mix(mode);
            if (account !== owner) return;
            if (tracks.length) {
                setQueue(tracks, 0, mode === 'shuffle');
                if (reveal) openNowPlaying();
            } else notify('No playable tracks are available.');
        } catch (error) {
            if (error.status === 401) resetSession();
            else notify(error.message);
        } finally {
            trigger.disabled = false;
        }
    }

    function libraryHeading() {
        const actions = [];
        if (sourceList.length > 1) {
            const pills = element('div', 'library-orders');
            pills.setAttribute('role', 'group');
            pills.setAttribute('aria-label', 'Music source');
            sourceList.forEach(item => {
                const pill = button(item[1], () => {
                    if (source && source[0] === item[0]) return;
                    source = item;
                    libraryView = newLibraryView();
                    go('library', true);
                }, 'secondary');
                pill.setAttribute('aria-pressed', String(Boolean(source && source[0] === item[0])));
                pills.appendChild(pill);
            });
            actions.push(pills);
        }
        if (source && source[0] === 'local') {
            const shuffleButton = button('Shuffle library', () => void shuffle(shuffleButton));
            actions.push(shuffleButton);
        }
        return title('Library', ...actions);
    }

    function updateLibrary(view, changes, focus) {
        Object.assign(view, changes, { page: 0, focus, scroll: 0 });
        draw(true);
    }

    function libraryToolbar(view) {
        const toolbar = element('div', 'library-toolbar');
        if (source[0] === 'local') {
            const tabs = element('div', 'library-orders');
            tabs.setAttribute('role', 'tablist');
            tabs.setAttribute('aria-label', 'Browse library by');
            [['albums', 'Albums'], ['artists', 'Artists'], ['songs', 'Songs']].forEach(([mode, label]) => {
                const tabBtn = button(label, () => {
                    if ((view.browse || 'albums') !== mode) updateLibrary(view, { browse: mode, query: '' }, 'browse-' + mode);
                }, 'secondary');
                tabBtn.dataset.restore = 'browse-' + mode;
                tabBtn.setAttribute('aria-pressed', String((view.browse || 'albums') === mode));
                tabs.appendChild(tabBtn);
            });
            add(toolbar, tabs);
        }
        const browse = view.browse || 'albums';
        if (browse === 'albums') {
            const orders = element('div', 'library-orders');
            orders.setAttribute('role', 'group');
            orders.setAttribute('aria-label', 'Sort albums');
            libraryOrders.forEach(([order, name]) => {
                const option = button(name, () => {
                    if (view.order !== order) updateLibrary(view, { order }, 'sort-' + order);
                }, 'secondary');
                option.dataset.restore = 'sort-' + order;
                option.setAttribute('aria-pressed', String(view.order === order));
                orders.appendChild(option);
            });
            add(toolbar, orders);
        } else if (source[0] === 'local' && browse === 'artists') {
            const orders = element('div', 'library-orders');
            orders.setAttribute('role', 'group');
            orders.setAttribute('aria-label', 'Sort artists');
            artistOrders.forEach(([order, name]) => {
                const option = button(name, () => {
                    if ((view.artistOrder || 'name') !== order) updateLibrary(view, { artistOrder: order }, 'sort-artist-' + order);
                }, 'secondary');
                option.dataset.restore = 'sort-artist-' + order;
                option.setAttribute('aria-pressed', String((view.artistOrder || 'name') === order));
                orders.appendChild(option);
            });
            add(toolbar, orders);
        } else if (source[0] === 'local' && browse === 'songs') {
            const orders = element('div', 'library-orders');
            orders.setAttribute('role', 'group');
            orders.setAttribute('aria-label', 'Sort songs');
            songOrders.forEach(([order, name]) => {
                const option = button(name, () => {
                    if ((view.songOrder || 'title') !== order) updateLibrary(view, { songOrder: order }, 'sort-song-' + order);
                }, 'secondary');
                option.dataset.restore = 'sort-song-' + order;
                option.setAttribute('aria-pressed', String((view.songOrder || 'title') === order));
                orders.appendChild(option);
            });
            add(toolbar, orders);
        }
        if (source[0] !== 'local') return toolbar;
        const form = element('form', 'library-filter');
        form.setAttribute('role', 'search');
        form.setAttribute('aria-label', 'Filter your library');
        const input = element('input');
        input.type = 'search';
        input.placeholder = 'Search songs, artists, or albums…';
        input.value = view.query;
        input.maxLength = 120;
        input.setAttribute('aria-label', 'Search songs, artists, or albums');
        input.dataset.restore = 'library-filter';
        const submit = element('button', 'secondary', 'Find');
        submit.type = 'submit';
        form.addEventListener('submit', event => {
            event.preventDefault();
            const query = input.value.trim();
            if (view.query !== query) updateLibrary(view, { query }, 'library-filter');
        });
        add(form, input, submit, view.query
            ? button('Clear', () => updateLibrary(view, { query: '' }, 'library-filter')) : null);
        return add(toolbar, form);
    }

    async function artistDetailView(view, signal) {
        const ar = view.artistDetail;
        const localSource = ['local', 'Local music', 'localfiles', 'lidarr_album_id'];
        const res = await data.albums(localSource, { page: 0, order: 'year', query: ar.name }, signal);
        const albumsList = (res.rows || []).filter(al =>
            (ar.album_ids && ar.album_ids.includes(al.id)) ||
            (al.artist || '').toLowerCase() === (ar.name || '').toLowerCase()
        );
        const playAllBtn = button('Play all', async () => {
            try {
                const groups = await Promise.all(albumsList.slice(0, 6).map(al => albumTracksFor(al).catch(() => [])));
                const combined = groups.reduce((acc, g) => acc.concat(g), []);
                if (combined.length) { setQueue(combined, 0, false); openNowPlaying(); }
                else notify('No playable tracks found.');
            } catch (e) { notify(e.message || 'Could not play artist.'); }
        }, 'primary');
        const shuffleBtn = button('Shuffle', async () => {
            try {
                const groups = await Promise.all(albumsList.slice(0, 6).map(al => albumTracksFor(al).catch(() => [])));
                const combined = groups.reduce((acc, g) => acc.concat(g), []);
                if (combined.length) { setQueue(combined, 0, true); openNowPlaying(); }
            } catch (e) { notify(e.message || 'Could not shuffle artist.'); }
        }, 'secondary');
        const radioBtn = button('Artist Radio', () => void startRadio(null, ar.name), 'secondary');
        const head = title(ar.name, playAllBtn, shuffleBtn, radioBtn, button('Back', back, 'secondary'));
        const meta = element('p', 'muted',
            (ar.album_count || albumsList.length) + ' albums · ' + (ar.track_count || 0) + ' tracks' +
            (ar.genres && ar.genres.length ? ' · ' + ar.genres.slice(0, 3).join(', ') : ''));
        const body = albumsList.length
            ? section('Albums', albumGrid(albumsList, item => pushView({ detail: item }), true))
            : element('p', 'library-empty', 'No local albums found for this artist.');
        return add(element('div'), head, meta, body);
    }

    function artistCard(ar) {
        const card = button('', () => pushView({ artistDetail: ar }), 'artist-card');
        card.dataset.restore = 'artist-' + (ar.id || ar.name || '');
        const avatar = element('span', 'artist-avatar');
        if (ar.cover_url) imageSlot(avatar, ar.cover_url, false);
        else avatar.textContent = (ar.name || '?').slice(0, 1).toUpperCase();
        const name = element('strong', '', ar.name || 'Unknown');
        const sub = element('small', '', (ar.album_count || 1) + ' albums · ' + (ar.track_count || 0) + ' tracks');
        const chip = ar.genres && ar.genres.length ? element('span', 'genre-chip', ar.genres[0]) : null;
        return add(card, avatar, name, sub, chip);
    }

    function songRow(song, onSelect) {
        const btn = button('', onSelect, 'song-row');
        btn.dataset.restore = 'song-' + (song.track_file_id || song.id || ((song.lidarr_album_id || '') + ':' + (song.title || '')));
        const thumb = element('span', 'song-thumb');
        if (song.cover_url) imageSlot(thumb, song.cover_url, false);
        else thumb.textContent = '♪';
        const info = add(
            element('span', 'track-info'),
            element('strong', '', song.title || 'Untitled'),
            element('small', '', [song.artist_name, song.album_name].filter(Boolean).join(' · '))
        );
        const badge = element('span', 'song-badge', song.format ? song.format.toUpperCase() : 'PLAY');
        return add(btn, thumb, info, badge);
    }

    async function playLocalSong(song, mode) {
        if (!song || !song.lidarr_album_id) {
            notify('Could not locate album files for this song.');
            return;
        }
        try {
            const al = { id: song.lidarr_album_id, source: 'local', title: song.album_name || '', artist: song.artist_name || '', image: song.cover_url };
            const tracks = await albumTracksFor(al);
            if (!tracks.length) { notify('No playable tracks found.'); return; }
            let idx = -1;
            const wantStream = song.stream || (song.track_file_id != null ? '/api/v1/stream/local/' + encodeURIComponent(song.track_file_id) : '');
            if (wantStream) {
                idx = tracks.findIndex(t => t.stream === wantStream);
            }
            if (idx < 0 && song.track_file_id != null) {
                const wantId = String(song.track_file_id);
                idx = tracks.findIndex(t => extractTrackIdFromStream(t.stream) === wantId);
            }
            if (idx < 0) {
                const want = normalizeTitle(song.title);
                if (want) {
                    idx = tracks.findIndex(t => normalizeTitle(t.title) === want);
                    if (idx < 0) {
                        idx = tracks.findIndex(t => {
                            const norm = normalizeTitle(t.title);
                            return Boolean(norm) && (norm.includes(want) || want.includes(norm));
                        });
                    }
                }
            }
            idx = Math.max(0, idx);
            if (mode === 'queue') appendToQueue([tracks[idx]], false);
            else if (mode === 'next') appendToQueue([tracks[idx]], true);
            else { setQueue(tracks, idx); openNowPlaying(); }
        } catch (e) {
            notify((e && e.message) || 'Could not play song.');
        }
    }

    function library(view, signal, restore, version) {
        const content = add(element('div'), libraryHeading());
        if (!source) return add(content, element('p', '', 'Connect a music library in SongArr Web to listen here.'));

        if (source[0] === 'local') {
            const quickBar = element('div', 'library-quick-bar');
            const radioBtn = button('Endless All-Genre Radio', () => void startRadio(null, null), 'primary');
            const recentBtn = button('Play new arrivals', () => void shuffle(recentBtn, 'recent', true), 'secondary');
            const favBtn = (listening && listening.favorites.length)
                ? button('Play favorites (' + listening.favorites.length + ')', () => {
                    const favs = listening.favorites.slice();
                    setQueue(favs, 0, true);
                    openNowPlaying();
                }, 'secondary')
                : null;
            add(content, add(quickBar, radioBtn, recentBtn, favBtn));
        }

        const results = element('div', 'library-results');
        const browseMode = (source[0] === 'local' && view.browse) || 'albums';
        const status = element('p', 'library-count', view.query ? 'Searching library…' : 'Loading ' + browseMode + '…');
        status.setAttribute('role', 'status');
        results.setAttribute('aria-busy', 'true');
        add(content, libraryToolbar(view));

        // Genre Radio pills strip from real library genres
        if (source[0] === 'local' && !view.query && view.page === 0) {
            const genreHost = element('div', 'genre-strip');
            const renderGenrePills = (list) => {
                genreHost.textContent = '';
                if (!list || !list.length) return;
                const allBtn = button('All genres', () => {
                    if (view.genre) updateLibrary(view, { genre: '' });
                }, 'secondary');
                allBtn.setAttribute('aria-pressed', String(!view.genre));
                genreHost.appendChild(allBtn);
                list.slice(0, 14).forEach(g => {
                    const gBtn = button(g.name, () => {
                        updateLibrary(view, { genre: view.genre === g.name ? '' : g.name });
                    }, 'secondary');
                    gBtn.setAttribute('aria-pressed', String(view.genre === g.name));
                    genreHost.appendChild(gBtn);
                });
                if (view.genre) {
                    const playGenreRadioBtn = button('▶ ' + view.genre + ' Radio', () => void startRadio(view.genre, null), 'primary');
                    genreHost.appendChild(playGenreRadioBtn);
                }
            };
            if (cachedLocalGenres.length) renderGenrePills(cachedLocalGenres);
            else void data.localGenres(20, signal).then(list => {
                cachedLocalGenres = list || [];
                if (version === requestNumber) renderGenrePills(cachedLocalGenres);
            }).catch(() => {});
            add(content, genreHost);
        }

        add(content, add(results, status));

        // Unified Songs + Artists + Albums search when typing a query in Local Library
        if (source[0] === 'local' && view.query) {
            void data.localSearch(view.query, signal).then(found => {
                if (version !== requestNumber) return;
                const songCount = (found.songs || []).length;
                const artistCount = (found.artists || []).length;
                const albumCount = (found.albums || []).length;
                const totalHits = songCount + artistCount + albumCount;
                status.textContent = totalHits
                    ? totalHits + ' matches for “' + view.query + '” (' + songCount + ' songs · ' + artistCount + ' artists · ' + albumCount + ' albums)'
                    : 'No songs, artists, or albums matched “' + view.query + '”.';
                if (songCount) {
                    const songList = element('div', 'track-list');
                    found.songs.slice(0, 12).forEach(song => {
                        add(songList, songRow(song, () => void playLocalSong(song, 'play')));
                    });
                    add(results, section('Songs', songList));
                }
                if (artistCount) {
                    const artistGrid = element('div', 'artist-grid');
                    found.artists.slice(0, 10).forEach(ar => artistGrid.appendChild(artistCard(ar)));
                    add(results, section('Artists', artistGrid));
                }
                if (albumCount) {
                    add(results, section('Albums', albumGrid(found.albums, item => pushView({ detail: item }), true)));
                }
                if (restore) focusView();
            }).catch(error => {
                if (version !== requestNumber || error.name === 'AbortError') return;
                if (error.status === 401) resetSession();
                else {
                    status.textContent = error.message;
                    add(results, button('Retry', () => draw(true), 'primary'));
                }
            }).finally(() => results.setAttribute('aria-busy', 'false'));
            return content;
        }

        // Artists browse mode
        if (source[0] === 'local' && browseMode === 'artists') {
            void data.localArtists(view, signal).then(result => {
                if (version !== requestNumber) return;
                status.textContent = result.total.toLocaleString() + ' artists' + (view.genre ? ' in ' + view.genre : '');
                if (result.rows.length) {
                    const grid = element('div', 'artist-grid');
                    result.rows.forEach((ar, i) => {
                        const card = artistCard(ar);
                        if (i === 0) card.dataset.initial = '';
                        grid.appendChild(card);
                    });
                    add(results, grid);
                } else {
                    add(results, element('p', 'library-empty', 'No artists found.'));
                }
                if (result.pages > 1) {
                    const controls = element('nav', 'actions library-pager');
                    add(controls,
                        view.page ? button('Previous page', () => changePage(view, view.page - 1)) : null,
                        element('p', 'muted', 'Page ' + (view.page + 1) + ' of ' + result.pages),
                        view.page + 1 < result.pages ? button('Next page', () => changePage(view, view.page + 1)) : null);
                    add(results, controls);
                }
                if (restore && (!view.focus || view.focus.startsWith('artist-'))) focusView();
            }).catch(error => {
                if (version !== requestNumber || error.name === 'AbortError') return;
                if (error.status === 401) resetSession();
                else {
                    status.textContent = error.message;
                    add(results, button('Retry', () => draw(true), 'primary'));
                }
            }).finally(() => results.setAttribute('aria-busy', 'false'));
            return content;
        }

        // Songs browse mode
        if (source[0] === 'local' && browseMode === 'songs') {
            void data.localSongs(view, signal).then(result => {
                if (version !== requestNumber) return;
                status.textContent = result.total.toLocaleString() + ' songs' + (view.genre ? ' in ' + view.genre : '');
                if (result.rows.length) {
                    const list = element('div', 'track-list');
                    result.rows.forEach((song, i) => {
                        const rowNode = songRow(song, () => void playLocalSong(song, 'play'));
                        if (i === 0) rowNode.dataset.initial = '';
                        add(list, rowNode);
                    });
                    add(results, list);
                } else {
                    add(results, element('p', 'library-empty', 'No songs found.'));
                }
                if (result.pages > 1) {
                    const controls = element('nav', 'actions library-pager');
                    add(controls,
                        view.page ? button('Previous page', () => changePage(view, view.page - 1)) : null,
                        element('p', 'muted', 'Page ' + (view.page + 1) + ' of ' + result.pages),
                        view.page + 1 < result.pages ? button('Next page', () => changePage(view, view.page + 1)) : null);
                    add(results, controls);
                }
                if (restore && (!view.focus || view.focus.startsWith('song-'))) focusView();
            }).catch(error => {
                if (version !== requestNumber || error.name === 'AbortError') return;
                if (error.status === 401) resetSession();
                else {
                    status.textContent = error.message;
                    add(results, button('Retry', () => draw(true), 'primary'));
                }
            }).finally(() => results.setAttribute('aria-busy', 'false'));
            return content;
        }

        void loadAlbums(source, view, signal, version).then(result => {
            if (!result || version !== requestNumber) return;
            if (view.page >= result.pages) {
                changePage(view, result.pages - 1);
                return;
            }
            status.textContent = result.total === 1 ? '1 album' : result.total.toLocaleString() + ' albums';
            if (view.query) status.textContent += ' matching “' + view.query + '”';
            if (result.rows.length) {
                add(results, albumGrid(result.rows, item => pushView({ detail: item }), true));
            } else {
                add(results, element('p', 'library-empty', view.query
                    ? 'No albums found. Try another album or artist name.'
                    : 'No albums are available in this library.'));
            }
            if (result.pages > 1) {
                const controls = element('nav', 'actions library-pager');
                controls.setAttribute('aria-label', 'Album pages');
                add(controls,
                    view.page ? button('Previous page', () => changePage(view, view.page - 1)) : null,
                    element('p', 'muted', 'Page ' + (view.page + 1) + ' of ' + result.pages),
                    view.page + 1 < result.pages ? button('Next page', () => changePage(view, view.page + 1)) : null);
                add(results, controls);
            }
            if (restore && (!view.focus || view.focus.startsWith('item-'))) focusView();
        }).catch(error => {
            if (version !== requestNumber || error.name === 'AbortError') return;
            if (error.status === 401) {
                resetSession();
                return;
            }
            status.textContent = error.message;
            add(results, button('Retry', () => draw(true), 'primary'));
        }).finally(() => results.setAttribute('aria-busy', 'false'));
        return content;
    }

    async function loadAlbums(activeSource, view, signal, version) {
        const cacheKey = JSON.stringify([activeSource[0], view.order, view.genre || '', view.query, view.page]);
        const cached = albumCache.get(cacheKey);
        if (cached && Date.now() - cached.fetchedAt < 60000) return cached.result;
        const result = await data.albums(activeSource, view, signal);
        if (version !== requestNumber) return null;
        albumCache.delete(cacheKey);
        if (albumCache.size >= 8) albumCache.delete(albumCache.keys().next().value);
        albumCache.set(cacheKey, { result, fetchedAt: Date.now() });
        return result;
    }

    function pager(view, more) {
        if (!view.page && !more) return null;
        return add(element('div', 'actions'),
            view.page ? button('Previous page', () => changePage(view, view.page - 1)) : null,
            more ? button('Next page', () => changePage(view, view.page + 1)) : null);
    }

    async function albumTracksFor(album, signal) {
        const key = album.source + ':' + album.id;
        if (trackCache.has(key)) return trackCache.get(key);
        const tracks = await data.tracks(album, signal);
        if (trackCache.size >= 12) trackCache.delete(trackCache.keys().next().value);
        trackCache.set(key, tracks);
        return tracks;
    }

    async function handleDiscoverAlbum(item) {
        if (!item) return;
        if (item.in_library && item.mbid) {
            try {
                const match = await data.localAlbumMatch(item.mbid);
                if (match && match.found && match.lidarr_album_id) {
                    pushView({
                        detail: {
                            id: match.lidarr_album_id,
                            source: 'local',
                            title: item.name || '',
                            artist: item.artist_name || '',
                            image: item.image_url
                        }
                    });
                    return;
                }
            } catch {}
        }
        if (!item.mbid) {
            notify('No MusicBrainz ID available for this album.');
            return;
        }
        if (requested.has(item.mbid) || item.requested) {
            notify('Already requested: ' + (item.name || 'Album'));
            return;
        }
        try {
            await data.requestAlbum(item);
            requested.add(item.mbid);
            notify('Requested ' + (item.name || 'album') + '!');
        } catch (err) {
            if (err && err.status === 401) resetSession();
            else notify((err && err.message) || 'Could not request album.');
        }
    }

    async function discoverView(signal) {
        const content = add(element('div'), title('Discover', button('Refresh', () => { discoverCache = null; draw(true); })));
        let res;
        if (discoverCache && Date.now() - discoverCache.fetchedAt < 120000) {
            res = discoverCache.data;
        } else {
            res = await data.discover(signal);
            discoverCache = { data: res, fetchedAt: Date.now() };
        }
        const rawSections = [
            res.fresh_releases,
            res.discover_picks,
            res.globally_trending,
            res.popular_in_your_genres,
            res.missing_essentials,
            res.rediscover,
            res.lastfm_weekly_album_chart
        ].filter(s => s && Array.isArray(s.items) && s.items.length);

        if (!rawSections.length) {
            return add(content, element('p', 'library-empty', 'No Discover recommendations available yet. Connect ListenBrainz or Last.fm in SongArr Web Settings.'));
        }

        let initialMarked = false;
        rawSections.forEach(sec => {
            const albums = sec.items
                .filter(it => it && it.name)
                .slice(0, 10)
                .map(it => ({
                    id: it.mbid || it.name,
                    mbid: it.mbid,
                    title: it.name,
                    artist: [it.artist_name, it.in_library ? 'In library' : (it.requested || requested.has(it.mbid) ? 'Requested' : 'Request')].filter(Boolean).join(' · '),
                    image: it.image_url || (it.mbid ? '/api/v1/covers/release-group/' + encodeURIComponent(it.mbid) + '?size=250' : ''),
                    raw: it
                }));
            if (!albums.length) return;
            const grid = albumGrid(albums, card => void handleDiscoverAlbum(card.raw));
            if (!initialMarked && grid.firstElementChild) {
                grid.firstElementChild.dataset.initial = '';
                initialMarked = true;
            }
            add(content, section(sec.title || 'Recommended', grid));
        });
        return content;
    }

    async function playlists(signal) {
        let result;
        if (playlistsCache && Date.now() - playlistsCache.fetchedAt < 60000) {
            result = playlistsCache.data;
        } else {
            result = await data.request('/playlists', signal);
            playlistsCache = { data: result, fetchedAt: Date.now() };
        }
        const content = add(element('div'), title('Playlists', button('Refresh', () => { playlistsCache = null; draw(true); })));
        const items = result.playlists.map(row => ({
            id: row.id, title: row.name, image: row.custom_cover_url || (row.cover_urls && row.cover_urls[0]), count: row.track_count, isPlaylist: true
        }));
        return add(content, items.length
            ? albumGrid(items, item => pushView({ detail: item }))
            : element('p', '', 'Playlists you save in SongArr appear here.'));
    }

    async function collection(view, signal) {
        const album = view.detail;
        const tracks = album.isPlaylist ? await data.playlist(album.id, signal) : await albumTracksFor(album, signal);
        const content = add(element('div'), title(album.title, button('Back', back)));
        const detail = element('div');
        const metadata = [album.artist, album.year].filter(Boolean);
        if (tracks.length) metadata.push(tracks.length === 1 ? '1 track' : tracks.length + ' tracks');
        if (metadata.length) add(detail, element('p', '', metadata.join(' · ')));
        const selected = view.song && tracks.findIndex(item => item.title.toLowerCase() === view.song.toLowerCase());
        if (tracks.length) {
            add(detail, add(element('div', 'actions'),
                button(album.isPlaylist ? 'Play playlist' : 'Play album', () => setQueue(tracks, 0), 'primary'),
                tracks.length > 1 ? button('Shuffle', () => setQueue(tracks, 0, true)) : null,
                position >= 0 ? button('Play next', () => appendToQueue(tracks, true)) : null,
                position >= 0 ? button('Add to queue', () => appendToQueue(tracks)) : null));
        }
        add(content, add(element('section', 'hero'), imageSlot(element('span', 'album-cover'), album.image, true), detail));
        if (!tracks.length) {
            return add(content, add(element('section', 'section'), element('p', '', 'No tracks are playable here.')));
        }
        const rows = trackList(tracks, index => setQueue(tracks, index));
        if (selected >= 0 && view.song && rows.children[selected]) rows.children[selected].dataset.initial = '';
        return add(content, section('Tracks', rows));
    }

    function row(title, subtitle, index, action, onSelect) {
        const node = document.getElementById('track-row').content.firstElementChild.cloneNode(true);
        node.querySelector('.track-index').textContent = index == null ? '' : String(index);
        node.querySelector('strong').textContent = title;
        node.querySelector('small').textContent = subtitle || '';
        node.querySelector('.track-action').textContent = action || '';
        if (!onSelect) return node;
        const control = button('', onSelect, 'track-row');
        while (node.firstChild) control.appendChild(node.firstChild);
        return control;
    }

    function makeEqBars() {
        const eq = element('span', 'tv-eq');
        eq.setAttribute('aria-hidden', 'true');
        add(eq, element('span'), element('span'), element('span'));
        return eq;
    }

    function setTrackRowActive(item, active) {
        const idxEl = item.querySelector('.track-index');
        if (active) {
            item.setAttribute('aria-current', 'true');
            if (idxEl) {
                idxEl.textContent = '';
                idxEl.appendChild(makeEqBars());
            }
        } else {
            item.removeAttribute('aria-current');
            if (idxEl && item.dataset.trackIndex !== undefined) {
                idxEl.textContent = item.dataset.trackIndex;
            }
        }
    }

    function trackList(tracks, play) {
        const rows = element('div', 'track-list');
        tracks.forEach((track, index) => {
            const idxText = String(track.number || index + 1);
            const item = row(track.title, track.artist, idxText,
                track.duration ? formatTime(track.duration) : '', () => play(index));
            item.dataset.trackStream = track.stream;
            item.dataset.trackIndex = idxText;
            const isCurrent = activeView.queue ? index === position : Boolean(queue[position] && track.stream === queue[position].stream);
            if (isCurrent) setTrackRowActive(item, true);
            rows.appendChild(item);
        });
        return rows;
    }

    function searchView(view) {
        const content = add(element('div'), title('Search'));
        if (!integrations.localfiles && !integrations.lidarr) {
            return add(content, element('p', '', 'Connect Local Music or Lidarr in SongArr Web to search here.'));
        }
        const form = element('form', 'search-form');
        const input = element('input');
        input.type = 'search';
        input.placeholder = view.mode === 'catalog' ? 'Song or artist' : 'Song, artist, or album';
        input.setAttribute('aria-label', 'Find music');
        input.maxLength = 120;
        input.required = true;
        input.value = view.query || '';
        input.dataset.initial = '';
        const submit = element('button', 'primary', 'Search');
        add(form, input, submit);
        const actions = element('div', 'actions');
        ['local', 'catalog'].forEach(mode => {
            if ((mode === 'local' && !integrations.localfiles) || (mode === 'catalog' && !integrations.lidarr)) return;
            const toggle = button(mode === 'local' ? 'In your library' : 'Request a song', () => {
                view.mode = mode;
                view.query = input.value.trim();
                draw(true);
            });
            toggle.setAttribute('aria-pressed', String((view.mode || (integrations.localfiles ? 'local' : 'catalog')) === mode));
            actions.appendChild(toggle);
        });
        const results = element('div', 'section');
        add(content, actions, form, results);
        const signal = requestController ? requestController.signal : undefined;
        form.addEventListener('submit', event => {
            event.preventDefault();
            view.query = input.value.trim();
            draw(true);
        });
        if (view.query) void showSearchResults(view, results, signal);
        return content;
    }

    async function showSearchResults(view, container, signal) {
        const version = requestNumber;
        const status = element('p', '', 'Searching…');
        status.setAttribute('role', 'status');
        add(container, status);
        try {
            const mode = view.mode || (integrations.localfiles ? 'local' : 'catalog');
            if (mode === 'local') {
                const result = await data.localSearch(view.query, signal);
                if (version !== requestNumber) return;
                status.remove();
                if (result.songs.length) {
                    const list = element('div', 'track-list');
                    result.songs.forEach(item => add(list, songRow(item, () => void playLocalSong(item, 'play'))));
                    add(container, section('Songs', list));
                }
                if (result.artists && result.artists.length) {
                    const artistGrid = element('div', 'artist-grid');
                    result.artists.slice(0, 10).forEach(ar => artistGrid.appendChild(artistCard(ar)));
                    add(container, section('Artists', artistGrid));
                }
                if (result.albums.length) add(container, section('Albums', albumGrid(result.albums, detail => pushView({ detail }))));
                if (!result.songs.length && !(result.artists && result.artists.length) && !result.albums.length) add(container, element('p', '', 'No matching music in your library.'));
            } else {
                const result = await data.request('/search/songs?limit=12&q=' + encodeURIComponent(view.query), signal);
                if (version !== requestNumber) return;
                status.remove();
                if (!result.results.length) return void add(container, element('p', '', 'No matching songs.'));
                const list = element('div', 'track-list');
                result.results.forEach(song => add(list, catalogRow(song)));
                add(container, section('Songs you can request', list));
            }
        } catch (error) {
            if (version !== requestNumber || error.name === 'AbortError') return;
            if (error.status === 401) resetSession();
            else status.textContent = error.message;
        }
    }

    function catalogRow(song) {
        const inLibrary = song.in_library;
        const queued = song.requested || requested.has(song.recording_mbid);
        const actionable = song.request_mbid && !inLibrary && !queued;
        if (!actionable) return row(song.title, song.artist, null, inLibrary ? 'In library' : queued ? 'Requested' : 'Unavailable');
        const control = row(song.title, song.artist, null, 'Request', async () => {
            if (requested.has(song.recording_mbid) || control.getAttribute('aria-busy') === 'true') return;
            control.setAttribute('aria-busy', 'true');
            control.querySelector('.track-action').textContent = 'Sending…';
            try {
                await data.requestSong(song);
                requested.add(song.recording_mbid);
                control.querySelector('.track-action').textContent = 'Requested';
                notify('Requested ' + song.title);
            } catch (error) {
                if (error.status === 401) resetSession();
                else {
                    notify(error.message);
                    control.querySelector('.track-action').textContent = 'Request';
                }
            } finally {
                control.removeAttribute('aria-busy');
            }
        });
        return control;
    }

    async function requests(view, signal) {
        const mode = view.mode || 'active';
        const active = button('Active', () => { view.mode = 'active'; changePage(view, 0); });
        const past = button('History', () => { view.mode = 'history'; changePage(view, 0); });
        const trending = button('Trending Auto', () => { view.mode = 'trending'; changePage(view, 0); });
        active.setAttribute('aria-pressed', String(mode === 'active'));
        past.setAttribute('aria-pressed', String(mode === 'history'));
        trending.setAttribute('aria-pressed', String(mode === 'trending'));
        (mode === 'history' ? past : mode === 'trending' ? trending : active).dataset.initial = '';
        const content = add(element('div'), title('Requests', active, past, trending, button('Refresh', () => draw(true))));

        if (mode === 'trending') {
            try {
                const [st, hist] = await Promise.all([
                    data.request('/trending-auto/status', signal),
                    data.request('/trending-auto/history?limit=20', signal)
                ]);
                const summary = element('div', 'trending-banner');
                const info = element('div');
                const live = st.live && st.live.running;
                const headline = live
                    ? 'Downloading MP3-320 via Soulseek (' + st.live.current_index + '/' + st.live.total_targets + ')'
                    : 'Soulseek MP3-320 Daily Auto-Downloader · ' + (st.total_imported_all_time || 0) + ' imported all-time';
                const detail = live && st.live.current_album
                    ? 'Now searching: ' + st.live.current_artist + ' — ' + st.live.current_album
                    : (st.settings && st.settings.enabled
                        ? 'Scheduled daily at ' + st.settings.run_hour + ':00 · Cap ' + st.settings.max_albums_per_run + ' hits/day'
                        : 'Daily schedule paused');
                add(info, element('strong', '', headline), element('p', '', detail));
                const isAdmin = Boolean(account && account.role === 'admin');
                const runBtn = isAdmin ? button(live ? 'Stop sweep' : 'Run now', async () => {
                    runBtn.disabled = true;
                    try {
                        await data.request(live ? '/trending-auto/stop' : '/trending-auto/run', undefined, {});
                        notify(live ? 'Stopping trending sweep…' : 'Started Soulseek MP3-320 trending sweep.');
                        draw(true);
                    } catch (e) {
                        notify(e.message || 'Action failed.');
                        runBtn.disabled = false;
                    }
                }, live ? 'secondary' : 'primary') : null;
                add(content, add(summary, info, runBtn));
                if (live) {
                    const liveVersion = requestNumber;
                    trendingRefreshTimer = window.setTimeout(() => {
                        if (liveVersion === requestNumber && activeView.tab === 'requests' && activeView.mode === 'trending') {
                            draw(false);
                        }
                    }, 5000);
                }
                const items = (hist && hist.items) || [];
                if (!items.length) {
                    return add(content, element('p', '', 'No trending download activity yet. Select Run now to start a sweep.'));
                }
                const list = element('div', 'track-list');
                items.forEach(item => {
                    const badge = item.status === 'imported' ? 'Imported · MP3-320' : item.status === 'error' ? 'Error' : 'No match';
                    add(list, row(item.album_title, item.artist_name + (item.release_date ? ' · ' + item.release_date : ''), null, badge));
                });
                return add(content, list);
            } catch (err) {
                return add(content, element('p', '', err.message || 'Trending Auto is not available on this server.'));
            }
        }

        const history = mode === 'history';
        const result = await data.request(history ? '/requests/history?page_size=15&page=' + (view.page + 1) : '/requests/active', signal);
        if (!result.items.length) {
            return add(content, element('p', '', history ? 'No request history yet.' : 'No active requests.'));
        }
        const list = element('div', 'track-list');
        result.items.forEach(item => {
            const status = item.status.replace(/_/g, ' ');
            const progress = item.progress != null && item.status === 'downloading' ? ' · ' + Math.round(item.progress) + '%' : '';
            add(list, row(item.song_title || item.album_title, item.artist_name, null, status + progress));
        });
        return add(content, list, pager(view, history && view.page + 1 < result.total_pages));
    }

    function accountView() {
        const content = add(element('div'), title('Account', button('Back', back)));
        const card = element('div', 'account-card');
        add(card,
            element('strong', '', account.display_name || account.email || 'SongArr user'),
            account.email && account.display_name ? element('p', 'account-meta', account.email) : null,
            element('p', 'account-meta', 'Server: ' + location.origin),
            window.SongArrTV && window.SongArrTV.getAppVersion
                ? element('p', 'account-meta', 'SongArr Fire TV v' + window.SongArrTV.getAppVersion())
                : null
        );
        add(content, card);

        const actionRow = element('div', 'actions');
        if (window.SongArrTV && window.SongArrTV.isAmbientEnabled && window.SongArrTV.setAmbientEnabled) {
            let ambientOn = Boolean(window.SongArrTV.isAmbientEnabled());
            const ambientBtn = button('Ambient Couch Mode: ' + (ambientOn ? 'ON' : 'OFF'), () => {
                ambientOn = !ambientOn;
                window.SongArrTV.setAmbientEnabled(ambientOn);
                ambientBtn.textContent = 'Ambient Couch Mode: ' + (ambientOn ? 'ON' : 'OFF');
                ambientBtn.setAttribute('aria-pressed', String(ambientOn));
                notify('Ambient Couch Mode ' + (ambientOn ? 'enabled' : 'disabled') + '.');
            }, 'secondary');
            ambientBtn.setAttribute('aria-pressed', String(ambientOn));
            actionRow.appendChild(ambientBtn);
        }
        if (window.SongArrTV && window.SongArrTV.openServerDialog) {
            actionRow.appendChild(button('Change Server…', () => window.SongArrTV.openServerDialog(), 'secondary'));
        }
        const signOut = button('Sign out', async () => {
            signOut.disabled = true;
            try {
                await data.request('/auth/logout', undefined, {});
                resetSession('Sign in to use SongArr on this TV.');
            } catch (error) {
                notify(error.message);
                signOut.disabled = false;
            }
        }, 'primary');
        actionRow.appendChild(signOut);
        return add(content, actionRow);
    }

    function homeView(view, signal, version) {
        const header = add(
            element('header', 'heading home-heading'),
            add(
                element('div', 'home-greeting'),
                element('h1', '', getGreeting()),
                element('p', 'home-subtitle', 'Discover music, explore your library, and find new favorites.')
            ),
            add(
                element('div', 'actions'),
                button('Find Song', () => openTab('search'), 'accent-pill')
            )
        );
        const content = add(element('div', 'listening-home'), header);
        const continuation = add(element('section', 'hero continue-card'),
            element('span', 'album-cover'), add(element('div'),
                element('p', 'tag', 'Continue listening'),
                element('h2', 'hero-title'),
                element('p', 'continue-meta'),
                add(element('div', 'actions'), button('Resume listening', resumePlayback, 'primary'))));
        updateHomeContinuation(continuation);
        add(content, continuation);
        if (integrations.localfiles) {
            const mixes = element('div', 'mix-cards');
            [
                ['recent', 'New arrivals mix', 'A selection from your newest albums'],
                ['shuffle', 'Library shuffle', 'A fresh mix from across your library']
            ].forEach(([mode, name, summary]) => {
                const card = button('', () => void shuffle(card, mode, true), 'mix-card ' + mode);
                add(card, element('strong', '', name), element('span', '', summary));
                mixes.appendChild(card);
            });
            add(content, section('Mixes', mixes));
            add(content, suggestedMixesSection('Made from your library', 6, signal, version));
        }
        if (listening.favorites.length) {
            const favorites = listening.favorites.slice();
            add(content, section('Favorites', trackList(favorites, index => setQueue(favorites, index))));
        }
        if (listening.recent.length) {
            const recent = listening.recent.slice(0, 5);
            add(content, section('Recently played', trackList(recent, index => setQueue(recent, index))));
        }
        if (source) {
            const releases = section('Recently added', element('p', 'muted', 'Loading albums…'));
            add(content, releases);
            const row = { page: 0, order: 'recent', query: '' };
            void loadAlbums(source, row, signal, version).then(result => {
                if (!result || version !== requestNumber) return;
                releases.removeChild(releases.lastElementChild);
                if (!result.rows.length) add(releases, element('p', '', 'No albums are available in this library.'));
                else {
                    add(releases, albumGrid(result.rows.slice(0, 5), detail => pushView({ detail })));
                    if (!screen.contains(document.activeElement)) focusView();
                }
            }).catch(error => {
                if (version !== requestNumber || error.name === 'AbortError') return;
                if (error.status === 401) resetSession();
                else releases.lastElementChild.textContent = error.message;
            });
        } else if (!listening.session && position < 0) {
            add(content, element('p', '', 'Connect a music library in SongArr Web to start listening.'));
        }
        return content;
    }

    function updateHomeContinuation(card = screen.querySelector('.continue-card')) {
        if (!card || !listening) return;
        const current = queue[position];
        const session = listening.session;
        const track = current || (session && session.queue[session.position]);
        card.hidden = !track;
        if (!track) return;
        if (card.dataset.stream !== track.stream) {
            card.dataset.stream = track.stream;
            imageSlot(card.querySelector('.album-cover'), track.image, true);
            card.querySelector('.hero-title').textContent = track.title;
            card.querySelector('.continue-meta').textContent = [track.artist, track.album].filter(Boolean).join(' · ');
        }
        card.querySelector('button').textContent = current && !isAudioPaused() ? 'Open Now Playing' : 'Resume listening';
    }

    function resumePlayback() {
        if (queue[position]) {
            if (isAudioPaused()) void play();
            openNowPlaying();
            return;
        }
        const session = listening && listening.session;
        if (!session) return;
        queue = session.queue.slice();
        repeat = session.repeat;
        startTrack(session.position, session.seconds);
        openNowPlaying();
    }

    function openNowPlaying() {
        if (!account || activeView.nowPlaying) return;
        pushView({ nowPlaying: true });
    }

    function openQueue() {
        if (!account || activeView.queue || !queue[position]) return;
        pushView({ queue: true });
    }

    function nowPlayingView() {
        if (!queue[position]) {
            const content = add(element('div'), title('Now Playing', button('Back', back)));
            const session = listening && listening.session;
            return add(content, add(element('div', 'actions'),
                session ? button('Resume listening', resumePlayback, 'primary') :
                    button('Browse library', () => go('library'), 'primary')));
        }
        const content = document.getElementById('now-playing-screen').content.firstElementChild.cloneNode(true);
        content.querySelector('.player-back').addEventListener('click', back);
        content.querySelector('.open-queue').addEventListener('click', openQueue);
        const shuffleBtn = content.querySelector('.shuffle-control');
        if (shuffleBtn) {
            shuffleBtn.addEventListener('click', () => {
                if (queue.length > position + 2) {
                    shuffleUpcoming();
                } else {
                    notify('Queue needs more upcoming tracks to shuffle.');
                }
            });
        }
        const sleepBtn = content.querySelector('.sleep-control');
        if (sleepBtn) {
            sleepBtn.addEventListener('click', cycleSleepTimer);
        }
        const speedBtn = content.querySelector('.speed-control');
        if (speedBtn) {
            speedBtn.addEventListener('click', () => {
                const speeds = [1.0, 1.25, 1.5, 0.75];
                const idx = speeds.indexOf(playbackSpeed);
                playbackSpeed = speeds[(idx + 1) % speeds.length];
                setAudioRate(playbackSpeed);
                updateNowPlaying();
                notify('Playback speed: ' + playbackSpeed.toFixed(playbackSpeed === 1 ? 1 : 2).replace(/\.00$/, '.0') + '×');
            });
        }
        content.querySelector('.repeat-control').addEventListener('click', () => {
            repeat = repeat === 'off' ? 'all' : repeat === 'all' ? 'one' : 'off';
            updateTransport();
            savePlayback(true);
        });
        const radioBtn = content.querySelector('.radio-control');
        if (radioBtn) {
            radioBtn.addEventListener('click', () => {
                autoplayEnabled = !autoplayEnabled;
                notify(autoplayEnabled ? ('Continuous radio on (' + autoplayLabel + ')') : 'Continuous radio off.');
                updateTransport();
                if (autoplayEnabled) void topUpRadio(false);
            });
        }
        const artistRadioBtn = content.querySelector('.artist-radio-control');
        if (artistRadioBtn) {
            artistRadioBtn.addEventListener('click', () => {
                const track = queue[position];
                if (track && track.artist) void startRadio(null, track.artist);
            });
        }
        content.querySelector('.favorite-control').addEventListener('click', () => {
            if (!queue[position] || !listening) return;
            const selected = listening.toggleFavorite(queue[position]);
            notify(selected ? 'Added to favorites.' : 'Removed from favorites.');
            updateNowPlaying();
        });
        content.querySelectorAll('[data-media]').forEach(node => node.addEventListener('click', () => media(node.dataset.media)));
        const slider = content.querySelector('.full-timeline input');
        slider.addEventListener('change', () => { setAudioCurrentTime(Number(slider.value)); });
        return content;
    }

    function updateNowPlaying() {
        const details = screen.querySelector('.full-player-content');
        const track = queue[position];
        if (!details || !track) return;
        const art = details.querySelector('.full-album-art');
        if (art.dataset.stream !== track.stream) {
            art.dataset.stream = track.stream;
            imageSlot(art, track.image, true);
        }
        updateSleepButton();
        details.querySelector('.track-title').textContent = track.title;
        details.querySelector('.track-artist').textContent = track.artist;
        const album = details.querySelector('.track-album');
        album.textContent = track.album || '';
        album.hidden = !track.album;
        const format = details.querySelector('.track-format');
        const parts = [];
        if (queue.length > 1) parts.push('Track ' + (position + 1) + ' of ' + queue.length);
        if (track.format) parts.push(track.format.toUpperCase());
        format.textContent = parts.join(' · ');
        format.hidden = !parts.length;
        const speedBtn = details.querySelector('.speed-control');
        if (speedBtn) {
            speedBtn.textContent = playbackSpeed + '×';
            speedBtn.setAttribute('aria-pressed', String(playbackSpeed !== 1));
        }
        const favorite = details.querySelector('.favorite-control');
        const starred = Boolean(listening && listening.isFavorite(track));
        favorite.setAttribute('aria-pressed', String(starred));
        favorite.textContent = starred ? 'Favorited' : 'Favorite';
        const upNextBox = details.querySelector('.now-up-next');
        if (upNextBox) {
            upNextBox.textContent = '';
            const upcoming = queue.slice(position + 1, position + 3);
            upNextBox.hidden = !upcoming.length;
            if (upcoming.length) {
                add(upNextBox, element('span', 'now-up-next-label', 'Up next'));
                upcoming.forEach((tr, offset) => {
                    const targetIdx = position + 1 + offset;
                    add(upNextBox, row(tr.title, tr.artist, offset + 1, tr.duration ? formatTime(tr.duration) : '', () => startTrack(targetIdx)));
                });
            }
        }
        updateTransport();
    }

    function shuffleUpcoming() {
        const first = position + 1;
        for (let i = queue.length - 1; i > first; i--) {
            const j = first + Math.floor(Math.random() * (i - first + 1));
            [queue[i], queue[j]] = [queue[j], queue[i]];
        }
        savePlayback(true);
        if (activeView.nowPlaying) {
            updateNowPlaying();
        } else {
            activeView.focus = 'queue-shuffle';
            draw(true);
        }
        notify('Shuffled what plays next.');
    }

    function editUpcoming(index, direction, action) {
        if (index <= position || index >= queue.length) return;
        let row = index;
        if (action === 'remove') {
            queue.splice(index, 1);
            row = Math.min(index, queue.length - 1);
        } else {
            if (index + direction <= position || index + direction >= queue.length) return;
            row = index + direction;
            [queue[index], queue[row]] = [queue[row], queue[index]];
        }
        activeView.focus = row > position ? 'queue-item-' + row : 'queue-edit';
        activeView.scroll = window.scrollY;
        updateTransport();
        savePlayback(true);
        draw(true);
    }

    function playQueueView() {
        const edit = button(activeView.editQueue ? 'Done' : 'Edit queue', () => {
            activeView.editQueue = !activeView.editQueue;
            activeView.focus = 'queue-edit';
            draw(true);
        });
        edit.dataset.restore = 'queue-edit';
        const shuffleNext = button('Shuffle up next', shuffleUpcoming);
        shuffleNext.dataset.restore = 'queue-shuffle';
        const heading = title('Play queue', button('Back', back),
            queue.length > position + 1 || activeView.editQueue ? edit : null,
            queue.length > position + 2 ? shuffleNext : null);
        const content = add(element('div'), heading);
        if (!queue[position]) return add(content, element('p', '', 'Choose something to play first.'));
        const current = queue[position];
        const currentlyPlaying = row(current.title, current.artist, null, formatTime(current.duration), openNowPlaying);
        add(content, section('Now playing', currentlyPlaying));
        if (position + 1 >= queue.length) return add(content, section('Up next', element('p', '', 'Nothing queued after this track.')));
        const list = element('div', 'track-list queue-list');
        queue.slice(position + 1).forEach((track, offset) => {
            const index = position + 1 + offset;
            const primary = row(track.title, track.artist, offset + 1, track.duration ? formatTime(track.duration) : '',
                () => startTrack(index));
            primary.dataset.restore = 'queue-item-' + index;
            if (!activeView.editQueue) {
                add(list, primary);
                return;
            }
            const up = button('↑', () => editUpcoming(index, -1, 'move'));
            up.setAttribute('aria-label', 'Move up ' + track.title);
            up.disabled = index === position + 1;
            const down = button('↓', () => editUpcoming(index, 1, 'move'));
            down.setAttribute('aria-label', 'Move down ' + track.title);
            down.disabled = index === queue.length - 1;
            const remove = button('Remove', () => editUpcoming(index, 0, 'remove'));
            remove.setAttribute('aria-label', 'Remove ' + track.title);
            add(list, add(element('div', 'queue-entry'), primary, add(element('div', 'queue-actions'), up, down, remove)));
        });
        return add(content, section('Up next', list));
    }

    function setQueue(tracks, index, shuffle, keepRadioFilter = false) {
        if (!keepRadioFilter) {
            autoplayGenre = null;
            autoplayArtist = null;
            autoplayLabel = 'All-Genre Radio';
        }
        queue = tracks.slice();
        if (shuffle) {
            for (let i = queue.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [queue[i], queue[j]] = [queue[j], queue[i]];
            }
        }
        startTrack(index);
    }

    function appendToQueue(tracks, next = false) {
        if (!tracks.length || position < 0) return;
        if (next) queue.splice(position + 1, 0, ...tracks);
        else queue.push(...tracks);
        updateTransport();
        savePlayback(true);
        notify(next
            ? (tracks.length === 1 ? 'Playing 1 track next.' : 'Playing ' + tracks.length + ' tracks next.')
            : (tracks.length === 1 ? 'Added 1 track to the queue.' : 'Added ' + tracks.length + ' tracks to the queue.'));
    }

    function clearPlayer() {
        playbackNumber++;
        clearSleepTimer();
        isBuffering = false;
        consecutiveErrors = 0;
        queue = [];
        position = -1;
        resumeAt = null;
        repeat = 'off';
        stopAudio();
        player.hidden = true;
        document.body.classList.remove('playing', 'audio-playing');
        syncNativeMediaSession();
    }

    function startTrack(index, offset = 0, fromAutoSkip = false) {
        const track = queue[index];
        if (!track) return;
        playbackNumber++;
        if (!fromAutoSkip) consecutiveErrors = 0;
        isBuffering = true;
        position = index;
        resumeAt = offset;
        player.hidden = false;
        document.body.classList.add('playing');
        imageSlot(player.querySelector('.player-art'), track.image, true);
        player.querySelector('.track-title').textContent = track.title;
        player.querySelector('.track-artist').textContent = track.artist;
        if (useNativeAudio) {
            nativeState = {
                paused: false,
                ended: false,
                currentTime: offset || 0,
                duration: Number.isFinite(track.duration) && track.duration > 0 ? track.duration : 0,
                hasSrc: true
            };
            window.SongArrTV.nativePlay(track.stream, Math.round((offset || 0) * 1000), playbackSpeed);
        } else {
            audio.src = track.stream;
            audio.defaultPlaybackRate = playbackSpeed;
            audio.playbackRate = playbackSpeed;
            audio.load();
            void play();
        }
        updateNowPlaying();
        updateTransport();
        updateTime();
        savePlayback(true);
        if (activeView.queue || (activeView.nowPlaying && !screen.querySelector('.full-player-content'))) {
            activeView.focus = null;
            draw(true);
        } else {
            screen.querySelectorAll('[data-track-stream]').forEach(rowEl => {
                setTrackRowActive(rowEl, rowEl.dataset.trackStream === track.stream);
            });
        }
    }

    async function play() {
        const version = playbackNumber;
        if (useNativeAudio) {
            if (nativeState.hasSrc && !nativeState.ended) {
                nativeState.paused = false;
                window.SongArrTV.nativeResume();
                updateTransport();
            } else if (queue[position]) {
                startTrack(position, resumeAt || 0);
            }
            return;
        }
        try {
            if (audio.error) audio.load();
            await audio.play();
        } catch (error) {
            if (version === playbackNumber && error.name !== 'AbortError') {
                notify('Could not play this track (' + (error.name || 'audio error') + '). Press Play again.');
            }
        }
    }

    function media(command) {
        if (!queue[position]) return;
        if (command === 'play' || (command === 'toggle' && isAudioPaused())) void play();
        else if (command === 'pause' || command === 'toggle') pauseAudio();
        else if (command === 'next') {
            if (position + 1 < queue.length) startTrack(position + 1);
            else if (repeat === 'all') startTrack(0);
            else if (autoplayEnabled && integrations.localfiles) {
                void topUpRadio(true).then(added => {
                    if (added > 0 && position + 1 < queue.length) startTrack(position + 1);
                    else notify('No more radio tracks available.');
                });
            }
        } else if (command === 'previous') {
            if (getAudioCurrentTime() > 3 || position === 0) setAudioCurrentTime(0);
            else startTrack(position - 1);
        } else if (command === 'back15') {
            setAudioCurrentTime(Math.max(0, getAudioCurrentTime() - 15));
            updateTime();
        } else if (command === 'fwd15') {
            const cur = getAudioCurrentTime();
            const dur = getAudioDuration() > 0 ? getAudioDuration() : cur + 15;
            setAudioCurrentTime(Math.min(dur, cur + 15));
            updateTime();
        }
    }

    function clearSleepTimer() {
        window.clearInterval(sleepInterval);
        sleepInterval = null;
        sleepEndsAt = 0;
        sleepPreset = 0;
    }

    function updateSleepButton() {
        const btn = screen.querySelector('.sleep-control');
        if (!btn) return;
        if (sleepPreset === 'end-of-track') {
            btn.textContent = 'Sleep at track end';
        } else if (sleepPreset) {
            const mins = Math.max(1, Math.ceil((sleepEndsAt - Date.now()) / 60000));
            btn.textContent = 'Sleep ' + mins + 'm';
        } else {
            btn.textContent = 'Sleep off';
        }
        btn.setAttribute('aria-pressed', String(Boolean(sleepPreset)));
    }

    function cycleSleepTimer() {
        const nextIndex = (sleepPresets.indexOf(sleepPreset) + 1) % sleepPresets.length;
        clearSleepTimer();
        sleepPreset = sleepPresets[nextIndex];
        if (sleepPreset === 'end-of-track') {
            notify('Sleep timer set to stop at the end of the track.');
        } else if (sleepPreset) {
            sleepEndsAt = Date.now() + sleepPreset * 60000;
            notify('Sleep timer set for ' + sleepPreset + ' minutes.');
            sleepInterval = window.setInterval(() => {
                if (Date.now() >= sleepEndsAt) {
                    clearSleepTimer();
                    pauseAudio();
                    notify('Sleep timer finished — playback paused.');
                }
                updateSleepButton();
            }, 15000);
        } else {
            notify('Sleep timer turned off.');
        }
        updateSleepButton();
    }

    function seekTo(seconds) {
        if (!queue[position]) return;
        const dur = getAudioDuration();
        if (!dur) return;
        setAudioCurrentTime(Math.max(0, Math.min(dur, Number(seconds) || 0)));
        updateTime();
        syncNativeMediaSession();
        savePlayback(true);
    }

    function seekBy(delta) {
        if (!queue[position]) return;
        const cur = getAudioCurrentTime();
        const dur = getAudioDuration() > 0 ? getAudioDuration() : (cur + Math.max(0, delta));
        setAudioCurrentTime(Math.max(0, Math.min(dur, cur + delta)));
        updateTime();
        syncNativeMediaSession();
        savePlayback(true);
    }

    function syncNativeMediaSession() {
        if (!window.SongArrTV || !window.SongArrTV.updateNowPlaying) return;
        const track = queue[position];
        const posMs = Math.round(getAudioCurrentTime() * 1000);
        const durSec = getAudioDuration();
        const durMs = durSec > 0
            ? Math.round(durSec * 1000)
            : (track && Number.isFinite(track.duration) && track.duration > 0 ? Math.round(track.duration * 1000) : 0);
        try {
            window.SongArrTV.updateNowPlaying(
                track ? track.title : '',
                track ? (track.artist || '') : '',
                track ? (track.album || '') : '',
                Boolean(track && !isAudioPaused() && !isAudioEnded()),
                posMs,
                durMs
            );
        } catch {
            // Ignore bridge errors
        }
    }

    function updateTransport() {
        const paused = isAudioPaused();
        const ended = isAudioEnded();
        const playingNow = Boolean(queue[position] && !paused && !ended);
        document.body.classList.toggle('audio-playing', playingNow);
        syncNativeMediaSession();
        const state = isBuffering && !paused ? 'loading' : (paused || ended ? 'play' : 'pause');
        const label = state === 'loading' ? 'Loading…' : state === 'play' ? 'Play' : 'Pause';
        document.querySelectorAll('.player-toggle').forEach(control => {
            control.dataset.state = state;
            control.setAttribute('aria-label', label);
            control.classList.toggle('buffering', state === 'loading');
            if (!control.querySelector('svg')) {
                control.textContent = label;
            }
        });
        document.querySelectorAll('[data-media="previous"]').forEach(control => { control.disabled = position < 0; });
        document.querySelectorAll('[data-media="next"]').forEach(control => {
            control.disabled = position < 0 || (position + 1 >= queue.length && repeat !== 'all' && !(autoplayEnabled && integrations.localfiles));
        });
        const loop = screen.querySelector('.repeat-control');
        if (loop) {
            loop.textContent = repeat === 'one' ? 'Repeat track' : repeat === 'all' ? 'Repeat queue' : 'Repeat off';
            loop.setAttribute('aria-pressed', String(repeat !== 'off'));
        }
        const radioCtrl = screen.querySelector('.radio-control');
        if (radioCtrl) {
            radioCtrl.textContent = autoplayEnabled ? ('Radio · ' + autoplayLabel.replace(/ Radio$/i, '')) : 'Radio off';
            radioCtrl.setAttribute('aria-pressed', String(autoplayEnabled));
        }
    }

    function formatTime(seconds) {
        const time = Math.max(0, Math.floor(seconds || 0));
        return Math.floor(time / 60) + ':' + ('0' + (time % 60)).slice(-2);
    }

    function updateTime() {
        const duration = getAudioDuration();
        const current = getAudioCurrentTime();
        const positionText = formatTime(current);
        const durationText = formatTime(duration);
        seek.disabled = duration <= 0;
        seek.max = duration;
        seek.value = current;
        if (playerTimeEl && playerTimeEl.textContent !== positionText) playerTimeEl.textContent = positionText;
        if (playerDurEl && playerDurEl.textContent !== durationText) playerDurEl.textContent = durationText;
        if (activeView.nowPlaying) {
            const full = screen.querySelector('.full-timeline');
            if (full) {
                const slider = full.querySelector('input');
                slider.disabled = duration <= 0;
                slider.max = duration;
                slider.value = current;
                const time = full.querySelector('.time');
                if (time && time.textContent !== positionText) time.textContent = positionText;
                const durEl = full.querySelector('.duration');
                if (durEl && durEl.textContent !== durationText) durEl.textContent = durationText;
            }
        }
    }

    function savePlayback(force) {
        if (!listening || !queue[position]) return;
        const now = Date.now();
        if (!force && (isAudioPaused() || now - lastPlaybackSave < 8000)) return;
        lastPlaybackSave = now;
        const seconds = resumeAt !== null ? resumeAt : isAudioEnded() ? 0 : getAudioCurrentTime();
        listening.savePlayback(queue, position, seconds, repeat);
    }

    function handleTrackError(detail) {
        const failed = queue[position];
        if (!failed) return;
        isBuffering = false;
        consecutiveErrors++;
        if (consecutiveErrors < 3) {
            notify('Skipped unplayable track: ' + failed.title + (detail ? ' (' + detail + ')' : ''));
            if (position + 1 < queue.length) {
                startTrack(position + 1, 0, true);
                return;
            }
            if (repeat === 'all' && queue.length > 1) {
                startTrack(0, 0, true);
                return;
            }
            if (autoplayEnabled && integrations.localfiles) {
                void topUpRadio(true).then(added => {
                    if (added > 0 && position + 1 < queue.length) startTrack(position + 1, 0, true);
                    else updateTransport();
                });
                return;
            }
        }
        notify('Playback stopped' + (detail ? ': ' + detail : ' — could not stream audio. Check your server connection.'));
        updateTransport();
    }

    function handleTrackEnded() {
        if (sleepPreset === 'end-of-track') {
            clearSleepTimer();
            updateSleepButton();
            notify('Sleep timer finished — playback stopped at the end of the track.');
        } else if (repeat === 'one') {
            setAudioCurrentTime(0);
            void play();
            return;
        } else if (position + 1 < queue.length || repeat === 'all') {
            media('next');
            return;
        } else if (autoplayEnabled && integrations.localfiles) {
            void topUpRadio(true).then(added => {
                if (added > 0 && position + 1 < queue.length) startTrack(position + 1);
                else {
                    updateTransport();
                    updateHomeContinuation();
                    savePlayback(true);
                }
            });
            return;
        }
        updateTransport();
        updateHomeContinuation();
        savePlayback(true);
    }

    function _onNativeAudio(event, posSec, durSec, detail) {
        if (!useNativeAudio) return;
        if (Number.isFinite(posSec) && posSec >= 0) nativeState.currentTime = posSec;
        if (Number.isFinite(durSec) && durSec > 0) nativeState.duration = durSec;
        if (event === 'waiting') {
            if (!queue[position]) return;
            isBuffering = true;
            updateTransport();
        } else if (event === 'playing') {
            isBuffering = false;
            consecutiveErrors = 0;
            nativeState.paused = false;
            nativeState.ended = false;
            resumeAt = null;
            if (queue[position]) recordPlayed(queue[position]);
            if (listening && queue[position]) listening.played(queue[position]);
            updateTransport();
            updateTime();
            updateHomeContinuation();
            void topUpRadio(false);
        } else if (event === 'timeupdate') {
            updateTime();
            savePlayback(false);
        } else if (event === 'pause') {
            isBuffering = false;
            nativeState.paused = true;
            updateTransport();
            updateHomeContinuation();
            savePlayback(true);
        } else if (event === 'seeked') {
            updateTime();
            syncNativeMediaSession();
            savePlayback(true);
        } else if (event === 'ended') {
            isBuffering = false;
            nativeState.paused = true;
            nativeState.ended = true;
            handleTrackEnded();
        } else if (event === 'error') {
            nativeState.paused = true;
            handleTrackError(detail || '');
        }
    }

    sidebar.querySelectorAll('[data-tab]').forEach(node => node.addEventListener('click', () => openTab(node.dataset.tab)));
    sidebar.querySelector('.account').addEventListener('click', () => {
        if (!activeView.settings) pushView({ settings: true });
    });
    player.querySelector('.now-playing').addEventListener('click', openNowPlaying);
    player.querySelector('.queue-shortcut').addEventListener('click', openQueue);
    player.querySelectorAll('[data-media]').forEach(node => node.addEventListener('click', () => media(node.dataset.media)));
    seek.addEventListener('change', () => { setAudioCurrentTime(Number(seek.value)); });
    if (!useNativeAudio) {
        audio.addEventListener('loadedmetadata', () => {
            audio.defaultPlaybackRate = playbackSpeed;
            audio.playbackRate = playbackSpeed;
            if (resumeAt !== null && resumeAt > 0 && Number.isFinite(audio.duration)) {
                audio.currentTime = Math.min(resumeAt, Math.max(0, audio.duration - 0.25));
            }
            resumeAt = null;
            updateTime();
        });
        audio.addEventListener('durationchange', updateTime);
        audio.addEventListener('timeupdate', () => {
            updateTime();
            savePlayback(false);
        });
        audio.addEventListener('waiting', () => {
            if (!queue[position]) return;
            isBuffering = true;
            updateTransport();
        });
        audio.addEventListener('canplay', () => {
            if (isBuffering) {
                isBuffering = false;
                updateTransport();
            }
        });
        audio.addEventListener('playing', () => {
            isBuffering = false;
            consecutiveErrors = 0;
            if (queue[position]) recordPlayed(queue[position]);
            if (listening && queue[position]) listening.played(queue[position]);
            updateTransport();
            updateHomeContinuation();
            void topUpRadio(false);
        });
        audio.addEventListener('pause', () => {
            isBuffering = false;
            updateTransport();
            updateHomeContinuation();
            savePlayback(true);
        });
        audio.addEventListener('error', () => {
            const code = audio.error && audio.error.code;
            const detail = code ? ('code ' + code) : '';
            handleTrackError(detail);
        });
        audio.addEventListener('seeked', () => {
            syncNativeMediaSession();
            savePlayback(true);
        });
        audio.addEventListener('ended', handleTrackEnded);
    }
    window.addEventListener('pagehide', () => savePlayback(true));

    window.songarrTvApp = { back, media, openTab, seekTo, seekBy, _onNativeAudio };
    void boot();
})();
