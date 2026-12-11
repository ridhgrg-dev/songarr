(function () {
    'use strict';
    if (window.__songarrTvAdapterLoaded) return;
    window.__songarrTvAdapterLoaded = true;

    // 1. Ensure 1280px desktop-grade CSS viewport on 16:9 Fire TV (maps 1080p/4K/720p to 1280x720)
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
        '[tabindex="0"]:not([disabled]):not([hidden])',
        'label.drawer-button:not([hidden])'
    ].join(', ');

    let lastMainFocus = null;
    let ambientEnabled = true;
    let lastActivity = Date.now();
    let lastNavAt = 0;
    let toastTimer = null;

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
        toastTimer = setTimeout(() => el.classList.remove('visible'), 3000);
    }

    function isVisible(el) {
        if (!el || el.hidden || el.closest('[hidden]') || el.closest('[aria-hidden="true"]')) return false;
        const r = el.getBoundingClientRect();
        if (r.width < 4 || r.height < 4) return false;
        const st = window.getComputedStyle(el);
        return st.visibility !== 'hidden' && st.display !== 'none' && parseFloat(st.opacity) > 0.05;
    }

    // Find topmost open modal/dialog/overlay so D-pad stays trapped inside it
    function getActiveModalScope() {
        const dialogs = Array.from(document.querySelectorAll('dialog[open]')).filter(isVisible);
        if (dialogs.length) return dialogs[dialogs.length - 1];

        // NowPlayingModal, QueueDrawer, EqPanel, LyricsPanel, AddToPlaylistModal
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
        return Array.prototype.filter.call(scope.querySelectorAll(FOCUSABLE), el => {
            if (!isVisible(el)) return false;
            // Ignore hidden mobile drawer checkbox
            if (el.id === 'main-drawer') return false;
            return true;
        });
    }

    function centerOf(r) {
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }

    function zoneOf(el) {
        if (!el || !el.closest) return 'main';
        if (el.closest('.songarr-sidebar') || el.closest('.drawer-side')) return 'sidebar';
        if (el.closest('.musicseerr-player-bar')) return 'player';
        if (el.closest('header.navbar')) return 'header';
        return 'main';
    }

    function focusElement(el, rapid) {
        if (!el) return;
        if (zoneOf(el) === 'main' && !getActiveModalScope()) {
            lastMainFocus = el;
        }
        try {
            el.focus({ preventScroll: true });
        } catch {
            el.focus();
        }
        const r = el.getBoundingClientRect();
        const header = document.querySelector('header.navbar');
        const playerBar = document.querySelector('.musicseerr-player-bar');
        const modal = getActiveModalScope();
        const topLimit = (!modal && header && isVisible(header))
            ? header.getBoundingClientRect().bottom + 14
            : 28;
        const bottomLimit = (!modal && playerBar && isVisible(playerBar))
            ? playerBar.getBoundingClientRect().top - 16
            : window.innerHeight - 28;

        if (r.top < topLimit || r.bottom > bottomLimit || r.left < 16 || r.right > window.innerWidth - 16) {
            el.scrollIntoView({
                block: 'center',
                inline: 'nearest',
                behavior: rapid ? 'auto' : 'smooth'
            });
        }
    }

    function moveFocus(dir, rapid) {
        const list = getCandidates();
        if (!list.length) return false;

        const active = document.activeElement;
        const from = (active && list.includes(active)) ? active : null;

        if (!from) {
            const preferred =
                list.find(el => zoneOf(el) === 'main') ||
                list.find(el => el.getAttribute('aria-current') === 'page') ||
                list[0];
            focusElement(preferred, rapid);
            return true;
        }

        const fromZone = zoneOf(from);
        const modal = getActiveModalScope();

        if (!modal && dir === 'right' && fromZone === 'sidebar' && lastMainFocus &&
                document.contains(lastMainFocus) && isVisible(lastMainFocus)) {
            focusElement(lastMainFocus, rapid);
            return true;
        }
        if (!modal && dir === 'up' && fromZone === 'player' && lastMainFocus &&
                document.contains(lastMainFocus) && isVisible(lastMainFocus)) {
            focusElement(lastMainFocus, rapid);
            return true;
        }

        const fr = from.getBoundingClientRect();
        const fc = centerOf(fr);
        let best = null;
        let bestScore = Infinity;
        const edgeTol = 14;

        for (let i = 0; i < list.length; i++) {
            const el = list[i];
            if (el === from) continue;
            const r = el.getBoundingClientRect();
            const c = centerOf(r);
            let primary = 0;
            let secondary = 0;

            if (dir === 'left') {
                if (c.x >= fc.x - 4 || r.right > fr.left + edgeTol) continue;
                primary = fr.left - r.right;
                secondary = Math.abs(c.y - fc.y);
            } else if (dir === 'right') {
                if (c.x <= fc.x + 4 || r.left < fr.right - edgeTol) continue;
                primary = r.left - fr.right;
                secondary = Math.abs(c.y - fc.y);
            } else if (dir === 'up') {
                if (c.y >= fc.y - 4 || r.bottom > fr.top + edgeTol) continue;
                primary = fr.top - r.bottom;
                secondary = Math.abs(c.x - fc.x);
            } else {
                if (c.y <= fc.y + 4 || r.top < fr.bottom - edgeTol) continue;
                primary = r.top - fr.bottom;
                secondary = Math.abs(c.x - fc.x);
            }

            const overlap = (dir === 'left' || dir === 'right')
                ? Math.min(r.bottom, fr.bottom) - Math.max(r.top, fr.top)
                : Math.min(r.right, fr.right) - Math.max(r.left, fr.left);
            const sameZone = fromZone === zoneOf(el);
            const score = Math.max(primary, 0) + secondary * (overlap > 0 ? 0.45 : 2.6) + (sameZone ? 0 : 110);
            if (score < bestScore) {
                bestScore = score;
                best = el;
            }
        }

        if (!best && !modal && dir === 'left' && fromZone === 'main') {
            const activeTab = document.querySelector('.songarr-sidebar a[aria-current="page"], .songarr-sidebar a[href="/"]');
            if (activeTab && isVisible(activeTab)) best = activeTab;
        }

        if (best) {
            focusElement(best, rapid);
            return true;
        }
        return false;
    }

    const DIR_MAP = {
        ArrowLeft: 'left',
        ArrowRight: 'right',
        ArrowUp: 'up',
        ArrowDown: 'down'
    };

    document.addEventListener('keydown', (e) => {
        const now = Date.now();
        lastActivity = now;

        // Ensure Enter / Space triggers role="button" or label.drawer-button cleanly
        if (e.key === 'Enter') {
            const active = document.activeElement;
            if (active && (active.getAttribute('role') === 'button' || active.matches('label.drawer-button'))) {
                e.preventDefault();
                active.click();
                return;
            }
        }

        const dir = DIR_MAP[e.key];
        if (!dir) return;

        const active = document.activeElement;
        if (active && active.tagName === 'SELECT' && (dir === 'up' || dir === 'down')) {
            return;
        }
        if (active && active.tagName === 'INPUT') {
            if (active.type === 'range' && (dir === 'left' || dir === 'right')) {
                e.preventDefault();
                const min = parseFloat(active.min || '0');
                const max = parseFloat(active.max || '100');
                const cur = parseFloat(active.value || '0');
                const step = max > 10 ? Math.max(5, Math.round((max - min) / 30)) : Math.max(0.05, (max - min) / 20);
                const nextVal = Math.max(min, Math.min(max, cur + (dir === 'right' ? step : -step)));
                active.value = String(nextVal);
                active.dispatchEvent(new Event('input', { bubbles: true }));
                active.dispatchEvent(new Event('change', { bubbles: true }));
                return;
            }
            if ((active.type === 'text' || active.type === 'search' || active.type === 'password' || active.type === 'email' || active.type === 'url') &&
                    (dir === 'left' || dir === 'right')) {
                const start = active.selectionStart;
                const end = active.selectionEnd;
                const len = (active.value || '').length;
                if ((dir === 'left' && typeof start === 'number' && start > 0) ||
                        (dir === 'right' && typeof end === 'number' && end < len)) {
                    return;
                }
            }
        }

        const rapid = Boolean(e.repeat) || (now - lastNavAt < 220);
        lastNavAt = now;
        if (moveFocus(dir, rapid)) {
            e.preventDefault();
            e.stopPropagation();
        }
    }, true);

    document.addEventListener('focusin', (e) => {
        lastActivity = Date.now();
        const el = e.target;
        if (el && zoneOf(el) === 'main' && !getActiveModalScope()) {
            lastMainFocus = el;
        }
    }, true);

    document.addEventListener('click', () => {
        lastActivity = Date.now();
    }, true);

    // Ensure labels/cards with drawer-button are keyboard-focusable
    function makeTvFocusable() {
        document.querySelectorAll('label.drawer-button:not([tabindex])').forEach(el => {
            el.setAttribute('tabindex', '0');
        });
    }
    makeTvFocusable();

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
        audio.addEventListener('timeupdate', () => syncNativeMedia(false));
        syncNativeMedia(true);
    }

    bindAudioElement();
    const observer = new MutationObserver(() => {
        makeTvFocusable();
        bindAudioElement();
    });
    observer.observe(document.body, { childList: true, subtree: true });

    // 3. Desktop-compatible navigation, media commands, and Back handling
    function navigateInApp(routePath) {
        if (routePath === 'nowPlaying') {
            const expand = document.querySelector('button[aria-label="Expand Now Playing"], button[aria-label^="Open Now Playing"]');
            if (expand) {
                expand.click();
                return true;
            }
            showToast('Start playing a track to open Now Playing');
            return false;
        }
        if (routePath === 'search') {
            const input = document.querySelector('#navbar-suggest, input[type="search"], input[placeholder*="Search"]');
            if (input && isVisible(input)) {
                focusElement(input, true);
                return true;
            }
            const modal = document.getElementById('search_modal');
            if (modal && typeof modal.showModal === 'function') {
                modal.showModal();
                return true;
            }
            return false;
        }
        const path = routePath.startsWith('/') ? routePath : '/' + routePath;
        const link = document.querySelector('a[href="' + path + '"]');
        if (link && link.getAttribute('aria-disabled') !== 'true') {
            link.click();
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
        // 1. Close open HTML <dialog>
        const openDialog = document.querySelector('dialog[open]');
        if (openDialog && isVisible(openDialog)) {
            if (typeof openDialog.close === 'function') openDialog.close();
            return true;
        }
        // 2. Close NowPlayingModal / QueueDrawer / EqPanel / LyricsPanel
        const closeBtn = document.querySelector(
            'button[aria-label="Minimize Now Playing"], button[aria-label="Close queue"], button[aria-label="Close EQ"], button[aria-label="Close lyrics"], [role="dialog"] button[aria-label="Close"]'
        );
        if (closeBtn && isVisible(closeBtn)) {
            closeBtn.click();
            return true;
        }
        const modal = getActiveModalScope();
        if (modal) {
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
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
        const active = document.activeElement;
        if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) return;
        const audio = trackedAudio || document.querySelector('audio');
        if (!audio || audio.paused || audio.ended) return;
        if (Date.now() - lastActivity > 60000) {
            const expand = document.querySelector('button[aria-label="Expand Now Playing"]');
            if (expand && isVisible(expand)) {
                expand.click();
            }
        }
    }, 5000);

    window.songarrTvRemote = {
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
