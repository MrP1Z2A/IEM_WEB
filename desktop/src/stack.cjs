'use strict';
// Starts everything the offline edition needs, all on this PC:
//   Postgres (the database)  ->  PostgREST (answers the app's data requests)
//   -> one local web address that serves the IEM screens and passes
//      /supabase/* requests to PostgREST, the auth, storage and realtime parts.
// The screens use the same /supabase address as the website, so they work unchanged.
const fs = require('fs');
const path = require('path');
const http = require('http');
const net = require('net');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { Pool } = require('pg');
const jwt = require('./jwt.cjs');
const { send, cors } = require('./http-util.cjs');
const { createAuth } = require('./auth.cjs');
const { createStorage } = require('./storage.cjs');
const { createRealtime } = require('./realtime.cjs');
const { standIn } = require('./stand-ins.cjs');

const DEFAULT_PORT = 47321;
const DB_NAME = 'iem';

const STATIC_TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.map': 'application/json', '.txt': 'text/plain',
  '.wasm': 'application/wasm',
};

function freePort(preferred) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => {
      const s2 = net.createServer();
      s2.listen(0, '127.0.0.1', () => { const p = s2.address().port; s2.close(() => resolve(p)); });
    });
    srv.listen(preferred || 0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => resolve(p)); });
  });
}

function loadConfig(dataDir) {
  const file = path.join(dataDir, 'config.json');
  if (fs.existsSync(file)) return { file, config: JSON.parse(fs.readFileSync(file, 'utf8')) };
  return {
    file,
    config: {
      pgPassword: crypto.randomBytes(18).toString('hex'),
      authenticatorPassword: crypto.randomBytes(18).toString('hex'),
      jwtSecret: crypto.randomBytes(32).toString('hex'),
      port: null,
      createdAt: new Date().toISOString(),
    },
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(check, timeoutMs, what) {
  const until = Date.now() + timeoutMs;
  let lastErr;
  while (Date.now() < until) {
    try { if (await check()) return; } catch (e) { lastErr = e; }
    await sleep(250);
  }
  throw new Error(`${what} did not start in time${lastErr ? `: ${lastErr.message}` : ''}`);
}

function httpGetStatus(port, p) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: p, timeout: 2000 }, (res) => { res.resume(); resolve(res.statusCode); });
    req.on('error', () => resolve(0));
    req.on('timeout', () => { req.destroy(); resolve(0); });
  });
}

/**
 * @param {object} opts
 * @param {string} opts.dataDir     Where the database and files are kept (the PC's drive).
 * @param {string} opts.webDir      The built IEM screens (vite build output).
 * @param {string} opts.postgrestBin Path to the PostgREST program.
 * @param {string} opts.dbDir       Folder with base.sql and schema.sql.
 * @param {{name:string, slug:string}} [opts.school] The school, created on the first start.
 * @param {(msg:string)=>void} [opts.log]
 * @param {(method:string, area:'rest'|'storage', subpath:string)=>string|null} [opts.guard]
 *        Returns a message to refuse a request (licence read-only mode), or null.
 * @param {(req, res, pathname:string, url:URL)=>Promise<boolean>} [opts.routes]
 *        Extra /__iem/... addresses (licence notice bar). Returns true if it answered.
 */
async function startStack(opts) {
  const log = opts.log || ((m) => console.log(`[iem] ${m}`));
  fs.mkdirSync(opts.dataDir, { recursive: true });
  const { file: configFile, config } = loadConfig(opts.dataDir);
  if (!config.port) config.port = await freePort(DEFAULT_PORT);
  fs.writeFileSync(configFile, JSON.stringify(config, null, 2), { mode: 0o600 });

  const pgDir = path.join(opts.dataDir, 'pg');
  const firstRun = !fs.existsSync(path.join(pgDir, 'PG_VERSION'));
  const pgPort = await freePort(0);

  // 1. Database
  const { default: EmbeddedPostgres } = await import('embedded-postgres');
  const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
  const pg = new EmbeddedPostgres({
    databaseDir: pgDir,
    user: 'postgres',
    password: config.pgPassword,
    port: pgPort,
    persistent: true,
    createPostgresUser: isRoot,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    postgresFlags: ['-c', 'listen_addresses=127.0.0.1', '-c', 'timezone=UTC'],
    onLog: () => {},
    onError: (e) => log(`database: ${e instanceof Error ? e.message : String(e)}`.trim()),
  });
  if (firstRun) { log('Creating the database (first start)...'); await pg.initialise(); }
  else if (isRoot) {
    // Only on Linux test machines that run as root: the database runs as "postgres".
    require('child_process').execFileSync('chown', ['-R', 'postgres:postgres', pgDir]);
  }
  await pg.start();
  if (firstRun) await pg.createDatabase(DB_NAME);

  const db = new Pool({ host: '127.0.0.1', port: pgPort, user: 'postgres', password: config.pgPassword, database: DB_NAME, max: 6 });
  db.on('error', (e) => log(`database connection: ${e.message}`));

  const stopDb = async () => { await db.end().catch(() => {}); await pg.stop().catch(() => {}); };

  try {
    if (firstRun) {
      if (!fs.existsSync(path.join(opts.dbDir, 'schema.sql'))) {
        throw new Error('The table layout (db/schema.sql) is missing. Make it with: npm run schema -- export.csv');
      }
      log('Setting up the tables...');
      await db.query(fs.readFileSync(path.join(opts.dbDir, 'base.sql'), 'utf8'));
      await db.query(fs.readFileSync(path.join(opts.dbDir, 'schema.sql'), 'utf8'));
      await db.query(`alter database ${DB_NAME} set search_path = public, extensions`);
      await db.query(`alter database ${DB_NAME} set timezone = 'UTC'`);
      await db.query("insert into iem_offline.settings (key, value) values ('created', to_jsonb(now())) on conflict do nothing");
    }
    await db.query(`alter role authenticator with login password '${config.authenticatorPassword}'`);
    if (opts.school) await ensureSchool(db, opts.school, log);
  } catch (e) {
    await stopDb();
    throw e;
  }

  // 2. PostgREST
  const restPort = await freePort(0);
  const adminPort = await freePort(0);
  const rest = spawn(opts.postgrestBin, [], {
    env: {
      ...process.env,
      PGRST_DB_URI: `postgres://authenticator:${config.authenticatorPassword}@127.0.0.1:${pgPort}/${DB_NAME}`,
      PGRST_DB_SCHEMAS: 'public',
      PGRST_DB_EXTRA_SEARCH_PATH: 'public,extensions',
      PGRST_DB_ANON_ROLE: 'anon',
      PGRST_JWT_SECRET: config.jwtSecret,
      PGRST_SERVER_HOST: '127.0.0.1',
      PGRST_SERVER_PORT: String(restPort),
      PGRST_ADMIN_SERVER_PORT: String(adminPort),
      PGRST_DB_CHANNEL_ENABLED: 'true',
      PGRST_DB_MAX_ROWS: '',
      PGRST_DB_POOL: '10',
      PGRST_LOG_LEVEL: 'error',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  rest.stdout.on('data', (d) => log(`data service: ${String(d).trim()}`));
  rest.stderr.on('data', (d) => log(`data service: ${String(d).trim()}`));
  let restExited = false;
  rest.on('exit', (code) => { restExited = true; if (code) log(`data service stopped (code ${code})`); });
  try {
    await waitFor(async () => { if (restExited) throw new Error('it closed'); return (await httpGetStatus(adminPort, '/ready')) === 200; }, 30000, 'The data service');
  } catch (e) {
    rest.kill();
    await stopDb();
    throw e;
  }

  // 3. Local web address
  const schoolRow = await db.query('select name, slug from public.schools order by created_at nulls last limit 1').catch(() => ({ rows: [] }));
  const schoolInfo = schoolRow.rows[0] ? { name: schoolRow.rows[0].name, slug: schoolRow.rows[0].slug } : null;
  const auth = createAuth({ db, secret: config.jwtSecret });
  const storage = createStorage({ db, secret: config.jwtSecret, filesDir: path.join(opts.dataDir, 'files') });
  const realtime = createRealtime();
  const indexHtml = () => {
    const html = fs.readFileSync(path.join(opts.webDir, 'index.html'), 'utf8');
    const info = { edition: 'ssd', version: opts.version || '', school: schoolInfo || undefined };
    const flag = `<script>window.__IEM_DESKTOP__=${JSON.stringify(info).replace(/</g, '\\u003c')};</script>`;
    return html.replace('<head>', `<head>${flag}`).replace('</body>', '<script src="/__iem/banner.js" defer></script></body>');
  };

  function proxyRest(req, res, target) {
    const headers = { ...req.headers, host: `127.0.0.1:${restPort}` };
    const token = (headers.authorization || '').replace(/^bearer\s+/i, '');
    if (!jwt.looksLikeJwt(token)) delete headers.authorization; // the website's public key is not a token here
    delete headers.apikey;
    const up = http.request({ host: '127.0.0.1', port: restPort, method: req.method, path: target, headers }, (upRes) => {
      cors(res);
      res.writeHead(upRes.statusCode || 502, upRes.headers);
      upRes.pipe(res);
    });
    up.on('error', (e) => send(res, 502, { message: `Data service unavailable: ${e.message}` }));
    req.pipe(up);
  }

  function serveStatic(req, res, pathname) {
    const rel = decodeURIComponent(pathname).replace(/^\/+/, '');
    const full = path.resolve(opts.webDir, rel);
    if (rel && full.startsWith(path.resolve(opts.webDir) + path.sep) && fs.existsSync(full) && fs.statSync(full).isFile()) {
      const type = STATIC_TYPES[path.extname(full).toLowerCase()] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': rel.startsWith('assets/') ? 'max-age=31536000, immutable' : 'no-cache' });
      fs.createReadStream(full).pipe(res);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(indexHtml());
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://127.0.0.1:${config.port}`);
      const p = url.pathname;
      if (req.method === 'OPTIONS') { cors(res); res.writeHead(204); res.end(); return; }
      if (p.startsWith('/supabase/rest/v1')) {
        const sub = p.slice('/supabase/rest/v1'.length) || '/';
        const refused = opts.guard && opts.guard(req.method, 'rest', sub);
        if (refused) { req.resume(); return send(res, 403, { code: 'IEM01', message: refused, details: null, hint: null }); }
        return proxyRest(req, res, sub + url.search);
      }
      if (p.startsWith('/supabase/auth/v1')) return await auth.handle(req, res, p.slice('/supabase/auth/v1'.length) || '/', url.searchParams);
      if (p.startsWith('/supabase/storage/v1')) {
        const sub = p.slice('/supabase/storage/v1'.length) || '/';
        const refused = opts.guard && opts.guard(req.method, 'storage', sub);
        if (refused) { req.resume(); return send(res, 403, { statusCode: '403', error: 'Forbidden', message: refused }); }
        return await storage.handle(req, res, sub, url.searchParams);
      }
      if (p.startsWith('/supabase/')) return send(res, 404, { message: 'Not available in the offline edition' });
      if (p === '/__iem/health') return send(res, 200, { ok: true });
      if (p.startsWith('/__iem/') && opts.routes && await opts.routes(req, res, p, url)) return;
      if (p.startsWith('/__iem/')) {
        const svg = await standIn(p, url.searchParams);
        if (svg !== null) return send(res, 200, svg, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'max-age=86400' });
      }
      return serveStatic(req, res, p);
    } catch (e) {
      log(`request failed: ${e.message}`);
      if (!res.headersSent) send(res, 500, { message: e.message });
      else res.end();
    }
  });
  server.on('upgrade', (req, socket, head) => {
    if (req.url.startsWith('/supabase/realtime/v1/websocket')) realtime.handleUpgrade(req, socket, head);
    else socket.destroy();
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(config.port, '127.0.0.1', resolve); });
  const url = `http://127.0.0.1:${config.port}`;
  log(`Ready at ${url}`);

  let stopped = false;
  async function stop() {
    if (stopped) return;
    stopped = true;
    realtime.close();
    await new Promise((r) => server.close(() => r()));
    server.closeAllConnections?.();
    if (!restExited) {
      rest.kill();
      await waitFor(async () => restExited, 5000, 'Stopping the data service').catch(() => {});
    }
    await stopDb();
    log('Stopped.');
  }

  return { url, db, stop, config, firstRun };
}

/**
 * Sets up the school on the first start, with the same id, name, short name and
 * password as the school the owner created online (see online.cjs).
 */
async function ensureSchool(db, school, log) {
  const { rows } = await db.query('select id from public.schools limit 1');
  if (rows.length) return rows[0].id;
  const name = String(school.name || '').trim();
  const slug = String(school.slug || '').trim().toLowerCase();
  if (!name || !slug) throw new Error('The school details are missing.');
  const ins = await db.query(
    'insert into public.schools (id, name, slug, password_hash) values (coalesce($1::uuid, extensions.gen_random_uuid()), $2, $3, $4) returning id',
    [school.id || null, name, slug, school.passwordHash || null],
  );
  const id = ins.rows[0].id;
  const hasSubs = await db.query("select to_regclass('public.school_subscriptions') is not null as ok");
  if (hasSubs.rows[0].ok) {
    const plan = school.plan || {};
    await db.query(
      "insert into public.school_subscriptions (school_id, edition, package, addons) values ($1, 'ssd', $2, $3::jsonb)",
      [id, plan.package || 'tutor', JSON.stringify(plan.addons || {})],
    ).catch((e) => log(`Could not save the SSD plan: ${e.message}`));
  }
  log(`Set up school "${name}" (${slug}).`);
  return id;
}

module.exports = { startStack };
