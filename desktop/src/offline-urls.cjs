'use strict';
// The screens use three small web services. Offline, the app sends those
// requests to its own local stand-ins instead (see stack.cjs /__iem/*).
const REDIRECTS = [
  { match: 'https://ui-avatars.com/', to: '/__iem/avatar' },
  { match: 'https://api.qrserver.com/', to: '/__iem/qr' },
  { match: 'https://images.unsplash.com/', to: '/__iem/placeholder' },
];
const URL_PATTERNS = REDIRECTS.map((r) => `${r.match}*`);

/** Local address for one of those web requests, or null to leave it alone. */
function offlineUrl(url, base) {
  const r = REDIRECTS.find((x) => url.startsWith(x.match));
  if (!r) return null;
  const q = url.includes('?') ? url.slice(url.indexOf('?')) : '';
  return `${base}${r.to}${q}`;
}

module.exports = { offlineUrl, URL_PATTERNS };
