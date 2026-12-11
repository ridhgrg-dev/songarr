(function () {
    'use strict';

    const FOCUSABLE = 'button:not([disabled]):not([hidden]):not([tabindex="-1"]), a[href]:not([hidden]):not([tabindex="-1"]), input:not([disabled]):not([type="hidden"]):not([hidden]):not([tabindex="-1"]), select:not([disabled]):not([hidden]):not([tabindex="-1"])';
    let lastMainFocus = null;
    let ambientEnabled = true;
    let lastActivity = Date.now();
    let lastNavAt = 0;

    function isVisible(el) {
        if (!el || el.hidden || el.closest('[hidden]')) return false;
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

    function focusElement(el, rapid) {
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
            ? player.getBoundingClientRect().top - 24
            : window.innerHeight - 36;
        if (r.top < 36 || r.bottom > bottomLimit || r.left < 20 || r.right > window.innerWidth - 20) {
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
            const preferred = document.querySelector('#screen [data-initial]') ||
                list.find(el => zoneOf(el) === 'main') ||
                list[0];
            focusElement(preferred, rapid);
            return true;
        }

        const fromZone = zoneOf(from);

        // Moving right from sidebar restores last focused main element when still visible
        if (dir === 'right' && fromZone === 'sidebar' && lastMainFocus &&
                document.contains(lastMainFocus) && isVisible(lastMainFocus)) {
            focusElement(lastMainFocus, rapid);
            return true;
        }

        // Moving up from mini-player restores last focused main element when still visible
        if (dir === 'up' && fromZone === 'player' && lastMainFocus &&
                document.contains(lastMainFocus) && isVisible(lastMainFocus)) {
            focusElement(lastMainFocus, rapid);
            return true;
        }

        const fr = from.getBoundingClientRect();
        const fc = centerOf(fr);
        let best = null;
        let bestScore = Infinity;

        // Tolerance accounts for 1.045x focus scale on cards/tiles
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
            const score = Math.max(primary, 0) + secondary * (overlap > 0 ? 0.45 : 2.6) + (sameZone ? 0 : 120);
            if (score < bestScore) {
                bestScore = score;
                best = el;
            }
        }

        // Fallback: pressing Left from main content with nothing to the left enters the active sidebar tab
        if (!best && dir === 'left' && fromZone === 'main') {
            const activeTab = document.querySelector('.sidebar button[aria-current="page"]');
            if (activeTab && isVisible(activeTab)) {
                best = activeTab;
            }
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
        const dir = DIR_MAP[e.key];
        if (!dir) return;

        const active = document.activeElement;
        if (active && active.tagName === 'SELECT' && (dir === 'up' || dir === 'down')) {
            return;
        }
        if (active && active.tagName === 'INPUT') {
            if (active.type === 'range' && (dir === 'left' || dir === 'right')) {
                e.preventDefault();
                const delta = dir === 'right' ? 10 : -10;
                if (window.songarrTvApp && window.songarrTvApp.seekBy) {
                    window.songarrTvApp.seekBy(delta);
                } else {
                    const audio = document.querySelector('audio');
                    if (audio && Number.isFinite(audio.duration) && audio.duration > 0) {
                        audio.currentTime = Math.max(0, Math.min(audio.duration, audio.currentTime + delta));
                    }
                }
                return;
            }
            if ((active.type === 'text' || active.type === 'search' || active.type === 'password' || active.type === 'email') &&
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
        if (el && zoneOf(el) === 'main') {
            lastMainFocus = el;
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
        const active = document.activeElement;
        if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) return;
        const audio = document.querySelector('audio');
        if (!audio || audio.paused || audio.ended) return;
        if (Date.now() - lastActivity > 60000 && window.songarrTvApp && window.songarrTvApp.openTab) {
            window.songarrTvApp.openTab('nowPlaying');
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
})();
