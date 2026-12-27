'use strict';
// Talking to the owner's Supabase (only when the PC has internet).
//  * linkSchool: first setup, or registering a new IEM USB. Checks the school
//    like the website's School Login (schools are created by the owner) and
//    links this PC. Needs docs/ssd/stage2_licence.sql in Supabase.
//  * checkIn: picks up the latest licence ("Paid until") whenever possible.
const crypto = require('crypto');
const os = require('os');

// The website's own address for Supabase (works where supabase.co is blocked).
const LIVE_URL = process.env.IEM_LIVE_URL || 'https://iemsms.com/supabase';
// The website's public key (already public in the website code).
const LIVE_KEY = process.env.IEM_LIVE_KEY || 'sb_publishable_wTAOBsSeZ-3V-pFwHzqy5w_5xyOng6-';

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

class OfflineError extends Error {}

async function rpc(fn, body) {
  let res;
  try {
    res = await fetch(`${LIVE_URL}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { apikey: LIVE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new OfflineError('No internet connection. Connect this PC to Wi-Fi, then try again.');
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) {
    if (data && data.code === 'PGRST202') throw new Error('The IEM server is not ready for the offline edition yet. Please contact IEM.');
    if (res.status >= 500 && !(data && data.message)) throw new OfflineError(`The IEM server is not answering (${res.status}). Try again later.`);
    throw new Error((data && (data.message || data.msg)) || `The IEM server answered ${res.status}.`);
  }
  return data;
}

const deviceInfo = (dongle, version) => ({
  dongle_id: dongle?.id || null,
  dongle_serial: dongle?.serial || null,
  computer: os.hostname(),
  platform: `${process.platform}-${process.arch}`,
  app_version: version || '',
});

/**
 * Links this PC (and IEM USB) to the school.
 * @returns {Promise<{id:string,name:string,slug:string,passwordHash:string,plan:object,link:object}>}
 */
async function linkSchool({ name, slug, password, passwordHash }, { dongle, version, previousToken } = {}) {
  name = String(name || '').trim();
  slug = String(slug || '').trim().toLowerCase();
  if (!name || !slug) throw new Error('Enter the school name and short name.');
  if (!passwordHash && String(password || '').length < 8) throw new Error('The school password has at least 8 characters.');
  if (!dongle?.id) throw new Error('Plug in the IEM USB first.');
  const hash = passwordHash || sha256(password);
  const link = await rpc('ssd_link_device', { p_name: name, p_slug: slug, p_password_hash: hash, p_device: { ...deviceInfo(dongle, version), previous_token: previousToken || null } });
  return {
    id: link.school_id,
    name: link.name,
    slug: link.slug,
    passwordHash: hash,
    plan: { package: link.licence?.package, addons: link.licence?.addons },
    link,
  };
}

/** Latest licence for a linked PC. */
async function checkIn(token, { dongle, version } = {}) {
  return rpc('ssd_check_in', { p_token: token, p_device: deviceInfo(dongle, version) });
}

module.exports = { linkSchool, checkIn, OfflineError };
