'use strict';
// First start only: checks the school online, the same way as the website's
// School Login (the owner creates schools in Supabase; schools cannot create
// themselves). After this, the PC works without internet.
const crypto = require('crypto');

// The website's own address for Supabase (works where supabase.co is blocked).
const LIVE_URL = process.env.IEM_LIVE_URL || 'https://iemsms.com/supabase';
// The website's public key (already public in the website code).
const LIVE_KEY = process.env.IEM_LIVE_KEY || 'sb_publishable_wTAOBsSeZ-3V-pFwHzqy5w_5xyOng6-';

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

async function call(path, body, token) {
  let res;
  try {
    res = await fetch(`${LIVE_URL}${path}`, {
      method: 'POST',
      headers: { apikey: LIVE_KEY, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body || {}),
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new Error('No internet connection. Connect this PC to Wi-Fi for the first setup, then try again.');
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) {
    const msg = (data && (data.message || data.msg || data.error_description)) || `The IEM server answered ${res.status}.`;
    throw new Error(msg);
  }
  return data;
}

/**
 * Logs in to the school online and returns what the PC needs to set it up.
 * @returns {Promise<{id:string, name:string, slug:string, passwordHash:string, plan:object|null}>}
 */
async function linkSchool({ name, slug, password }) {
  name = String(name || '').trim();
  slug = String(slug || '').trim().toLowerCase();
  if (!name || !slug) throw new Error('Enter the school name and short name.');
  if (String(password || '').length < 8) throw new Error('The school password has at least 8 characters.');

  const session = await call('/auth/v1/signup', { data: {} });
  const token = session?.access_token;
  if (!token) throw new Error('Could not start a session with the IEM server.');
  try {
    const status = await call('/rest/v1/rpc/school_access_status', { p_name: name, p_slug: slug }, token);
    const school = Array.isArray(status) ? status[0] : null;
    if (!school?.school_id) throw new Error('School not found. Check the name and short name, or ask IEM to create your school first.');

    const passwordHash = sha256(password);
    await call('/rest/v1/rpc/school_access_enter', { p_name: name, p_slug: slug, p_password_hash: passwordHash }, token);

    let plan = null;
    try { plan = await call('/rest/v1/rpc/school_plan', {}, token); } catch { /* older servers: use the default */ }
    return { id: school.school_id, name, slug, passwordHash, plan };
  } finally {
    await call('/auth/v1/logout?scope=local', {}, token).catch(() => {});
  }
}

module.exports = { linkSchool };
