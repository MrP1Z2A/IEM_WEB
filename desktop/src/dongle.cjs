'use strict';
// The IEM USB stick ("dongle"). IEM runs only while the school's own stick is
// plugged in. A stick is recognised by IEM/dongle.json (made by "Prepare a USB
// stick") and, where the computer tells us, by the stick's hardware serial
// number, so copying dongle.json to another stick does not work.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { findDongles } = require('./backup.cjs');

const run = (cmd, args, timeout = 6000) => new Promise((resolve) => {
  execFile(cmd, args, { timeout, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => resolve(err ? '' : String(stdout)));
});

const serialCache = new Map();

/** The stick's hardware serial number, or null if this computer does not say. */
async function hardwareSerial(root, id = '') {
  const cacheKey = `${root}|${id}`; // a different stick in the same slot is read again
  if (process.env.IEM_DONGLE_DIR) return process.env.IEM_DONGLE_SERIAL || null;
  if (serialCache.has(cacheKey)) return serialCache.get(cacheKey);
  let serial = null;
  try {
    if (process.platform === 'win32') {
      const letter = root.slice(0, 1);
      serial = (await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        `(Get-Partition -DriveLetter ${letter} | Get-Disk).SerialNumber`])).trim() || null;
    } else if (process.platform === 'darwin') {
      const info = await run('diskutil', ['info', root]);
      const dev = /Device Identifier:\s+(disk\d+)/.exec(info)?.[1];
      if (dev) {
        const json = JSON.parse((await run('system_profiler', ['SPUSBDataType', '-json'], 15000)) || '{}');
        const walk = (items, parentSerial) => {
          for (const it of items || []) {
            const own = it.serial_num || parentSerial;
            if ((it.Media || []).some((m) => m.bsd_name === dev)) return own || null;
            const found = walk(it._items, own);
            if (found) return found;
          }
          return null;
        };
        serial = walk(json.SPUSBDataType, null);
      }
    } else {
      const src = (await run('findmnt', ['-no', 'SOURCE', '--target', root])).trim();
      if (src.startsWith('/dev/')) {
        const parent = (await run('lsblk', ['-no', 'PKNAME', src])).trim().split('\n')[0];
        serial = (await run('lsblk', ['-dno', 'SERIAL', parent ? `/dev/${parent}` : src])).trim() || null;
      }
    }
  } catch { serial = null; }
  serialCache.set(cacheKey, serial);
  return serial;
}

function readInfo(root) {
  try { return JSON.parse(fs.readFileSync(path.join(root, 'IEM', 'dongle.json'), 'utf8')); } catch { return null; }
}

/** Plugged-in IEM sticks: [{root, id}] (serial is read only when needed). */
function pluggedIn() {
  return findDongles().map((root) => ({ root, id: readInfo(root)?.id || null })).filter((d) => d.id);
}

/**
 * Is the school's registered stick plugged in?
 * @param {{dongle_id?:string, dongle_serial?:string}|null} device  saved when the PC was linked
 * @returns {Promise<{ok:boolean, reason?:'none'|'other', dongle?:{root:string,id:string,serial:string|null}}>}
 */
async function check(device) {
  const sticks = pluggedIn();
  if (!sticks.length) return { ok: false, reason: 'none' };
  for (const s of sticks) {
    if (!device?.dongle_id || s.id !== device.dongle_id) continue;
    const serial = await hardwareSerial(s.root, s.id);
    // A stick whose serial we can read must match; if either side is unknown, the id is enough.
    if (device.dongle_serial && serial && serial !== device.dongle_serial) continue;
    return { ok: true, dongle: { ...s, serial } };
  }
  const first = sticks[0];
  return { ok: false, reason: 'other', dongle: { ...first, serial: await hardwareSerial(first.root, first.id) } };
}

/** The first plugged-in IEM stick with its serial (for linking). */
async function first() {
  const s = pluggedIn()[0];
  return s ? { ...s, serial: await hardwareSerial(s.root, s.id) } : null;
}

module.exports = { check, first, pluggedIn, hardwareSerial, forget: () => serialCache.clear() };
