'use strict';
// The SSD licence on the PC.
//
// The school's "Paid until" date comes from the owner's Supabase: picked up
// whenever the PC has internet (ssd_check_in), or typed in as a backup code.
// Licences and codes are signed with the school's own key (given to the PC when
// it was linked), so the PC can check them without internet.
// After "Paid until" + grace days, IEM becomes read-only until it is renewed.
//
// Note: this stops casual changes to the date. A technical person with full
// access to the PC could still get around it, as with any offline program.
const crypto = require('crypto');

const CODE_ABC = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_EPOCH = Date.UTC(2020, 0, 1);
const DAY = 86400000;

const hmac = (keyHex, text) => crypto.createHmac('sha256', Buffer.from(keyHex, 'hex')).update(text, 'utf8').digest('hex');

const canonical = (l) => ['iem-licence-1', l.school_id, l.paid_until || '', l.status, l.package, String(l.grace_days), String(l.issued_at)].join('|');

function sign(keyHex, licence) {
  return { ...licence, sig: hmac(keyHex, canonical(licence)) };
}

function verify(keyHex, licence) {
  if (!keyHex || !licence || typeof licence.sig !== 'string') return false;
  const want = Buffer.from(hmac(keyHex, canonical(licence)), 'hex');
  const got = Buffer.from(licence.sig, 'hex');
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
/** The PC's own calendar day (local time). */
const localDay = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const dayDiff = (a, b) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / DAY);
const addDays = (day, n) => isoDay(Date.parse(`${day}T00:00:00Z`) + n * DAY);

/** Backup code (e.g. 18DK-5K74-S8H0) to its "Paid until" date, or null if it is not for this school. */
function decodeCode(code, schoolId, keyHex) {
  const clean = String(code || '').toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (!/^[0-9A-Z]{12}$/.test(clean)) return null;
  let bits = '';
  for (const ch of clean) {
    const v = CODE_ABC.indexOf(ch);
    if (v < 0) return null;
    bits += v.toString(2).padStart(5, '0');
  }
  const days = parseInt(bits.slice(0, 16), 2);
  const macBits = bits.slice(16, 56);
  const mac = hmac(keyHex, `iem-code-1:${schoolId}:${days}`);
  const want = BigInt(`0x${mac.slice(0, 10)}`).toString(2).padStart(40, '0');
  if (macBits !== want) return null;
  return isoDay(CODE_EPOCH + days * DAY);
}

/**
 * What the licence allows today.
 * @returns {{state:'active'|'ending'|'grace'|'expired'|'suspended'|'none', readOnly:boolean,
 *            paidUntil:string|null, graceEnds:string|null, daysLeft:number|null, today:string}}
 */
function evaluate(licence, keyHex, nowMs) {
  const today = localDay(nowMs);
  if (!licence || !verify(keyHex, licence)) {
    return { state: 'none', readOnly: true, paidUntil: null, graceEnds: null, daysLeft: null, today };
  }
  const paidUntil = licence.paid_until || null;
  const graceDays = Number.isFinite(Number(licence.grace_days)) ? Number(licence.grace_days) : 7;
  const graceEnds = paidUntil ? addDays(paidUntil, graceDays) : null;
  const daysLeft = paidUntil ? dayDiff(paidUntil, today) : null;
  let state;
  if (licence.status === 'suspended') state = 'suspended';
  else if (!paidUntil) state = 'none';
  else if (daysLeft >= 0) state = daysLeft <= 7 ? 'ending' : 'active';
  else if (dayDiff(graceEnds, today) >= 0) state = 'grace';
  else state = 'expired';
  return { state, readOnly: ['none', 'expired', 'suspended'].includes(state), paidUntil, graceEnds, daysLeft, today };
}

// Read-only mode: what may still be done. Reading is always allowed; so are
// logging in and these functions that only read.
const READ_ONLY_RPCS = new Set([
  'school_access_status', 'school_access_enter', 'school_plan', 'log_app_open',
  'app_school_id', 'app_school_uuid', 'app_person', 'app_kind', 'current_school_id', 'current_profile_role',
  'school_student_directory', 'admin_get_issued_password', 'verify_admin_delete_password',
]);

/** In read-only mode, is this request a change? area: 'rest' | 'storage'. */
function isChange(method, area, subpath) {
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return false;
  if (area === 'rest') {
    const m = /^\/rpc\/([^/?]+)/.exec(subpath);
    return !(m && READ_ONLY_RPCS.has(decodeURIComponent(m[1])));
  }
  if (area === 'storage') {
    return !/^\/object\/(list|sign)\//.test(subpath);
  }
  return false;
}

/**
 * The licence store, kept in the PC's database (iem_offline.settings).
 * @param {{db: import('pg').Pool, log?: (m:string)=>void}} opts
 */
function createLicence({ db, log = () => {} }) {
  let cache = { device: null, licence: null, clock: null };

  const get = async (key) => (await db.query('select value from iem_offline.settings where key = $1', [key])).rows[0]?.value ?? null;
  const set = async (key, value) => {
    await db.query(
      `insert into iem_offline.settings (key, value, updated_at) values ($1, $2::jsonb, now())
       on conflict (key) do update set value = excluded.value, updated_at = now()`,
      [key, JSON.stringify(value)],
    );
    cache[key] = value;
  };

  async function load() {
    cache = { device: await get('device'), licence: await get('licence'), clock: await get('clock') };
    return cache;
  }

  /** "Now", never earlier than the latest time this PC has seen (setting the clock back does not help). */
  function now() {
    const seen = Number(cache.clock?.max_seen_ms) || 0;
    return Math.max(Date.now(), seen);
  }
  async function tick() {
    const t = Date.now();
    if (t > (Number(cache.clock?.max_seen_ms) || 0)) await set('clock', { max_seen_ms: t });
  }

  function status() {
    const d = cache.device;
    const ev = evaluate(cache.licence, d?.school_key, now());
    return {
      ...ev,
      linked: Boolean(d?.token),
      lastCheck: cache.lastCheck || null,
      issuedAt: cache.licence?.issued_at ? new Date(cache.licence.issued_at * 1000).toISOString() : null,
    };
  }

  /** Keeps the school's package and add-ons on the PC the same as online. */
  async function applyPlan(l) {
    await db.query(
      `update public.school_subscriptions
          set package = coalesce($1, package), addons = coalesce($2::jsonb, addons),
              paid_until = $3::date, status = coalesce($4, status), updated_at = now()`,
      [l.package || null, l.addons ? JSON.stringify(l.addons) : null, l.paid_until || null, l.status || null],
    ).catch((e) => log(`licence: could not update the plan: ${e.message}`));
  }

  /** Saves a licence that came from the owner's server (already signed there). */
  async function acceptOnline(licence, serverTime) {
    const key = cache.device?.school_key;
    if (!verify(key, licence)) throw new Error('The licence from the IEM server could not be checked.');
    await set('licence', licence);
    if (serverTime) await set('clock', { max_seen_ms: Number(serverTime) * 1000 }); // the server's clock is right
    await applyPlan(licence);
  }

  /** After linking (first setup or a new IEM USB). */
  async function link(result, dongle) {
    await set('device', {
      token: result.device_token,
      school_key: result.school_key,
      school_id: result.school_id,
      dongle_id: dongle?.id || null,
      dongle_serial: dongle?.serial || null,
      linked_at: new Date().toISOString(),
    });
    await acceptOnline(result.licence, result.server_time);
  }

  /** A backup code from IEM: sets "Paid until" (never earlier than now). */
  async function applyCode(code) {
    const d = cache.device;
    if (!d?.school_key) throw new Error('Link this PC to the school first (it needs internet once).');
    const day = decodeCode(code, d.school_id, d.school_key);
    if (!day) throw new Error('This code is not right for this school. Check it and try again.');
    const cur = verify(d.school_key, cache.licence) ? cache.licence : null;
    if (cur?.paid_until && cur.paid_until >= day && cur.status !== 'suspended') {
      return { paidUntil: cur.paid_until, changed: false };
    }
    const next = sign(d.school_key, {
      school_id: d.school_id,
      paid_until: day,
      status: 'active',
      package: cur?.package || 'tutor',
      addons: cur?.addons || {},
      grace_days: cur?.grace_days ?? 7,
      issued_at: Math.floor(now() / 1000),
    });
    await set('licence', next);
    await applyPlan(next);
    return { paidUntil: day, changed: true };
  }

  return {
    load, now, tick, status, link, acceptOnline, applyCode,
    device: () => cache.device,
    noteCheck: (ok, error) => { cache.lastCheck = { at: new Date().toISOString(), ok, error: error || null }; },
  };
}

module.exports = { createLicence, evaluate, decodeCode, verify, sign, canonical, isChange, READ_ONLY_RPCS };
