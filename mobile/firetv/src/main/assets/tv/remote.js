(function () {
    'use strict';

    const FOCUSABLE = 'button:not([disabled]):not([hidden]):not([tabindex="-1"]), a[href]:not([hidden]):not([tabindex="-1"]), input:not([disabled]):not([type="hidden"]):not([hidden]):not([tabindex="-1"]), select:not([disabled]):not([hidden]):not([tabindex="-1"])';
    let lastMainFocus = null;
    let ambientEnabled = true;
    let lastActivity = Date.now();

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

    function focusElement(el) {
        if (!el) return;
        if (!el.closest('.sidebar') && !el.closest('.player')) {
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
            el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
        }
    }

    function moveFocus(dir) {
        const list = getCandidates();
        if (!list.length) return false;

        const active = document.activeElement;
        const from = (active && list.includes(active)) ? active : null;

        if (!from) {
            const preferred = document.querySelector('#screen [data-initial]') ||
                list.find(el => el.closest('#screen')) ||
                list[0];
            focusElement(preferred);
            return true;
        }

        // Moving right from sidebar restores last focused main element when still visible
        if (dir === 'right' && from.closest('.sidebar') && lastMainFocus &&
                document.contains(lastMainFocus) && isVisible(lastMainFocus)) {
            focusElement(lastMainFocus);
            return true;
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
                if (r.right > fr.left + 8) continue;
                primary = fr.left - r.right;
                secondary = Math.abs(c.y - fc.y);
            } else if (dir === 'right') {
                if (r.left < fr.right - 8) continue;
                primary = r.left - fr.right;
                secondary = Math.abs(c.y - fc.y);
            } else if (dir === 'up') {
                if (r.bottom > fr.top + 8) continue;
                primary = fr.top - r.bottom;
                secondary = Math.abs(c.x - fc.x);
            } else {
                if (r.top < fr.bottom - 8) continue;
                primary = r.top - fr.bottom;
                secondary = Math.abs(c.x - fc.x);
            }

            const overlap = (dir === 'left' || dir === 'right')
                ? Math.min(r.bottom, fr.bottom) - Math.max(r.top, fr.top)
                : Math.min(r.right, fr.right) - Math.max(r.left, fr.left);
            const sameZone = Boolean(from.closest('.sidebar')) === Boolean(el.closest('.sidebar')) &&
                Boolean(from.closest('.player')) === Boolean(el.closest('.player'));
            const score = Math.max(primary, 0) + secondary * (overlap > 0 ? 0.45 : 2.6) + (sameZone ? 0 : 120);
            if (score < bestScore) {
                bestScore = score;
                best = el;
            }
        }

        if (best) {
            focusElement(best);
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
        lastActivity = Date.now();
        const dir = DIR_MAP[e.key];
        if (!dir) return;

        const active = document.activeElement;
        if (active && active.tagName === 'INPUT') {
            if (active.type === 'range' && (dir === 'left' || dir === 'right')) {
                e.preventDefault();
                const audio = document.querySelector('audio');
                if (audio && Number.isFinite(audio.duration) && audio.duration > 0) {
                    const delta = dir === 'right' ? 10 : -10;
                    audio.currentTime = Math.max(0, Math.min(audio.duration, audio.currentTime + delta));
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

        if (moveFocus(dir)) {
            e.preventDefault();
            e.stopPropagation();
        }
    }, true);

    document.addEventListener('focusin', (e) => {
        lastActivity = Date.now();
        const el = e.target;
        if (el && el.closest && !el.closest('.sidebar') && !el.closest('.player')) {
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
