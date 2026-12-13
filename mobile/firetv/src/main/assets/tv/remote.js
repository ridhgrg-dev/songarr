(function () {
    'use strict';

    const FOCUSABLE = 'button:not([disabled]):not([hidden]):not([tabindex="-1"]), a[href]:not([hidden]):not([tabindex="-1"]), input:not([disabled]):not([type="hidden"]):not([hidden]):not([tabindex="-1"]), select:not([disabled]):not([hidden]):not([tabindex="-1"])';
    let lastMainFocus = null;
    let ambientEnabled = true;
    let lastActivity = Date.now();
    let sidebarEl = null;
    let playerEl = null;

    function getSidebar() {
        return sidebarEl || (sidebarEl = document.querySelector('.sidebar'));
    }

    function getPlayer() {
        return playerEl || (playerEl = document.querySelector('.player'));
    }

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

    function isFastVisible(el) {
        if (!el || !el.isConnected || el.hidden) return false;
        if (el.offsetWidth < 4 || el.offsetHeight < 4) return false;
        return !el.closest('[hidden]');
    }

    function zoneOf(el) {
        if (!el) return 'main';
        const sb = getSidebar();
        if (sb && sb.contains(el)) return 'sidebar';
        const pl = getPlayer();
        if (pl && pl.contains(el)) return 'player';
        return 'main';
    }

    function collectCandidates() {
        const nodes = document.querySelectorAll(FOCUSABLE);
        const out = [];
        for (let i = 0; i < nodes.length; i++) {
            const el = nodes[i];
            if (el.hidden || el.offsetWidth < 4 || el.offsetHeight < 4) continue;
            const r = el.getBoundingClientRect();
            if (r.width < 4 || r.height < 4) continue;
            out.push({
                el,
                r,
                cx: r.left + r.width * 0.5,
                cy: r.top + r.height * 0.5,
                zone: zoneOf(el)
            });
        }
        return out;
    }

    function focusElement(el, cachedRect) {
        if (!el) return;
        const zone = zoneOf(el);
        if (zone === 'main') {
            lastMainFocus = el;
        }
        try {
            el.focus({ preventScroll: true });
        } catch {
            el.focus();
        }
        if (zone !== 'main') return;
        const r = cachedRect || el.getBoundingClientRect();
        if (el.closest('.genre-strip')) {
            el.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'auto' });
            return;
        }
        const pl = getPlayer();
        const bottomLimit = (pl && !pl.hidden && !document.body.classList.contains('full-player'))
            ? window.innerHeight - pl.offsetHeight - 18
            : window.innerHeight - 24;
        if (r.top < 28) {
            window.scrollBy(0, r.top - 56);
        } else if (r.bottom > bottomLimit) {
            window.scrollBy(0, r.bottom - bottomLimit + 28);
        }
    }

    function moveFocus(dir) {
        const active = document.activeElement;

        // Range slider ±10s seek on Left/Right (skip full DOM scan)
        if (active && active.tagName === 'INPUT' && active.type === 'range' && (dir === 'left' || dir === 'right')) {
            const delta = dir === 'right' ? 10 : -10;
            if (window.songarrTvApp && window.songarrTvApp.seekBy) {
                window.songarrTvApp.seekBy(delta);
            }
            return true;
        }

        const activeValid = active && active !== document.body && isFastVisible(active);
        const fromZone = activeValid ? zoneOf(active) : null;

        // Fast zone jump: sidebar -> lastMainFocus, player -> lastMainFocus (zero full-page scan)
        if (dir === 'right' && fromZone === 'sidebar' && lastMainFocus && isFastVisible(lastMainFocus)) {
            focusElement(lastMainFocus);
            return true;
        }
        if (dir === 'up' && fromZone === 'player' && lastMainFocus && isFastVisible(lastMainFocus)) {
            focusElement(lastMainFocus);
            return true;
        }

        // O(1) fast-path inside grids, lists, sidebar nav, and horizontal bars (zero querySelectorAll)
        if (activeValid && active.parentElement) {
            const parent = active.parentElement;
            const cls = parent.classList;
            if (cls.contains('albums') || cls.contains('artist-grid') || cls.contains('mix-grid') || cls.contains('mix-cards')) {
                const kids = parent.children;
                const len = kids.length;
                let idx = -1;
                for (let i = 0; i < len; i++) {
                    if (kids[i] === active) { idx = i; break; }
                }
                if (idx >= 0) {
                    const top0 = kids[0].offsetTop;
                    let cols = 1;
                    while (cols < len && Math.abs(kids[cols].offsetTop - top0) < 8) cols++;
                    let nextIdx = -1;
                    if (dir === 'right' && (idx % cols) < cols - 1 && idx + 1 < len) nextIdx = idx + 1;
                    else if (dir === 'left' && (idx % cols) > 0) nextIdx = idx - 1;
                    else if (dir === 'down' && idx + cols < len) nextIdx = idx + cols;
                    else if (dir === 'up' && idx - cols >= 0) nextIdx = idx - cols;
                    if (nextIdx >= 0 && !kids[nextIdx].disabled && isFastVisible(kids[nextIdx])) {
                        focusElement(kids[nextIdx]);
                        return true;
                    }
                }
            } else if ((dir === 'up' || dir === 'down') && (cls.contains('track-list') || (fromZone === 'sidebar' && parent.tagName === 'NAV'))) {
                let sib = dir === 'down' ? active.nextElementSibling : active.previousElementSibling;
                while (sib) {
                    if (sib.tagName === 'BUTTON' && !sib.disabled && isFastVisible(sib)) {
                        focusElement(sib);
                        return true;
                    }
                    sib = dir === 'down' ? sib.nextElementSibling : sib.previousElementSibling;
                }
            } else if ((dir === 'left' || dir === 'right') && (cls.contains('genre-strip') || cls.contains('library-orders') || cls.contains('transport'))) {
                let sib = dir === 'right' ? active.nextElementSibling : active.previousElementSibling;
                while (sib) {
                    if (sib.tagName === 'BUTTON' && !sib.disabled && isFastVisible(sib)) {
                        focusElement(sib);
                        return true;
                    }
                    sib = dir === 'right' ? sib.nextElementSibling : sib.previousElementSibling;
                }
            }
        }

        const list = collectCandidates();
        if (!list.length) return false;

        let fromItem = null;
        if (activeValid) {
            for (let i = 0; i < list.length; i++) {
                if (list[i].el === active) {
                    fromItem = list[i];
                    break;
                }
            }
        }

        if (!fromItem) {
            const preferred = document.querySelector('#screen [data-initial]');
            if (preferred && isFastVisible(preferred)) {
                focusElement(preferred);
                return true;
            }
            const firstMain = list.find(item => item.zone === 'main') || list[0];
            focusElement(firstMain.el, firstMain.r);
            return true;
        }

        const fr = fromItem.r;
        const fcx = fromItem.cx;
        const fcy = fromItem.cy;
        const fZone = fromItem.zone;
        let best = null;
        let bestScore = Infinity;
        const edgeTol = 12;

        for (let i = 0; i < list.length; i++) {
            const item = list[i];
            if (item === fromItem) continue;
            const r = item.r;
            let primary = 0;
            let secondary = 0;

            if (dir === 'left') {
                if (item.cx >= fcx - 4 || r.right > fr.left + edgeTol) continue;
                primary = fr.left - r.right;
                secondary = Math.abs(item.cy - fcy);
            } else if (dir === 'right') {
                if (item.cx <= fcx + 4 || r.left < fr.right - edgeTol) continue;
                primary = r.left - fr.right;
                secondary = Math.abs(item.cy - fcy);
            } else if (dir === 'up') {
                if (item.cy >= fcy - 4 || r.bottom > fr.top + edgeTol) continue;
                primary = fr.top - r.bottom;
                secondary = Math.abs(item.cx - fcx);
            } else {
                if (item.cy <= fcy + 4 || r.top < fr.bottom - edgeTol) continue;
                primary = r.top - fr.bottom;
                secondary = Math.abs(item.cx - fcx);
            }

            const overlap = (dir === 'left' || dir === 'right')
                ? Math.min(r.bottom, fr.bottom) - Math.max(r.top, fr.top)
                : Math.min(r.right, fr.right) - Math.max(r.left, fr.left);
            const score = (primary > 0 ? primary : 0) + secondary * (overlap > 0 ? 0.4 : 2.6) + (fZone === item.zone ? 0 : 100);
            if (score < bestScore) {
                bestScore = score;
                best = item;
            }
        }

        if (!best && dir === 'left' && fZone === 'main') {
            const activeTab = document.querySelector('.sidebar button[aria-current="page"]');
            if (activeTab && isFastVisible(activeTab)) {
                focusElement(activeTab);
                return true;
            }
        }
        if (!best && dir === 'down' && fZone === 'main') {
            const playBtn = document.querySelector('.player .player-toggle, .player .now-playing');
            if (playBtn && isFastVisible(playBtn)) {
                focusElement(playBtn);
                return true;
            }
        }

        if (best) {
            focusElement(best.el, best.r);
            return true;
        }
        return false;
    }

    function activateFocused() {
        const active = document.activeElement;
        if (!active || active === document.body || !isFastVisible(active)) {
            moveFocus('down');
            return;
        }
        active.classList.add('tv-pressed');
        setTimeout(() => active.classList.remove('tv-pressed'), 120);

        if (isTextControl(active)) {
            notifyTextInput(true);
            const r = active.getBoundingClientRect();
            const cx = r.left + r.width * 0.5;
            const cy = r.top + r.height * 0.5;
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
        if (!document.body.classList.contains('audio-playing')) return;
        if (isTextControl(document.activeElement)) return;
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
