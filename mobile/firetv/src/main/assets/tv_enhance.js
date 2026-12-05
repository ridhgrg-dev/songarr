(function () {
  if (window.__songarrTv) return;
  window.__songarrTv = true;

  // 1. 10-foot layout: scale cleanly to fit 1360 CSS px edge-to-edge inside Fire TV's display (zero right-edge clipping).
  function fixViewport() {
    var m = document.querySelector('meta[name="viewport"]');
    if (!m) {
      m = document.createElement('meta');
      m.name = 'viewport';
      document.head.appendChild(m);
    }
    var targetW = 1360;
    var cssW = (window.screen && window.screen.width > 0 && window.screen.width < targetW) ? window.screen.width : 960;
    var scale = Math.min(1, Math.floor((cssW / targetW) * 1000) / 1000);
    var want = 'width=' + targetW + ', initial-scale=' + scale + ', minimum-scale=' + scale + ', maximum-scale=' + scale + ', user-scalable=no';
    if (m.content !== want) m.content = want;
  }
  fixViewport();

  // 2. TV performance CSS: backdrop-filter blur is very expensive on Fire TV GPUs,
  //    so glass surfaces become tinted, near-opaque panels that keep the look but render fast.
  var css = [
    '*,*::before,*::after{backdrop-filter:none!important;-webkit-backdrop-filter:none!important;scroll-behavior:auto!important}',
    'html,body{overscroll-behavior:none}',
    '.musicseerr-topbar,.player-client-header{background:rgba(9,14,28,.96)!important}',
    '.songarr-sidebar{background:linear-gradient(180deg,rgba(18,27,48,.97),rgba(9,14,26,.98))!important}',
    '.musicseerr-player-bar{background:linear-gradient(160deg,rgba(28,40,70,.97),rgba(12,19,36,.98))!important}',
    '.card,.liquid-glass{background:linear-gradient(155deg,rgba(30,44,74,.88),rgba(12,19,36,.94))!important}',
    '.liquid-glass-subtle{background:rgba(20,30,52,.85)!important}',
    '.modal-box,.dropdown-content{background:rgba(16,24,42,.98)!important}',
    '.musicseerr-bottom-nav{display:none!important}',
    'kbd,.kbd{display:none!important}',
    '.stagger-fade-in>*,.discover-section-enter>*,.scroll-reveal{animation:none!important;opacity:1!important;transform:none!important}',
    '.skeleton-shimmer::after{animation:none!important}',
    // Big, unmistakable D-pad focus ring
    ':focus{outline:none!important}',
    '.tv-focus{outline:4px solid #38bdf8!important;outline-offset:3px!important;',
    'box-shadow:0 0 0 8px rgba(56,189,248,.25),0 0 28px rgba(139,92,246,.45)!important;',
    'border-radius:14px;transform:scale(1.04);transition:transform .12s ease,box-shadow .12s ease!important;z-index:5;position:relative}',
    '.musicseerr-player-bar .tv-focus,.songarr-sidebar .tv-focus{transform:none}'
  ].join('');
  var style = document.createElement('style');
  style.id = 'songarr-tv-style';
  style.textContent = css;
  document.head.appendChild(style);

  // 3. Spatial D-pad navigation (WebView has none by default for web apps).
  var SELECTOR = 'a[href],button:not([disabled]),input:not([type=hidden]):not([disabled]),select,textarea,' +
    '[tabindex]:not([tabindex="-1"]),[role="button"],[role="tab"],[role="option"],summary';

  function visible(el) {
    var r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    if (r.bottom < -2000 || r.top > window.innerHeight + 2000) return false;
    var s = window.getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none' || parseFloat(s.opacity) === 0) return false;
    if (el.closest('[inert],[aria-hidden="true"]')) return false;
    return true;
  }

  function candidates() {
    var open = document.querySelector('dialog[open] .modal-box, .modal-open .modal-box');
    var root = open || document;
    return Array.prototype.filter.call(root.querySelectorAll(SELECTOR), visible);
  }

  var current = null;
  function setFocus(el) {
    if (!el) return;
    if (current && current !== el) current.classList.remove('tv-focus');
    current = el;
    el.classList.add('tv-focus');
    try { el.focus({ preventScroll: true }); } catch (e) { el.focus(); }
    var r = el.getBoundingClientRect();
    var margin = 140;
    if (r.top < margin || r.bottom > window.innerHeight - margin ||
        r.left < 0 || r.right > window.innerWidth) {
      el.scrollIntoView({ block: 'center', inline: 'nearest' });
    }
  }

  function center(r) { return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }

  function move(dir) {
    var list = candidates();
    if (!list.length) return false;
    var from = (current && document.contains(current) && visible(current)) ? current : null;
    if (!from) {
      var main = list.filter(function (e) { return !e.closest('.songarr-sidebar'); });
      setFocus((main.length ? main : list).sort(function (a, b) {
        var ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
        return Math.abs(ra.top) - Math.abs(rb.top) || ra.left - rb.left;
      })[0]);
      return true;
    }
    var fr = from.getBoundingClientRect(), fc = center(fr);
    var best = null, bestScore = Infinity;
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      if (el === from || from.contains(el) || el.contains(from)) continue;
      var r = el.getBoundingClientRect(), c = center(r);
      var dx = c.x - fc.x, dy = c.y - fc.y, primary, secondary;
      if (dir === 'left') { if (r.right > fr.left + 4) continue; primary = fr.left - r.right; secondary = Math.abs(dy); }
      else if (dir === 'right') { if (r.left < fr.right - 4) continue; primary = r.left - fr.right; secondary = Math.abs(dy); }
      else if (dir === 'up') { if (r.bottom > fr.top + 4) continue; primary = fr.top - r.bottom; secondary = Math.abs(dx); }
      else { if (r.top < fr.bottom - 4) continue; primary = r.top - fr.bottom; secondary = Math.abs(dx); }
      var overlap = (dir === 'left' || dir === 'right')
        ? Math.min(r.bottom, fr.bottom) - Math.max(r.top, fr.top)
        : Math.min(r.right, fr.right) - Math.max(r.left, fr.left);
      var score = Math.max(primary, 0) + secondary * (overlap > 0 ? 0.6 : 2.5);
      if (score < bestScore) { bestScore = score; best = el; }
    }
    if (best) { setFocus(best); return true; }
    if (dir === 'up') { window.scrollBy(0, -window.innerHeight * 0.6); return true; }
    if (dir === 'down') { window.scrollBy(0, window.innerHeight * 0.6); return true; }
    return false;
  }

  var KEYS = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
  document.addEventListener('keydown', function (e) {
    var dir = KEYS[e.key];
    var a = document.activeElement;
    var typing = a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA') && a.type !== 'checkbox' && a.type !== 'range';
    if (dir) {
      if (typing && (dir === 'left' || dir === 'right')) return;
      if (a && a.tagName === 'SELECT') return;
      if (a && a.type === 'range' && (dir === 'left' || dir === 'right')) return;
      if (move(dir)) { e.preventDefault(); e.stopPropagation(); }
      return;
    }
    if (e.key === 'Enter' && current && document.contains(current) && !typing) {
      var tag = current.tagName;
      if (tag !== 'A' && tag !== 'BUTTON' && tag !== 'INPUT' && tag !== 'SELECT' && tag !== 'SUMMARY') {
        e.preventDefault();
        current.click();
      }
    }
  }, true);

  document.addEventListener('focusin', function (e) {
    if (e.target && e.target.matches && e.target.matches(SELECTOR)) {
      if (current && current !== e.target) current.classList.remove('tv-focus');
      current = e.target;
      current.classList.add('tv-focus');
    }
  }, true);

  // 4. Keep focus valid across SPA page changes.
  var lastPath = location.pathname;
  setInterval(function () {
    fixViewport();
    if (!document.getElementById('songarr-tv-style')) document.head.appendChild(style);
    if (location.pathname !== lastPath) {
      lastPath = location.pathname;
      current = null;
      setTimeout(function () { move('down'); }, 600);
    } else if (!current || !document.contains(current)) {
      current = null;
    }
  }, 700);

  setTimeout(function () { if (!current) move('down'); }, 900);

  window.__songarrTvPlayPause = function () {
    var b = document.querySelector('button[aria-label="Play"],button[aria-label="Pause"]');
    if (b) { b.click(); return; }
    var au = document.querySelector('audio');
    if (au) { au.paused ? au.play() : au.pause(); }
  };
})();
