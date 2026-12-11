(function () {
    'use strict';

    const FOCUSABLE = 'button:not([disabled]):not([hidden]):not([tabindex="-1"]), a[href]:not([hidden]):not([tabindex="-1"]), input:not([disabled]):not([type="hidden"]):not([hidden]):not([tabindex="-1"]), select:not([disabled]):not([hidden]):not([tabindex="-1"])';
    let lastMainFocus = null;
    let ambientEnabled = true;
    let lastActivity = Date.now();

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
            return t === 'text' || t === 'search' || t === 'email' || t === 'password' || t === 'url';
        }
        return false;
    }

    function isVisible(el) {
        if (!el || !el.isConnected || el.hidden || el.closest('[hidden]')) return false;
        const r = el.getBoundingClientRect();
        if (r.width < 4 || r.height < 4) return false;
        const st = window.getComputedStyle(el);
        return st.visibility !== 'hidden' && st.display !== 'none' && parseFloat(st.opacity) > 0;
    }

    function getCandidates() {
        return Array.prototype.filter.call(document.querySelectorAll(FOCUSABLE), isVisible);
    }

    function centerOf(r) {
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }

    function zoneOf(el) {
        if (!el || !el.closest) return 'main';
        if (el.closest('.sidebar')) return 'sidebar';
        if (el.closest('.player')) return 'player';
        return 'main';
    }

    function focusElement(el) {
        if (!el) return;
        if (zoneOf(el) === 'main') {
            lastMainFocus = el;
        }
        try {
            el.focus({ preventScroll: true });
        } catch {
            el.focus();
        }
        const r = el.getBoundingClientRect();
        const player = document.querySelector('.player');
        const bottomLimit = (player && !player.hidden && !document.body.classList.contains('full-player'))
            ? player.getBoundingClientRect().top - 20
            : window.innerHeight - 28;
        if (r.top < 28 || r.bottom > bottomLimit || r.left < 16 || r.right > window.innerWidth - 16) {
            el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'auto' });
        }
    }

    function moveFocus(dir) {
        const list = getCandidates();
        if (!list.length) return false;

        const active = document.activeElement;
        const from = (active && list.includes(active)) ? active : null;

        if (!from) {
            const preferred = document.querySelector('#screen [data-initial]') ||
                list.find(el => zoneOf(el) === 'main') ||
                list[0];
            focusElement(preferred);
            return true;
        }

        // Range slider ±10s seek on Left/Right
        if (from.tagName === 'INPUT' && from.type === 'range' && (dir === 'left' || dir === 'right')) {
            const delta = dir === 'right' ? 10 : -10;
            if (window.songarrTvApp && window.songarrTvApp.seekBy) {
                window.songarrTvApp.seekBy(delta);
            } else {
                const audio = document.querySelector('audio');
                if (audio && Number.isFinite(audio.duration) && audio.duration > 0) {
                    audio.currentTime = Math.max(0, Math.min(audio.duration, audio.currentTime + delta));
                }
            }
            return true;
        }

        const fromZone = zoneOf(from);

        if (dir === 'right' && fromZone === 'sidebar' && lastMainFocus &&
                document.contains(lastMainFocus) && isVisible(lastMainFocus)) {
            focusElement(lastMainFocus);
            return true;
        }

        if (dir === 'up' && fromZone === 'player' && lastMainFocus &&
                document.contains(lastMainFocus) && isVisible(lastMainFocus)) {
            focusElement(lastMainFocus);
            return true;
        }

        const fr = from.getBoundingClientRect();
        const fc = centerOf(fr);
        let best = null;
        let bestScore = Infinity;
        const edgeTol = 12;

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
            const score = Math.max(primary, 0) + secondary * (overlap > 0 ? 0.4 : 2.6) + (sameZone ? 0 : 100);
            if (score < bestScore) {
                bestScore = score;
                best = el;
            }
        }

        if (!best && dir === 'left' && fromZone === 'main') {
            const activeTab = document.querySelector('.sidebar button[aria-current="page"]');
            if (activeTab && isVisible(activeTab)) best = activeTab;
        }
        if (!best && dir === 'down' && fromZone === 'main') {
            const playBtn = document.querySelector('.player .player-toggle, .player .now-playing');
            if (playBtn && isVisible(playBtn)) best = playBtn;
        }

        if (best) {
            focusElement(best);
            return true;
        }
        return false;
    }

    function activateFocused() {
        const list = getCandidates();
        const active = (document.activeElement && list.includes(document.activeElement))
            ? document.activeElement
            : null;
        if (!active) {
            moveFocus('down');
            return;
        }
        active.classList.add('tv-pressed');
        setTimeout(() => active.classList.remove('tv-pressed'), 140);

        if (isTextControl(active)) {
            notifyTextInput(true);
            const r = active.getBoundingClientRect();
            const cx = r.left + r.width / 2;
            const cy = r.top + r.height / 2;
            if (window.SongArrTV && window.SongArrTV.tapAt && cx > 0 && cy > 0) {
                window.SongArrTV.tapAt(cx / window.innerWidth, cy / window.innerHeight);
            } else {
                active.focus();
                active.click();
            }
            return;
        }
        active.click();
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

    const DIR_MAP = {
        ArrowLeft: 'left',
        ArrowRight: 'right',
        ArrowUp: 'up',
        ArrowDown: 'down'
    };

    // Fallback for desktop browser testing or Bluetooth keyboards
    document.addEventListener('keydown', (e) => {
        lastActivity = Date.now();
        const dir = DIR_MAP[e.key];
        if (!dir) return;
        const active = document.activeElement;
        if (isTextControl(active) && (dir === 'left' || dir === 'right')) return;
        if (moveFocus(dir)) {
            e.preventDefault();
            e.stopPropagation();
        }
    }, true);

    document.addEventListener('focusin', (e) => {
        lastActivity = Date.now();
        const el = e.target;
        if (el && zoneOf(el) === 'main') {
            lastMainFocus = el;
        }
    }, true);

    document.addEventListener('focusout', (e) => {
        if (isTextControl(e.target)) {
            notifyTextInput(false);
        }
    }, true);

    document.addEventListener('click', () => {
        lastActivity = Date.now();
    }, true);

    // Auto-enter ambient full-screen Now Playing after 60s idle while actively playing
    setInterval(() => {
        if (!ambientEnabled) return;
        if (document.body.classList.contains('full-player')) return;
        if (!document.body.classList.contains('playing')) return;
        if (isTextControl(document.activeElement)) return;
        const audio = document.querySelector('audio');
        if (!audio || audio.paused || audio.ended) return;
        if (Date.now() - lastActivity > 60000 && window.songarrTvApp && window.songarrTvApp.openTab) {
            window.songarrTvApp.openTab('nowPlaying');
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
})();
