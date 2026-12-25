#!/usr/bin/env node
// Downloads the PostgREST program for this computer (or all with --all) into bin/<platform>-<arch>/.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const VERSION = 'v13.0.8';
const TARGETS = {
  // <node platform>-<arch>: PostgREST release file
  'linux-x64': 'linux-static-x86-64.tar.xz',
  'darwin-x64': 'macos-x86-64.tar.xz',
  'darwin-arm64': 'macos-aarch64.tar.xz',
  'win32-x64': 'windows-x86-64.zip',
};

async function fetchOne(target) {
  const asset = TARGETS[target];
  if (!asset) throw new Error(`No PostgREST build for ${target}`);
  const dir = path.join(__dirname, '..', 'bin', target);
  const exe = path.join(dir, target.startsWith('win32') ? 'postgrest.exe' : 'postgrest');
  if (fs.existsSync(exe)) { console.log(`${target}: already there`); return; }
  fs.mkdirSync(dir, { recursive: true });
  const url = `https://github.com/PostgREST/postgrest/releases/download/${VERSION}/postgrest-${VERSION}-${asset}`;
  console.log(`${target}: downloading ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed: ${res.status}`);
  const archive = path.join(dir, asset);
  fs.writeFileSync(archive, Buffer.from(await res.arrayBuffer()));
  if (asset.endsWith('.zip')) {
    execFileSync('powershell', ['-NoProfile', '-Command', `Expand-Archive -Force -LiteralPath '${archive}' -DestinationPath '${dir}'`], { stdio: 'inherit' });
  } else {
    execFileSync('tar', ['-xf', archive, '-C', dir], { stdio: 'inherit' });
  }
  fs.rmSync(archive);
  if (!target.startsWith('win32')) fs.chmodSync(exe, 0o755);
  console.log(`${target}: ready`);
}

(async () => {
  const targets = process.argv.includes('--all') ? Object.keys(TARGETS) : [`${process.platform}-${process.arch}`];
  for (const t of targets) await fetchOne(t);
})().catch((e) => { console.error(e.message); process.exit(1); });
