/*!
 * Calendly Coach embed widget.
 *
 * Inline:
 *   <div data-calendly-coach="yourname/discovery-call"></div>
 *   <script src="https://YOUR-APP/embed.js" async></script>
 *
 * Popup:
 *   <button onclick="CalendlyCoach.open('yourname/discovery-call')">Book a call</button>
 *
 * Listen for completed bookings:
 *   window.addEventListener('calendly-coach:booked', (e) => console.log(e.detail));
 */
(function () {
  'use strict';
  if (window.CalendlyCoach && window.CalendlyCoach.__loaded) return;

  var script = document.currentScript || document.querySelector('script[src*="embed.js"]');
  var ORIGIN = script ? new URL(script.src, window.location.href).origin : window.location.origin;
  var frames = [];

  function embedUrl(path) {
    var clean = String(path || '').replace(/^https?:\/\/[^/]+/i, '').replace(/^\/+|\/+$/g, '').replace(/^embed\//, '');
    var parts = clean.split('/').slice(0, 2).map(encodeURIComponent);
    return ORIGIN + '/embed/' + parts.join('/');
  }

  function createFrame(path) {
    var iframe = document.createElement('iframe');
    iframe.src = embedUrl(path);
    iframe.title = 'Schedule a meeting';
    iframe.loading = 'lazy';
    iframe.style.cssText = 'width:100%;min-height:640px;border:0;display:block;background:transparent;';
    frames.push(iframe);
    return iframe;
  }

  function mount(el) {
    if (el.getAttribute('data-calendly-coach-mounted')) return;
    var path = el.getAttribute('data-calendly-coach') || el.getAttribute('data-url');
    if (!path) return;
    el.setAttribute('data-calendly-coach-mounted', '1');
    el.appendChild(createFrame(path));
  }

  function init() {
    var nodes = document.querySelectorAll('[data-calendly-coach]');
    for (var i = 0; i < nodes.length; i++) mount(nodes[i]);
  }

  var overlay = null;
  function close() {
    if (!overlay) return;
    overlay.remove();
    overlay = null;
    document.removeEventListener('keydown', onKey);
  }
  function onKey(e) {
    if (e.key === 'Escape') close();
  }
  function open(path) {
    close();
    overlay = document.createElement('div');
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.style.cssText =
      'position:fixed;inset:0;z-index:2147483000;background:rgba(15,23,42,.55);display:flex;align-items:flex-start;justify-content:center;overflow:auto;padding:24px 12px;';
    var box = document.createElement('div');
    box.style.cssText = 'position:relative;width:100%;max-width:860px;background:#f8fafc;border-radius:14px;overflow:hidden;';
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('aria-label', 'Close');
    btn.textContent = '×';
    btn.style.cssText =
      'position:absolute;top:6px;right:10px;z-index:1;border:0;background:transparent;font-size:26px;line-height:1;cursor:pointer;color:#475569;';
    btn.onclick = close;
    box.appendChild(btn);
    box.appendChild(createFrame(path));
    overlay.appendChild(box);
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) close();
    });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(overlay);
    btn.focus();
  }

  window.addEventListener('message', function (event) {
    if (event.origin !== ORIGIN || !event.data || typeof event.data.type !== 'string') return;
    var frame = null;
    for (var i = 0; i < frames.length; i++) {
      if (frames[i].contentWindow === event.source) frame = frames[i];
    }
    if (!frame) return;
    if (event.data.type === 'calendly-coach:resize' && typeof event.data.height === 'number') {
      frame.style.height = Math.max(320, Math.min(4000, Math.ceil(event.data.height))) + 'px';
      frame.style.minHeight = '0';
    } else if (event.data.type === 'calendly-coach:booked') {
      window.dispatchEvent(new CustomEvent('calendly-coach:booked', { detail: event.data.booking }));
    }
  });

  window.CalendlyCoach = { __loaded: true, init: init, open: open, close: close };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
