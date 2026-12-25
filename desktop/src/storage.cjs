'use strict';
// The parts of Supabase Storage the IEM admin app uses. Files are kept on the
// PC's drive (data/files/<bucket>/<path>); their details are in storage.objects.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Busboy = require('busboy');
const jwt = require('./jwt.cjs');
const { readBody, readJson, send } = require('./http-util.cjs');

const MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.pdf': 'application/pdf', '.txt': 'text/plain', '.csv': 'text/csv',
  '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.mp4': 'video/mp4', '.mp3': 'audio/mpeg', '.zip': 'application/zip',
};

function createStorage({ db, secret, filesDir }) {
  fs.mkdirSync(filesDir, { recursive: true });

  /** Safe location on disk for bucket/name, or null when the name tries to leave the folder. */
  function fileFor(bucket, name) {
    if (!bucket || !name || bucket.includes('/') || bucket.startsWith('.')) return null;
    const root = path.join(filesDir, bucket);
    const full = path.resolve(root, ...name.split('/').filter(Boolean));
    if (!full.startsWith(path.resolve(root) + path.sep)) return null;
    return full;
  }

  const err = (res, status, message) => send(res, status, { statusCode: String(status), error: status === 404 ? 'not_found' : 'Error', message });

  async function ensureBucket(bucket) {
    await db.query('insert into storage.buckets (id, name, public) values ($1, $1, true) on conflict (id) do nothing', [bucket]);
  }

  function parseUpload(req) {
    const type = String(req.headers['content-type'] || '');
    if (!type.startsWith('multipart/form-data')) {
      return readBody(req).then((buf) => ({ buf, mimetype: type.split(';')[0] || 'application/octet-stream' }));
    }
    return new Promise((resolve, reject) => {
      const bb = Busboy({ headers: req.headers, limits: { fileSize: 50 * 1024 * 1024 } });
      let result = null;
      bb.on('file', (_name, stream, info) => {
        const chunks = [];
        stream.on('data', (c) => chunks.push(c));
        stream.on('end', () => { if (!result) result = { buf: Buffer.concat(chunks), mimetype: info.mimeType || 'application/octet-stream' }; });
      });
      bb.on('close', () => (result ? resolve(result) : reject(new Error('No file in the upload'))));
      bb.on('error', reject);
      req.pipe(bb);
    });
  }

  async function upload(req, res, bucket, name, allowReplace) {
    const file = fileFor(bucket, name);
    if (!file) return err(res, 400, 'Invalid file path');
    const exists = fs.existsSync(file);
    if (exists && !allowReplace) return err(res, 409, 'The resource already exists');
    const { buf, mimetype } = await parseUpload(req);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, buf);
    await ensureBucket(bucket);
    const meta = { mimetype: mimetype === 'application/octet-stream' ? (MIME[path.extname(name).toLowerCase()] || mimetype) : mimetype, size: buf.length };
    const { rows } = await db.query(
      `with old as (delete from storage.objects where bucket_id = $1 and name = $2 returning id)
       insert into storage.objects (id, bucket_id, name, metadata)
       values (coalesce((select id from old limit 1), $4::uuid), $1, $2, $3) returning id`,
      [bucket, name, meta, crypto.randomUUID()],
    );
    return send(res, 200, { Id: rows[0].id, Key: `${bucket}/${name}` });
  }

  async function serve(res, bucket, name, download) {
    const file = fileFor(bucket, name);
    if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) return err(res, 404, 'Object not found');
    const { rows } = await db.query('select metadata from storage.objects where bucket_id = $1 and name = $2', [bucket, name]);
    const mimetype = rows[0]?.metadata?.mimetype || MIME[path.extname(name).toLowerCase()] || 'application/octet-stream';
    const headers = { 'Content-Type': mimetype, 'Cache-Control': 'no-cache' };
    if (download !== null && download !== undefined) {
      headers['Content-Disposition'] = `attachment; filename="${encodeURIComponent(download || path.basename(name))}"`;
    }
    return send(res, 200, fs.readFileSync(file), headers);
  }

  async function list(req, res, bucket) {
    const body = await readJson(req);
    const prefix = String(body.prefix || '').replace(/^\/+|\/+$/g, '');
    const limit = Number(body.limit) || 100;
    const offset = Number(body.offset) || 0;
    const search = String(body.search || '').toLowerCase();
    const start = prefix ? `${prefix}/` : '';
    const { rows } = await db.query(
      'select id, name, metadata, created_at, updated_at from storage.objects where bucket_id = $1 and name like $2 order by name',
      [bucket, `${start.replace(/[\\%_]/g, '\\$&')}%`],
    );
    const folders = new Set();
    const items = [];
    for (const r of rows) {
      const rest = r.name.slice(start.length);
      const slash = rest.indexOf('/');
      if (slash >= 0) {
        folders.add(rest.slice(0, slash));
      } else {
        items.push({ name: rest, id: r.id, updated_at: r.updated_at, created_at: r.created_at, last_accessed_at: r.updated_at, metadata: r.metadata });
      }
    }
    const all = [
      ...[...folders].sort().map((name) => ({ name, id: null, updated_at: null, created_at: null, last_accessed_at: null, metadata: null })),
      ...items,
    ].filter((x) => !search || x.name.toLowerCase().includes(search));
    return send(res, 200, all.slice(offset, offset + limit));
  }

  async function remove(req, res, bucket) {
    const body = await readJson(req);
    const removed = [];
    for (const name of Array.isArray(body.prefixes) ? body.prefixes : []) {
      const file = fileFor(bucket, String(name));
      if (file && fs.existsSync(file)) fs.rmSync(file, { force: true });
      const { rows } = await db.query('delete from storage.objects where bucket_id = $1 and name = $2 returning id, name, metadata, created_at, updated_at', [bucket, String(name)]);
      rows.forEach((r) => removed.push({ ...r, bucket_id: bucket }));
    }
    return send(res, 200, removed);
  }

  async function handle(req, res, subpath, query) {
    const m = req.method;
    const parts = subpath.split('/').filter(Boolean).map(decodeURIComponent);
    // parts[0] === 'object' (or 'render'), then the route
    if (parts[0] === 'bucket') {
      const { rows } = await db.query('select id, name, public, created_at, updated_at from storage.buckets order by id');
      if (m === 'GET' && parts.length === 1) return send(res, 200, rows);
      if (m === 'GET') return rows.find((b) => b.id === parts[1]) ? send(res, 200, rows.find((b) => b.id === parts[1])) : err(res, 404, 'Bucket not found');
      if (m === 'POST') { const b = await readJson(req); await ensureBucket(String(b.id || b.name)); return send(res, 200, { name: b.id || b.name }); }
      return err(res, 400, 'Not supported offline');
    }
    if (parts[0] !== 'object' && parts[0] !== 'render') return err(res, 404, 'Not found');
    let rest = parts.slice(1);
    if (parts[0] === 'render' && rest[0] === 'image') rest = rest.slice(1);
    const download = query.has('download') ? query.get('download') : null;

    if (rest[0] === 'list' && m === 'POST') return list(req, res, rest[1]);
    if (rest[0] === 'sign') {
      const [bucket, ...name] = rest.slice(1);
      const objectName = name.join('/');
      if (m === 'POST') {
        const body = await readJson(req);
        const exp = Math.floor(Date.now() / 1000) + (Number(body.expiresIn) || 3600);
        const token = jwt.sign({ url: `${bucket}/${objectName}`, exp }, secret);
        return send(res, 200, { signedURL: `/object/sign/${encodeURIComponent(bucket)}/${name.map(encodeURIComponent).join('/')}?token=${token}` });
      }
      const claims = jwt.verify(query.get('token'), secret);
      if (!claims || claims.url !== `${bucket}/${objectName}`) return err(res, 400, 'Invalid signature');
      return serve(res, bucket, objectName, download);
    }
    if (rest[0] === 'public' || rest[0] === 'authenticated') {
      const [bucket, ...name] = rest.slice(1);
      return serve(res, bucket, name.join('/'), download);
    }
    if (m === 'DELETE' && rest.length === 1) return remove(req, res, rest[0]);
    const [bucket, ...name] = rest;
    const objectName = name.join('/');
    if (m === 'POST') return upload(req, res, bucket, objectName, String(req.headers['x-upsert']) === 'true');
    if (m === 'PUT') return upload(req, res, bucket, objectName, true);
    if (m === 'GET' || m === 'HEAD') return serve(res, bucket, objectName, download);
    if (m === 'DELETE') {
      const file = fileFor(bucket, objectName);
      if (file && fs.existsSync(file)) fs.rmSync(file, { force: true });
      await db.query('delete from storage.objects where bucket_id = $1 and name = $2', [bucket, objectName]);
      return send(res, 200, { message: 'Successfully deleted' });
    }
    return err(res, 400, 'Not supported offline');
  }

  return { handle };
}

module.exports = { createStorage };
