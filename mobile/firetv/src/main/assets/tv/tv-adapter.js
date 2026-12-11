(function () {
    'use strict';
    if (window.__songarrTvAdapterLoaded) return;
    window.__songarrTvAdapterLoaded = true;

    // 1. Lock 1280px desktop-grade CSS viewport on 16:9 Fire TV (maps 720p/1080p/4K cleanly to 1280x720)
    try {
        document.documentElement.classList.add('songarr-tv-mode');
        let vp = document.querySelector('meta[name="viewport"]');
        if (!vp) {
            vp = document.createElement('meta');
            vp.name = 'viewport';
            document.head.appendChild(vp);
        }
        vp.content = 'width=1280, user-scalable=no';
    } catch {}

    // Clear legacy embedded player-mode flag (same as SongArr Desktop)
    try {
        if (sessionStorage.getItem('songarr-player-mode')) {
            sessionStorage.removeItem('songarr-player-mode');
            if (location.pathname === '/listen') {
                location.replace('/');
                return;
            }
        }
    } catch {}

    const FOCUSABLE = [
        'a[href]:not([aria-disabled="true"]):not([hidden]):not([tabindex="-1"])',
        'button:not([disabled]):not([aria-disabled="true"]):not([hidden]):not([tabindex="-1"])',
        'input:not([disabled]):not([type="hidden"]):not([hidden]):not([tabindex="-1"])',
        'select:not([disabled]):not([hidden]):not([tabindex="-1"])',
        'textarea:not([disabled]):not([hidden]):not([tabindex="-1"])',
        'summary:not([hidden]):not([tabindex="-1"])',
        '[role="button"]:not([aria-disabled="true"]):not([hidden]):not([tabindex="-1"])',
        '[role="tab"]:not([aria-disabled="true"]):not([hidden]):not([tabindex="-1"])',
        '[role="menuitem"]:not([aria-disabled="true"]):not([hidden]):not([tabindex="-1"])',
        '[tabindex="0"]:not([disabled]):not([hidden])'
    ].join(', ');

    let currentFocus = null;
    let lastMainFocus = null;
    let ambientEnabled = true;
    let lastActivity = Date.now();
    let toastTimer = null;
    let lastPath = location.pathname + location.search;

    function notifyTextInput(active) {
        try {
            if (window.SongArrTV && window.SongArrTV.setTextInputActive) {
                window.SongArrTV.setTextInputActive(Boolean(active));
            }
        } catch {}
    }

    function isTextControl(el) {
        if (!el) return false;
        if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
        if (el.tagName === 'INPUT') {
            const t = (el.type || 'text').toLowerCase();
            return t === 'text' || t === 'search' || t === 'email' || t === 'password' || t === 'url' || t === 'number' || t === 'tel';
        }
        return Boolean(el.isContentEditable);
    }

    function showToast(msg) {
        if (!msg) return;
        let el = document.getElementById('songarr-tv-toast');
        if (!el) {
            el = document.createElement('div');
            el.id = 'songarr-tv-toast';
            document.body.appendChild(el);
        }
        el.textContent = msg;
        el.classList.add('visible');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => el.classList.remove('visible'), 2600);
    }

    function isVisible(el) {
        if (!el || !el.isConnected || el.hidden || el.closest('[hidden]') || el.closest('[aria-hidden="true"]')) return false;
        const r = el.getBoundingClientRect();
        if (r.width < 6 || r.height < 6) return false;
        const st = window.getComputedStyle(el);
        return st.visibility !== 'hidden' && st.display !== 'none' && parseFloat(st.opacity) > 0.1;
    }

    // Keep desktop sidebar open with readable labels on Fire TV
    function ensureSidebarExpanded() {
        const drawer = document.getElementById('main-drawer');
        if (drawer && drawer.type === 'checkbox' && !drawer.checked) {
            drawer.checked = true;
        }
    }

    function getActiveModalScope() {
        const dialogs = Array.from(document.querySelectorAll('dialog[open]')).filter(isVisible);
        if (dialogs.length) return dialogs[dialogs.length - 1];

        const overlays = Array.from(document.querySelectorAll(
            '[role="dialog"], .modal.modal-open, .fixed.inset-0'
        )).filter(el => {
            if (!isVisible(el)) return false;
            if (el.classList.contains('pointer-events-none')) return false;
            const st = window.getComputedStyle(el);
            if (st.pointerEvents === 'none') return false;
            const z = parseInt(st.zIndex, 10);
            if (Number.isFinite(z) && z < 40) return false;
            return el.querySelector(FOCUSABLE) !== null;
        });
        if (overlays.length) return overlays[overlays.length - 1];
        return null;
    }

    function getCandidates() {
        const scope = getActiveModalScope() || document;
        const raw = Array.prototype.filter.call(scope.querySelectorAll(FOCUSABLE), el => {
            if (!isVisible(el)) return false;
            if (el.id === 'main-drawer') return false;
            // Skip nested overlay buttons inside clickable <a> or .card[role="button"] cards
            if (el.tagName === 'BUTTON' && (el.closest('a[href]') || el.closest('.card[role="button"]'))) return false;
            return true;
        });
        return raw;
    }

    function zoneOf(el) {
        if (!el || !el.closest) return 'main';
        if (el.closest('.songarr-sidebar') || el.closest('.drawer-side')) return 'sidebar';
        if (el.closest('.musicseerr-player-bar')) return 'player';
        if (el.closest('header.navbar')) return 'header';
        return 'main';
    }

    function centerOf(r) {
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }

    function setTvFocus(el) {
        if (!el || !isVisible(el)) return false;
        if (currentFocus && currentFocus !== el) {
            currentFocus.classList.remove('tv-focused');
        }
        currentFocus = el;
        el.classList.add('tv-focused');
        if (zoneOf(el) === 'main' && !getActiveModalScope()) {
            lastMainFocus = el;
        }
        try {
            el.focus({ preventScroll: true });
        } catch {
            try { el.focus(); } catch {}
        }

        // Instant scroll (zero Fire TV WebView smooth-scroll jank) keeping clear of header & player bar
        const r = el.getBoundingClientRect();
        const modal = getActiveModalScope();
        const header = !modal ? document.querySelector('header.navbar') : null;
        const playerBar = !modal ? document.querySelector('.musicseerr-player-bar') : null;
        const topLimit = (header && isVisible(header)) ? header.getBoundingClientRect().bottom + 14 : 24;
        const bottomLimit = (playerBar && isVisible(playerBar)) ? playerBar.getBoundingClientRect().top - 16 : window.innerHeight - 24;

        if (r.top < topLimit || r.bottom > bottomLimit || r.left < 16 || r.right > window.innerWidth - 16) {
            el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'auto' });
        }
        return true;
    }

    function ensureInitialFocus() {
        const list = getCandidates();
        if (!list.length) return false;
        if (currentFocus && list.includes(currentFocus) && isVisible(currentFocus)) {
            return true;
        }
        const preferred =
            list.find(el => zoneOf(el) === 'main') ||
            list.find(el => el.getAttribute('aria-current') === 'page') ||
            list[0];
        return setTvFocus(preferred);
    }

    function moveFocus(dir) {
        const list = getCandidates();
        if (!list.length) return false;

        const from = (currentFocus && list.includes(currentFocus))
            ? currentFocus
            : (document.activeElement && list.includes(document.activeElement) ? document.activeElement : null);

        if (!from) {
            return ensureInitialFocus();
        }

        // Handle range slider left/right directly
        if (from.tagName === 'INPUT' && from.type === 'range' && (dir === 'left' || dir === 'right')) {
            const min = parseFloat(from.min || '0');
            const max = parseFloat(from.max || '100');
            const cur = parseFloat(from.value || '0');
            const step = max > 10 ? Math.max(5, Math.round((max - min) / 25)) : Math.max(0.05, (max - min) / 20);
            const nextVal = Math.max(min, Math.min(max, cur + (dir === 'right' ? step : -step)));
            from.value = String(nextVal);
            from.dispatchEvent(new Event('input', { bubbles: true }));
            from.dispatchEvent(new Event('change', { bubbles: true }));
            return true;
        }

        const fromZone = zoneOf(from);
        const modal = getActiveModalScope();

        if (!modal && dir === 'right' && fromZone === 'sidebar' && lastMainFocus &&
                list.includes(lastMainFocus) && isVisible(lastMainFocus)) {
            return setTvFocus(lastMainFocus);
        }
        if (!modal && dir === 'up' && fromZone === 'player' && lastMainFocus &&
                list.includes(lastMainFocus) && isVisible(lastMainFocus)) {
            return setTvFocus(lastMainFocus);
        }

        const fr = from.getBoundingClientRect();
        const fc = centerOf(fr);
        let best = null;
        let bestScore = Infinity;

        for (let i = 0; i < list.length; i++) {
            const el = list[i];
            if (el === from) continue;
            const r = el.getBoundingClientRect();
            const c = centerOf(r);
            let primary = 0;
            let secondary = 0;

            if (dir === 'left') {
                if (c.x >= fc.x - 6 || r.right > fr.left + 12) continue;
                primary = fr.left - r.right;
                secondary = Math.abs(c.y - fc.y);
            } else if (dir === 'right') {
                if (c.x <= fc.x + 6 || r.left < fr.right - 12) continue;
                primary = r.left - fr.right;
                secondary = Math.abs(c.y - fc.y);
            } else if (dir === 'up') {
                if (c.y >= fc.y - 6 || r.bottom > fr.top + 12) continue;
                primary = fr.top - r.bottom;
                secondary = Math.abs(c.x - fc.x);
            } else {
                if (c.y <= fc.y + 6 || r.top < fr.bottom - 12) continue;
                primary = r.top - fr.bottom;
                secondary = Math.abs(c.x - fc.x);
            }

            const overlap = (dir === 'left' || dir === 'right')
                ? Math.min(r.bottom, fr.bottom) - Math.max(r.top, fr.top)
                : Math.min(r.right, fr.right) - Math.max(r.left, fr.left);
            const sameZone = fromZone === zoneOf(el);
            const score = Math.max(primary, 0) + secondary * (overlap > 0 ? 0.35 : 2.8) + (sameZone ? 0 : 95);
            if (score < bestScore) {
                bestScore = score;
                best = el;
            }
        }

        // Fallback zone transitions so user is never stranded
        if (!best && !modal) {
            if (dir === 'left' && fromZone === 'main') {
                const side = document.querySelector('.songarr-sidebar a[aria-current="page"], .songarr-sidebar a[href="/"]');
                if (side && isVisible(side)) best = side;
            } else if (dir === 'down' && fromZone === 'main') {
                const playBtn = document.querySelector('.musicseerr-player-bar button[aria-label="Play"], .musicseerr-player-bar button[aria-label="Pause"], .musicseerr-player-bar button');
                if (playBtn && isVisible(playBtn)) best = playBtn;
            } else if (dir === 'up' && fromZone === 'main') {
                const searchInput = document.querySelector('header.navbar input, header.navbar a, header.navbar button');
                if (searchInput && isVisible(searchInput)) best = searchInput;
            }
        }

        if (best) {
            return setTvFocus(best);
        }
        return false;
    }

    function activateFocused() {
        const target = (currentFocus && isVisible(currentFocus))
            ? currentFocus
            : (document.activeElement && isVisible(document.activeElement) ? document.activeElement : null);
        if (!target) {
            ensureInitialFocus();
            return;
        }

        // Visual press flash
        target.classList.add('tv-pressed');
        setTimeout(() => target.classList.remove('tv-pressed'), 160);

        // Text input or select: hand control to Android IME / native picker
        if (isTextControl(target)) {
            notifyTextInput(true);
        }

        // Dispatch a real hardware-trusted Android touch tap at the element's center
        // so Chromium unlocks Web Audio AudioContext, HTML5 <audio>.play(), IME keyboard, and all Svelte handlers.
        const r = target.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const hit = (cx > 0 && cy > 0 && cx < window.innerWidth && cy < window.innerHeight)
            ? document.elementFromPoint(cx, cy)
            : null;
        if (hit && (hit === target || target.contains(hit)) && window.SongArrTV && window.SongArrTV.tapAt) {
            window.SongArrTV.tapAt(cx / window.innerWidth, cy / window.innerHeight);
            return;
        }

        // Fallback if element center wasn't directly hit-testable
        try {
            if (isTextControl(target)) target.focus();
            target.click();
        } catch {}
    }

    function onKey(key, _isRepeat) {
        lastActivity = Date.now();
        if (key === 'select') {
            activateFocused();
            return true;
        }
        if (key === 'up' || key === 'down' || key === 'left' || key === 'right') {
            return moveFocus(key);
        }
        return false;
    }

    // Track native text input blur/focus so Android IME releases D-pad when done typing
    document.addEventListener('focusout', (e) => {
        if (isTextControl(e.target)) {
            notifyTextInput(false);
        }
    }, true);

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && isTextControl(document.activeElement)) {
            document.activeElement.blur();
            notifyTextInput(false);
        }
    }, true);

    // 2. Sync Desktop <audio> + MediaSession metadata -> Android SongArrTV native bridge
    let trackedAudio = null;
    let lastSyncTs = 0;

    function readNowPlayingMeta() {
        const ms = navigator.mediaSession && navigator.mediaSession.metadata;
        if (ms && ms.title) {
            return { title: ms.title, artist: ms.artist || '', album: ms.album || '' };
        }
        const titleBtn = document.querySelector('.musicseerr-player-bar button[aria-label^="Open Now Playing for "]');
        if (titleBtn && titleBtn.textContent) {
            const artistEl = titleBtn.nextElementSibling;
            return {
                title: titleBtn.textContent.trim(),
                artist: artistEl ? artistEl.textContent.trim() : '',
                album: ''
            };
        }
        return { title: '', artist: '', album: '' };
    }

    function syncNativeMedia(force) {
        if (!window.SongArrTV || !window.SongArrTV.updateNowPlaying) return;
        const now = Date.now();
        if (!force && now - lastSyncTs < 1000) return;
        lastSyncTs = now;
        const audio = trackedAudio || document.querySelector('audio');
        const meta = readNowPlayingMeta();
        const hasAudio = Boolean(audio && audio.currentSrc);
        const title = meta.title || (hasAudio ? 'SongArr' : '');
        const isPlaying = Boolean(audio && !audio.paused && !audio.ended);
        const posMs = audio && Number.isFinite(audio.currentTime) ? Math.round(audio.currentTime * 1000) : -1;
        const durMs = audio && Number.isFinite(audio.duration) && audio.duration > 0 ? Math.round(audio.duration * 1000) : 0;
        try {
            window.SongArrTV.updateNowPlaying(title, meta.artist, meta.album, isPlaying, posMs, durMs);
        } catch {}
    }

    function bindAudioElement() {
        const audio = document.querySelector('audio');
        if (!audio || audio === trackedAudio) return;
        trackedAudio = audio;
        ['play', 'playing', 'pause', 'ended', 'loadedmetadata', 'durationchange', 'seeked'].forEach(ev => {
            audio.addEventListener(ev, () => syncNativeMedia(true));
        });
        audio.addEventListener('error', () => {
            syncNativeMedia(true);
            showToast('Could not play audio stream');
        });
        audio.addEventListener('timeupdate', () => syncNativeMedia(false));
        syncNativeMedia(true);
    }

    // Watch DOM & route changes to keep sidebar expanded, audio bound, and focus visible
    let domCheckTimer = null;
    function scheduleDomSync() {
        if (domCheckTimer) return;
        domCheckTimer = setTimeout(() => {
            domCheckTimer = null;
            ensureSidebarExpanded();
            bindAudioElement();
            const curPath = location.pathname + location.search;
            if (curPath !== lastPath) {
                lastPath = curPath;
                lastMainFocus = null;
                setTimeout(() => ensureInitialFocus(), 180);
            } else if (!currentFocus || !currentFocus.isConnected || !isVisible(currentFocus)) {
                ensureInitialFocus();
            }
        }, 120);
    }

    ensureSidebarExpanded();
    bindAudioElement();
    setTimeout(() => ensureInitialFocus(), 250);

    const observer = new MutationObserver(scheduleDomSync);
    observer.observe(document.body, { childList: true, subtree: true });

    // 3. Desktop-compatible navigation, media commands, and Back handling
    function navigateInApp(routePath) {
        notifyTextInput(false);
        if (routePath === 'nowPlaying') {
            const expand = document.querySelector('button[aria-label="Expand Now Playing"], button[aria-label^="Open Now Playing"]');
            if (expand) {
                expand.click();
                setTimeout(() => ensureInitialFocus(), 180);
                return true;
            }
            showToast('Start playing a track to open Now Playing');
            return false;
        }
        if (routePath === 'search') {
            const input = document.querySelector('#navbar-suggest, input[type="search"], input[placeholder*="Search"]');
            if (input && isVisible(input)) {
                setTvFocus(input);
                activateFocused();
                return true;
            }
            const modal = document.getElementById('search_modal');
            if (modal && typeof modal.showModal === 'function') {
                modal.showModal();
                setTimeout(() => ensureInitialFocus(), 150);
                return true;
            }
            return false;
        }
        const path = routePath.startsWith('/') ? routePath : '/' + routePath;
        const link = document.querySelector('a[href="' + path + '"]');
        if (link && link.getAttribute('aria-disabled') !== 'true') {
            link.click();
            setTimeout(() => ensureInitialFocus(), 220);
            return true;
        }
        window.location.assign(path);
        return true;
    }

    function media(cmd) {
        const audio = trackedAudio || document.querySelector('audio');
        if (cmd === 'toggle') {
            const btn = document.querySelector('.musicseerr-player-bar button[aria-label="Play"], .musicseerr-player-bar button[aria-label="Pause"], button[aria-label="Play"], button[aria-label="Pause"]');
            if (btn) { btn.click(); return; }
            if (audio) { audio.paused ? void audio.play() : audio.pause(); }
        } else if (cmd === 'play') {
            if (audio && audio.paused) {
                const btn = document.querySelector('.musicseerr-player-bar button[aria-label="Play"], button[aria-label="Play"]');
                if (btn) btn.click();
                else void audio.play();
            }
        } else if (cmd === 'pause') {
            if (audio && !audio.paused) {
                const btn = document.querySelector('.musicseerr-player-bar button[aria-label="Pause"], button[aria-label="Pause"]');
                if (btn) btn.click();
                else audio.pause();
            }
        } else if (cmd === 'next') {
            const btn = document.querySelector('.musicseerr-player-bar button[aria-label="Next"], button[aria-label="Next"], button[aria-label="Next track"]');
            if (btn) btn.click();
        } else if (cmd === 'previous') {
            const btn = document.querySelector('.musicseerr-player-bar button[aria-label="Previous"], button[aria-label="Previous"], button[aria-label="Previous track"]');
            if (btn) btn.click();
        } else if (cmd === 'fwd15' && audio && Number.isFinite(audio.duration)) {
            audio.currentTime = Math.min(audio.duration, audio.currentTime + 15);
            syncNativeMedia(true);
            showToast('+15s');
        } else if (cmd === 'back15' && audio) {
            audio.currentTime = Math.max(0, audio.currentTime - 15);
            syncNativeMedia(true);
            showToast('-15s');
        }
    }

    function seekTo(seconds) {
        const audio = trackedAudio || document.querySelector('audio');
        if (!audio || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
        audio.currentTime = Math.max(0, Math.min(audio.duration, Number(seconds) || 0));
        syncNativeMedia(true);
    }

    function back() {
        // 0. If typing in a text field, exit text input first
        if (isTextControl(document.activeElement)) {
            document.activeElement.blur();
            notifyTextInput(false);
            return true;
        }
        // 1. Close open HTML <dialog>
        const openDialog = document.querySelector('dialog[open]');
        if (openDialog && isVisible(openDialog)) {
            if (typeof openDialog.close === 'function') openDialog.close();
            setTimeout(() => ensureInitialFocus(), 120);
            return true;
        }
        // 2. Close NowPlayingModal / QueueDrawer / EqPanel / LyricsPanel
        const closeBtn = document.querySelector(
            'button[aria-label="Minimize Now Playing"], button[aria-label="Close queue"], button[aria-label="Close EQ"], button[aria-label="Close lyrics"], [role="dialog"] button[aria-label="Close"]'
        );
        if (closeBtn && isVisible(closeBtn)) {
            closeBtn.click();
            setTimeout(() => ensureInitialFocus(), 120);
            return true;
        }
        const modal = getActiveModalScope();
        if (modal) {
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
            setTimeout(() => ensureInitialFocus(), 120);
            return true;
        }
        // 3. Navigate back in SvelteKit history if not on Home
        if (location.pathname !== '/' && location.pathname !== '/login') {
            if (window.history.length > 1) {
                window.history.back();
            } else {
                navigateInApp('/');
            }
            return true;
        }
        return false;
    }

    // 4. Ambient Couch Mode: auto-open NowPlayingModal after 60s idle while playing
    setInterval(() => {
        if (!ambientEnabled) return;
        if (getActiveModalScope()) return;
        if (isTextControl(document.activeElement)) return;
        const audio = trackedAudio || document.querySelector('audio');
        if (!audio || audio.paused || audio.ended) return;
        if (Date.now() - lastActivity > 60000) {
            const expand = document.querySelector('button[aria-label="Expand Now Playing"]');
            if (expand && isVisible(expand)) {
                expand.click();
                setTimeout(() => ensureInitialFocus(), 180);
            }
        }
    }, 5000);

    window.songarrTvRemote = {
        onKey,
        setAmbient(val) {
            ambientEnabled = Boolean(val);
            lastActivity = Date.now();
        },
        touch() {
            lastActivity = Date.now();
        }
    };

    window.songarrTvApp = {
        openTab: navigateInApp,
        media,
        back,
        seekTo
    };
})();
