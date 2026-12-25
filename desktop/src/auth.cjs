'use strict';
// The parts of Supabase Auth the IEM admin app uses: anonymous sessions (school
// login), email + password, refreshing a session, reading the user, logging out.
const crypto = require('crypto');
const jwt = require('./jwt.cjs');
const { readJson, send, bearer } = require('./http-util.cjs');

const ACCESS_SECONDS = 60 * 60;

function userJson(u) {
  return {
    id: u.id,
    aud: 'authenticated',
    role: 'authenticated',
    email: u.email || '',
    phone: '',
    is_anonymous: !!u.is_anonymous,
    email_confirmed_at: u.email_confirmed_at || null,
    confirmed_at: u.confirmed_at || null,
    last_sign_in_at: u.last_sign_in_at || null,
    app_metadata: { provider: u.is_anonymous ? 'anonymous' : 'email', providers: u.is_anonymous ? [] : ['email'], ...(u.raw_app_meta_data || {}) },
    user_metadata: u.raw_user_meta_data || {},
    identities: [],
    created_at: u.created_at,
    updated_at: u.updated_at,
  };
}

function createAuth({ db, secret }) {
  async function session(user, sessionId = crypto.randomUUID()) {
    const now = Math.floor(Date.now() / 1000);
    const claims = {
      aud: 'authenticated',
      exp: now + ACCESS_SECONDS,
      iat: now,
      iss: 'iem-offline',
      sub: user.id,
      email: user.email || '',
      phone: '',
      role: 'authenticated',
      is_anonymous: !!user.is_anonymous,
      session_id: sessionId,
      app_metadata: { provider: user.is_anonymous ? 'anonymous' : 'email' },
      user_metadata: user.raw_user_meta_data || {},
    };
    const refresh = crypto.randomBytes(24).toString('hex');
    await db.query('insert into auth.refresh_tokens (token, user_id, session_id) values ($1, $2, $3)', [refresh, user.id, sessionId]);
    return {
      access_token: jwt.sign(claims, secret),
      token_type: 'bearer',
      expires_in: ACCESS_SECONDS,
      expires_at: now + ACCESS_SECONDS,
      refresh_token: refresh,
      user: userJson(user),
    };
  }

  const fail = (res, status, code, message) => send(res, status, { code: status, error_code: code, msg: message, error: code, error_description: message });

  async function signIn(userId) {
    const { rows } = await db.query('update auth.users set last_sign_in_at = now(), updated_at = now() where id = $1 returning *', [userId]);
    return rows[0];
  }

  async function handle(req, res, subpath, query) {
    const method = req.method;

    if (method === 'GET' && subpath === '/settings') {
      return send(res, 200, { external: { anonymous_users: true, email: true }, disable_signup: false, mailer_autoconfirm: true, phone_autoconfirm: false, sms_provider: '' });
    }
    if (method === 'GET' && subpath === '/health') return send(res, 200, { name: 'iem-offline-auth' });

    if (method === 'POST' && subpath === '/signup') {
      const body = await readJson(req);
      const id = crypto.randomUUID();
      if (!body.email) {
        await db.query("insert into auth.users (id, is_anonymous, raw_user_meta_data) values ($1, true, $2)", [id, body.data || {}]);
      } else {
        if (!body.password || String(body.password).length < 6) return fail(res, 422, 'weak_password', 'Password should be at least 6 characters.');
        const email = String(body.email).trim().toLowerCase();
        const exists = await db.query('select 1 from auth.users where lower(email) = $1', [email]);
        if (exists.rowCount) return fail(res, 422, 'user_already_exists', 'User already registered');
        await db.query(
          `insert into auth.users (id, email, encrypted_password, email_confirmed_at, confirmed_at, raw_user_meta_data)
           values ($1, $2, extensions.crypt($3, extensions.gen_salt('bf')), now(), now(), $4)`,
          [id, email, String(body.password), body.data || {}],
        );
      }
      const user = await signIn(id);
      return send(res, 200, await session(user));
    }

    if (method === 'POST' && subpath === '/token') {
      const grant = query.get('grant_type');
      const body = await readJson(req);
      if (grant === 'password') {
        const email = String(body.email || '').trim().toLowerCase();
        const { rows } = await db.query(
          `select id from auth.users where lower(email) = $1 and deleted_at is null
             and encrypted_password = extensions.crypt($2, encrypted_password)`,
          [email, String(body.password || '')],
        );
        if (!rows.length) return fail(res, 400, 'invalid_credentials', 'Invalid login credentials');
        const user = await signIn(rows[0].id);
        return send(res, 200, await session(user));
      }
      if (grant === 'refresh_token') {
        const { rows } = await db.query(
          'update auth.refresh_tokens set revoked = true where token = $1 and not revoked returning user_id, session_id',
          [String(body.refresh_token || '')],
        );
        if (!rows.length) return fail(res, 400, 'refresh_token_not_found', 'Invalid Refresh Token: Refresh Token Not Found');
        const u = await db.query('select * from auth.users where id = $1 and deleted_at is null', [rows[0].user_id]);
        if (!u.rows.length) return fail(res, 400, 'user_not_found', 'User not found');
        return send(res, 200, await session(u.rows[0], rows[0].session_id));
      }
      return fail(res, 400, 'unsupported_grant_type', 'Unsupported grant type');
    }

    const claims = jwt.verify(bearer(req), secret);

    if (subpath === '/user') {
      if (!claims) return fail(res, 401, 'bad_jwt', 'Invalid JWT');
      if (method === 'PUT') {
        const body = await readJson(req);
        if (body.password) {
          await db.query("update auth.users set encrypted_password = extensions.crypt($2, extensions.gen_salt('bf')), updated_at = now() where id = $1", [claims.sub, String(body.password)]);
        }
        if (body.email) {
          await db.query('update auth.users set email = $2, is_anonymous = false, updated_at = now() where id = $1', [claims.sub, String(body.email).trim().toLowerCase()]);
        }
        if (body.data) {
          await db.query("update auth.users set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || $2::jsonb, updated_at = now() where id = $1", [claims.sub, body.data]);
        }
      }
      const { rows } = await db.query('select * from auth.users where id = $1 and deleted_at is null', [claims.sub]);
      if (!rows.length) return fail(res, 404, 'user_not_found', 'User not found');
      return send(res, 200, userJson(rows[0]));
    }

    if (method === 'POST' && subpath === '/logout') {
      if (claims) {
        const scope = query.get('scope') || 'global';
        if (scope === 'local') await db.query('update auth.refresh_tokens set revoked = true where session_id = $1', [claims.session_id]);
        else await db.query('update auth.refresh_tokens set revoked = true where user_id = $1', [claims.sub]);
      }
      return send(res, 204);
    }

    return fail(res, 404, 'not_found', 'This sign-in method is not available in the offline edition.');
  }

  return { handle };
}

module.exports = { createAuth };
