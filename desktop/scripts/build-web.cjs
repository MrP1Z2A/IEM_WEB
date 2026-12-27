#!/usr/bin/env node
// Builds the IEM screens (the same code as the website) into desktop/web, and
// copies the design files the website loads from the internet (Tailwind, Font
// Awesome icons, the two fonts) into web/vendor so the app works offline.
'use strict';
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const TAILWIND_URL = 'https://cdn.tailwindcss.com/3.4.17';
const desktop = path.join(__dirname, '..');
const root = path.join(desktop, '..');
const out = path.join(desktop, 'web');
const vendor = path.join(out, 'vendor');
const mods = path.join(desktop, 'node_modules');

function copyDir(from, to, filter = () => true) {
  fs.mkdirSync(to, { recursive: true });
  for (const name of fs.readdirSync(from)) {
    if (filter(name)) fs.copyFileSync(path.join(from, name), path.join(to, name));
  }
}

async function tailwind() {
  const cache = path.join(desktop, '.cache', 'tailwind-3.4.17.js');
  if (!fs.existsSync(cache)) {
    const res = await fetch(TAILWIND_URL);
    if (!res.ok) throw new Error(`Could not download Tailwind (${res.status})`);
    fs.mkdirSync(path.dirname(cache), { recursive: true });
    fs.writeFileSync(cache, Buffer.from(await res.arrayBuffer()));
  }
  fs.copyFileSync(cache, path.join(vendor, 'tailwind.js'));
}

function fonts() {
  const families = [
    ['plus-jakarta-sans', [300, 400, 500, 600, 700, 800]],
    ['inter', [300, 400, 500, 600, 700]],
  ];
  const files = path.join(vendor, 'fonts', 'files');
  fs.mkdirSync(files, { recursive: true });
  let css = '';
  for (const [family, weights] of families) {
    const dir = path.join(mods, '@fontsource', family);
    for (const w of weights) {
      const part = fs.readFileSync(path.join(dir, `${w}.css`), 'utf8');
      css += `${part}\n`;
      for (const m of part.matchAll(/url\(\.\/files\/([^)]+)\)/g)) {
        fs.copyFileSync(path.join(dir, 'files', m[1]), path.join(files, m[1]));
      }
    }
  }
  fs.writeFileSync(path.join(vendor, 'fonts', 'fonts.css'), css);
}

function fontAwesome() {
  const fa = path.join(mods, '@fortawesome', 'fontawesome-free');
  copyDir(path.join(fa, 'css'), path.join(vendor, 'fontawesome', 'css'), (n) => n === 'all.min.css');
  copyDir(path.join(fa, 'webfonts'), path.join(vendor, 'fontawesome', 'webfonts'));
}

function rewriteIndex() {
  const file = path.join(out, 'index.html');
  let html = fs.readFileSync(file, 'utf8');
  const swaps = [
    [/<link[^>]+cdnjs\.cloudflare\.com\/ajax\/libs\/font-awesome[^>]*>/, '<link rel="stylesheet" href="/vendor/fontawesome/css/all.min.css">'],
    [/<link\s+href="https:\/\/fonts\.googleapis\.com[^>]*>/, '<link rel="stylesheet" href="/vendor/fonts/fonts.css">'],
    [/<script src="https:\/\/cdn\.tailwindcss\.com"><\/script>/, '<script src="/vendor/tailwind.js"></script>'],
  ];
  for (const [re, local] of swaps) {
    if (!re.test(html)) throw new Error(`index.html: could not find ${re}`);
    html = html.replace(re, local);
  }
  const left = html.match(/(?:src|href)="https?:\/\/[^"]+"/g);
  if (left) console.warn(`Still loaded from the internet: ${left.join(', ')}`);
  fs.writeFileSync(file, html);
}

(async () => {
  execSync(`npx vite build --outDir "${out}" --emptyOutDir`, { cwd: root, stdio: 'inherit' });
  fs.mkdirSync(vendor, { recursive: true });
  await tailwind();
  fonts();
  fontAwesome();
  rewriteIndex();
  console.log(`Screens built into ${out} (works without internet).`);
})().catch((e) => { console.error(e.message); process.exit(1); });
