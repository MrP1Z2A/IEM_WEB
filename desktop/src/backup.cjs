'use strict';
// Encrypted backups of the school's data to the IEM USB dongle.
//
// A backup is one file: IEM/backups/iem-<date>.iembak on the USB. It holds the
// database folder and the uploaded files, compressed and encrypted with
// AES-256-GCM. The key comes from the school password, so a lost USB does not
// expose student data, and restoring needs the school password.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const os = require('os');
const { pipeline } = require('stream/promises');
const { Readable, Writable } = require('stream');

const MAGIC = Buffer.from('IEMBAK1\n');
const KEEP = 5;
const INCLUDE = ['pg', 'files', 'config.json'];
const SKIP = new Set(['postmaster.pid', 'postmaster.opts']);

/** SHA-256 hex of the school password, the same as the screens' hashPassword(). */
const passwordHash = (password) => crypto.createHash('sha256').update(String(password)).digest('hex');

/** A short value that shows whether a password is right, without revealing it. */
const checkFor = (key) => crypto.createHmac('sha256', key).update('iem-password-check').digest('hex').slice(0, 32);

const keyFor = (hash, salt) => crypto.scryptSync(String(hash), salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });

/** Folders on plugged-in drives that hold IEM/dongle.json. */
function findDongles() {
  if (process.env.IEM_DONGLE_DIR) return fs.existsSync(path.join(process.env.IEM_DONGLE_DIR, 'IEM', 'dongle.json')) ? [process.env.IEM_DONGLE_DIR] : [];
  const roots = [];
  if (process.platform === 'win32') {
    for (const l of 'DEFGHIJKLMNOPQRSTUVWXYZ') roots.push(`${l}:\\`);
  } else {
    const parents = process.platform === 'darwin'
      ? ['/Volumes']
      : [`/media/${os.userInfo().username}`, `/run/media/${os.userInfo().username}`, '/media', '/mnt'];
    for (const p of parents) {
      try { for (const n of fs.readdirSync(p)) roots.push(path.join(p, n)); } catch { /* not there */ }
    }
  }
  return roots.filter((r) => { try { return fs.existsSync(path.join(r, 'IEM', 'dongle.json')); } catch { return false; } });
}

/** Marks a USB drive (or folder) as this school's IEM dongle. */
function prepareDongle(root, info = {}) {
  const dir = path.join(root, 'IEM');
  fs.mkdirSync(path.join(dir, 'backups'), { recursive: true });
  const file = path.join(dir, 'dongle.json');
  const current = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  fs.writeFileSync(file, JSON.stringify({ id: crypto.randomUUID(), createdAt: new Date().toISOString(), ...current, ...info }, null, 2));
  return dir;
}

function listFiles(dataDir) {
  const out = [];
  const walk = (rel) => {
    const full = path.join(dataDir, rel);
    if (!fs.existsSync(full)) return;
    const st = fs.statSync(full);
    if (st.isDirectory()) {
      out.push({ rel: `${rel.split(path.sep).join('/')}/`, size: 0, dir: true }); // Postgres needs its empty folders too
      for (const n of fs.readdirSync(full)) walk(path.join(rel, n));
      return;
    }
    if (st.isFile() && !SKIP.has(path.basename(rel))) out.push({ rel: rel.split(path.sep).join('/'), size: st.size });
  };
  INCLUDE.forEach(walk);
  return out;
}

async function* packed(dataDir, files) {
  for (const f of files) {
    const name = Buffer.from(f.rel, 'utf8');
    const head = Buffer.alloc(4 + name.length + 8);
    head.writeUInt32BE(name.length, 0);
    name.copy(head, 4);
    head.writeBigUInt64BE(BigInt(f.size), 4 + name.length);
    yield head;
    if (f.dir) continue;
    let sent = 0;
    for await (const chunk of fs.createReadStream(path.join(dataDir, f.rel))) { sent += chunk.length; yield chunk; }
    if (sent !== f.size) throw new Error(`${f.rel} changed during the backup`);
  }
}

/**
 * Writes a backup. The database must be stopped first so the copy is complete.
 * @returns {Promise<string>} the backup file
 */
async function createBackup({ dataDir, dongleRoot, schoolPasswordHash, school }) {
  if (!schoolPasswordHash) throw new Error('The school password is not set yet, so there is nothing to protect the backup with.');
  const dir = path.join(dongleRoot, 'IEM', 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const target = path.join(dir, `iem-${stamp}.iembak`);
  const tmp = `${target}.tmp`;
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = keyFor(schoolPasswordHash, salt);
  const header = Buffer.from(JSON.stringify({ school: school || '', createdAt: new Date().toISOString(), format: 1, check: checkFor(key) }), 'utf8');
  const lead = Buffer.alloc(4); lead.writeUInt32BE(header.length, 0);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(header);
  const out = fs.createWriteStream(tmp);
  out.write(Buffer.concat([MAGIC, lead, header, salt, iv]));
  const files = listFiles(dataDir);
  await pipeline(Readable.from(packed(dataDir, files)), zlib.createGzip({ level: 6 }), cipher, new Writable({
    write(chunk, _e, cb) { out.write(chunk) ? cb() : out.once('drain', cb); },
    final(cb) { out.end(cipher.getAuthTag(), cb); },
  }));
  await new Promise((r) => (out.closed ? r() : out.once('close', r)));
  fs.renameSync(tmp, target);
  // keep the newest few
  fs.readdirSync(dir).filter((n) => n.endsWith('.iembak')).sort().reverse().slice(KEEP)
    .forEach((n) => fs.rmSync(path.join(dir, n), { force: true }));
  return target;
}

function readHeader(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const first = Buffer.alloc(MAGIC.length + 4);
    fs.readSync(fd, first, 0, first.length, 0);
    if (!first.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('This is not an IEM backup file.');
    const len = first.readUInt32BE(MAGIC.length);
    const rest = Buffer.alloc(len + 28);
    fs.readSync(fd, rest, 0, rest.length, first.length);
    const header = rest.subarray(0, len);
    return {
      info: JSON.parse(header.toString('utf8')),
      header,
      salt: rest.subarray(len, len + 16),
      iv: rest.subarray(len + 16, len + 28),
      dataStart: first.length + len + 28,
      size: fs.statSync(file).size,
    };
  } finally {
    fs.closeSync(fd);
  }
}

/** Newest backups first, from every plugged-in dongle. */
function listBackups(roots = findDongles()) {
  const out = [];
  for (const r of roots) {
    const dir = path.join(r, 'IEM', 'backups');
    if (!fs.existsSync(dir)) continue;
    for (const n of fs.readdirSync(dir).filter((x) => x.endsWith('.iembak'))) {
      const file = path.join(dir, n);
      try { out.push({ file, ...readHeader(file).info }); } catch { /* skip broken files */ }
    }
  }
  return out.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

/** Unpacks a backup into a new data folder. Throws "Wrong school password" when the password does not match. */
async function restoreBackup({ file, password, dataDir }) {
  const h = readHeader(file);
  const key = keyFor(passwordHash(password), h.salt);
  if (h.info.check && h.info.check !== checkFor(key)) throw new Error('Wrong school password.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, h.iv);
  decipher.setAAD(h.header);
  const tagStart = h.size - 16;
  const tag = Buffer.alloc(16);
  const fd = fs.openSync(file, 'r');
  fs.readSync(fd, tag, 0, 16, tagStart);
  fs.closeSync(fd);
  decipher.setAuthTag(tag);

  const tmp = `${dataDir}.restoring`;
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  let buf = Buffer.alloc(0);
  let current = null; // { out, left }
  const root = path.resolve(tmp);
  const unpack = new Writable({
    write(chunk, _e, cb) {
      buf = Buffer.concat([buf, chunk]);
      try {
        for (;;) {
          if (current) {
            const n = Math.min(current.left, buf.length);
            if (n) { fs.writeSync(current.fd, buf.subarray(0, n)); buf = buf.subarray(n); current.left -= n; }
            if (current.left > 0) break;
            fs.closeSync(current.fd); current = null;
          }
          if (buf.length < 4) break;
          const len = buf.readUInt32BE(0);
          if (buf.length < 4 + len + 8) break;
          const rel = buf.subarray(4, 4 + len).toString('utf8');
          const size = Number(buf.readBigUInt64BE(4 + len));
          buf = buf.subarray(4 + len + 8);
          const full = path.resolve(root, rel);
          if (!full.startsWith(root + path.sep)) throw new Error('Damaged backup file.');
          if (rel.endsWith('/')) { fs.mkdirSync(full, { recursive: true }); continue; }
          fs.mkdirSync(path.dirname(full), { recursive: true });
          current = { fd: fs.openSync(full, 'w'), left: size };
        }
        cb();
      } catch (e) { cb(e); }
    },
    final(cb) { if (current) { fs.closeSync(current.fd); current = null; } cb(buf.length ? new Error('Damaged backup file.') : null); },
  });
  try {
    await pipeline(fs.createReadStream(file, { start: h.dataStart, end: tagStart - 1 }), decipher, zlib.createGunzip(), unpack);
  } catch (e) {
    if (current) { try { fs.closeSync(current.fd); } catch { /* ignore */ } }
    fs.rmSync(tmp, { recursive: true, force: true });
    // The password was already checked, so a failure here means the file is damaged.
    if (!h.info.check && /unable to authenticate|auth/i.test(String(e.message))) throw new Error('Wrong school password.');
    throw new Error('The backup file is damaged and cannot be restored.');
  }
  if (!fs.existsSync(path.join(tmp, 'pg', 'PG_VERSION'))) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw new Error('Damaged backup file.');
  }
  // Postgres only starts when its folder is private to this user.
  if (process.platform !== 'win32') fs.chmodSync(path.join(tmp, 'pg'), 0o700);
  // Keep the old data next to it, just in case.
  if (fs.existsSync(dataDir)) fs.renameSync(dataDir, `${dataDir}.before-restore-${Date.now()}`);
  fs.renameSync(tmp, dataDir);
  return h.info;
}

module.exports = { findDongles, prepareDongle, createBackup, listBackups, restoreBackup, passwordHash, readHeader };
