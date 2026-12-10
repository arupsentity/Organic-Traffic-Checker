/**
 * First-party tracking script served at /t/ote.js (~2 KB).
 * - Cookieless by default: no cookies, no persistent IDs; the server derives a daily-rotating hash.
 * - A random first-party ID (localStorage) is used only after consent (data-consent="required", default)
 *   or when the site operator has configured data-consent="not-required" for jurisdictions where that is lawful.
 * - Honours Do Not Track / Global Privacy Control by never storing an ID.
 * - Sends: page URL, referrer, title, screen width, language, engaged time and custom events. No form data, no IPs stored.
 */
export const TRACKER_JS = String.raw`/*! Organic Traffic Engine first-party analytics */
(function () {
  'use strict';
  var s = document.currentScript;
  if (!s || window.__ote_loaded) return;
  window.__ote_loaded = true;
  var site = s.getAttribute('data-site');
  if (!site || location.protocol === 'file:') return;
  var endpoint = new URL(s.src).origin + '/t/collect';
  var mode = (s.getAttribute('data-consent') || 'required').toLowerCase();
  var optOut = navigator.doNotTrack === '1' || window.doNotTrack === '1' || navigator.globalPrivacyControl === true;
  var VID = 'ote_vid', CONSENT = 'ote_consent';
  function ls(k, v) { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { return null; } }
  function rand() { var a = new Uint8Array(16); (window.crypto || window.msCrypto).getRandomValues(a); return Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); }
  function consented() { return mode === 'not-required' || ls(CONSENT) === '1' || window.__oteConsent === true; }
  function visitorId() {
    if (optOut || mode === 'none' || !consented()) return null;
    var v = ls(VID); if (!v) { v = rand(); ls(VID, v); } return v;
  }
  function send(type, extra) {
    var d = { s: site, t: type, u: location.href, r: document.referrer || null, ti: document.title.slice(0, 300), w: screen && screen.width || null,
      l: navigator.language || null, v: visitorId(), wd: navigator.webdriver === true };
    for (var k in extra) d[k] = extra[k];
    var body = JSON.stringify(d);
    try {
      if (navigator.sendBeacon && navigator.sendBeacon(endpoint, new Blob([body], { type: 'text/plain' }))) return;
    } catch (e) {}
    try { fetch(endpoint, { method: 'POST', body: body, keepalive: true, mode: 'cors', credentials: 'omit', headers: { 'Content-Type': 'text/plain' } }); } catch (e) {}
  }
  var visibleSince = document.visibilityState === 'visible' ? Date.now() : null, engaged = 0, maxScroll = 0, lastPath = location.pathname + location.search;
  function onScroll() {
    var h = document.documentElement, b = document.body;
    var pct = Math.round(((h.scrollTop || b.scrollTop) + h.clientHeight) / Math.max(1, (h.scrollHeight || b.scrollHeight)) * 100);
    if (pct > maxScroll) maxScroll = Math.min(100, pct);
  }
  function flush() {
    if (visibleSince) { engaged += Date.now() - visibleSince; visibleSince = null; }
    if (engaged >= 1000) send('engagement', { e: engaged, sd: maxScroll });
    engaged = 0;
  }
  function pageview() { maxScroll = 0; engaged = 0; visibleSince = document.visibilityState === 'visible' ? Date.now() : null; onScroll(); send('pageview', {}); }
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') flush(); else visibleSince = Date.now();
  });
  window.addEventListener('pagehide', flush);
  window.addEventListener('scroll', onScroll, { passive: true });
  function spa() { var p = location.pathname + location.search; if (p !== lastPath) { flush(); lastPath = p; pageview(); } }
  ['pushState', 'replaceState'].forEach(function (fn) {
    var orig = history[fn]; history[fn] = function () { var r = orig.apply(this, arguments); setTimeout(spa, 0); return r; };
  });
  window.addEventListener('popstate', spa);
  window.ote = {
    track: function (name, props) { send('event', { n: String(name).slice(0, 60), p: props || null }); },
    consent: function (granted) { if (granted) { ls(CONSENT, '1'); } else { ls(CONSENT, null); ls(VID, null); } },
    optOut: optOut
  };
  if (document.prerendering) document.addEventListener('prerenderingchange', pageview, { once: true });
  else pageview();
})();
`;

export function snippetHtml(publicBaseUrl: string, siteKey: string, consent: 'required' | 'not-required' | 'none' = 'required'): string {
  return `<script defer src="${publicBaseUrl}/t/ote.js" data-site="${siteKey}"${consent !== 'required' ? ` data-consent="${consent}"` : ''}></script>`;
}
