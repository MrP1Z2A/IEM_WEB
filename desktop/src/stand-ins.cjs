'use strict';
// Local stand-ins for ui-avatars.com (initials pictures), api.qrserver.com
// (QR codes) and images.unsplash.com (decorative photos).
const QRCode = require('qrcode');

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hex = (v, fallback) => (/^[0-9a-fA-F]{3,8}$/.test(String(v || '')) ? `#${v}` : fallback);

function avatar(q) {
  const name = String(q.get('name') || '?').trim();
  const words = name.split(/[\s+]+/).filter(Boolean);
  const initials = (words.length > 1 ? words[0][0] + words[1][0] : name.slice(0, 2)).toUpperCase();
  const size = Math.min(Math.max(Number(q.get('size')) || 64, 16), 512);
  const bg = hex(q.get('background'), '#4ea59d');
  const fg = hex(q.get('color'), '#ffffff');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64">`
    + `<rect width="64" height="64" fill="${bg}"/>`
    + `<text x="32" y="32" dy=".35em" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="26" font-weight="600" fill="${fg}">${esc(initials)}</text></svg>`;
}

async function qr(q) {
  const size = Number(String(q.get('size') || '200x200').split('x')[0]) || 200;
  return QRCode.toString(String(q.get('data') || ''), {
    type: 'svg', margin: 1, width: Math.min(Math.max(size, 64), 1000),
    color: { dark: hex(q.get('color'), '#000000'), light: '#ffffff' },
  });
}

function placeholder() {
  return '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="0 0 1200 800">'
    + '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4ea59d"/><stop offset="1" stop-color="#134e4a"/></linearGradient></defs>'
    + '<rect width="1200" height="800" fill="url(#g)"/></svg>';
}

async function standIn(pathname, query) {
  if (pathname === '/__iem/avatar') return avatar(query);
  if (pathname === '/__iem/qr') return qr(query);
  if (pathname === '/__iem/placeholder') return placeholder();
  return null;
}

module.exports = { standIn };
