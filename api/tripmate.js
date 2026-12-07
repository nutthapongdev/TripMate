import { createHash, randomBytes } from 'node:crypto';
import { linkCoordinates, shortMapsLink } from '../public/maps.js';

const accessCookie = 'tripmate_access';
const refreshCookie = 'tripmate_refresh';
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const inviteToken = /^[a-f0-9]{64}$/;
const tripFields = ['title', 'destination', 'start_date', 'end_date', 'currency'];
const itemFields = ['kind', 'title', 'day', 'time', 'note', 'link', 'amount_cents', 'currency', 'paid_by', 'latitude', 'longitude'];

class ApiError extends Error {
  constructor(status, code, message) {
    super(message ?? code);
    this.status = status;
    this.code = code;
  }
}

function json(headers, status, payload) {
  return Response.json(payload, { status, headers });
}

function cookie(req, name) {
  return (req.headers.get('cookie') || '').split(';').map((part) => part.trim())
    .find((part) => part.startsWith(name + '='))?.slice(name.length + 1) ?? '';
}

function writeCookies(headers, session) {
  const secure = process.env.VERCEL || process.env.APP_URL?.startsWith('https://') ? '; Secure' : '';
  const flags = '; Path=/; HttpOnly; SameSite=Lax' + secure;
  headers.delete('Set-Cookie');
  const entries = [
    accessCookie + '=' + (session?.access_token ?? '') +
      '; Max-Age=' + (session ? Math.max(1, Number(session.expires_in || 3600) - 15) : 0) + flags,
    refreshCookie + '=' + (session?.refresh_token ?? '') +
      '; Max-Age=' + (session ? 60 * 60 * 24 * 30 : 0) + flags,
  ];
  for (const entry of entries) headers.append('Set-Cookie', entry);
}

async function requestBody(req) {
  if (!req.headers.get('content-type')?.startsWith('application/json')) {
    throw new ApiError(415, 'invalid_content_type');
  }
  const decoder = new TextDecoder();
  let size = 0;
  let raw = '';
  if (!req.body) throw new ApiError(400, 'invalid_input');
  for await (const chunk of req.body) {
    size += chunk.byteLength;
    if (size > 16000) throw new ApiError(413, 'invalid_input');
    raw += decoder.decode(chunk, { stream: true });
  }
  try {
    const value = JSON.parse(raw + decoder.decode());
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value;
  } catch {
    throw new ApiError(400, 'invalid_input');
  }
}

async function supabase(path, { method = 'GET', body, token, returning } = {}) {
  let response;
  try {
    response = await fetch(process.env.SUPABASE_URL.replace(/\/$/, '') + path, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: {
        apikey: process.env.SUPABASE_PUBLISHABLE_KEY,
        'Content-Type': 'application/json',
        ...(token && { Authorization: 'Bearer ' + token }),
        ...(returning && { Prefer: 'return=representation' }),
      },
      signal: AbortSignal.timeout(12000),
    });
  } catch {
    throw new ApiError(502, 'connection_failed');
  }
  const payload = response.status === 204 ? null : await response.json().catch(() => null);
  if (response.ok) return payload;
  const code = payload?.error_code ?? payload?.code;
  if (['trip_owner_required', 'invite_pending', 'invite_unavailable'].includes(payload?.message)) {
    throw new ApiError(response.status, payload.message);
  }
  if (payload?.message === 'trip_dates_exclude_items') {
    throw new ApiError(409, 'trip_dates_exclude_items');
  }
  if (payload?.message === 'item_outside_trip_dates') {
    throw new ApiError(409, 'item_outside_trip_dates');
  }
  if (response.status === 429) throw new ApiError(429, 'rate_limited');
  if (response.status >= 500 || !payload) throw new ApiError(502, 'connection_failed');
  throw new ApiError(response.status, code || 'request_failed');
}

async function readMapCoordinates(value) {
  if (typeof value !== 'string' || value.length > 1000) throw new ApiError(400, 'invalid_input');
  const position = linkCoordinates(value);
  if (position) return position;
  const short = shortMapsLink(value);
  if (!short) return null;

  let location = short;
  const signal = AbortSignal.timeout(4000);
  for (let hop = 0; hop < 2; hop += 1) {
    // Only the known Google Maps short-link hosts are contacted.
    const response = await fetch(location, { redirect: 'manual', signal });
    const next = response.headers.get('location');
    await response.body?.cancel();
    if (response.status < 300 || response.status >= 400 || !next) return null;
    const redirected = new URL(next, location).href;
    const expandedPosition = linkCoordinates(redirected);
    if (expandedPosition) return expandedPosition;
    location = shortMapsLink(redirected);
    if (!location) return null;
  }
  return null;
}

async function accessToken(req, headers) {
  const access = cookie(req, accessCookie);
  if (access) return access;
  const refresh = cookie(req, refreshCookie);
  if (!refresh) return '';
  let session;
  try {
    session = await supabase('/auth/v1/token?grant_type=refresh_token', {
      method: 'POST', body: { refresh_token: refresh },
    });
  } catch (error) {
    if ([400, 401, 403].includes(error.status)) {
      writeCookies(headers, null);
      return '';
    }
    throw error;
  }
  writeCookies(headers, session);
  return session.access_token;
}

function selectFields(source, fields) {
  return Object.fromEntries(fields.filter((field) => Object.hasOwn(source, field))
    .map((field) => [field, source[field]]));
}

function requireId(id) {
  if (typeof id !== 'string' || !uuid.test(id)) throw new ApiError(400, 'invalid_input');
  return id;
}

function inviteDigest(value) {
  if (typeof value !== 'string' || !inviteToken.test(value)) throw new ApiError(400, 'invite_unavailable');
  return createHash('sha256').update(value).digest('hex');
}

function sharingRpc(name, body, token) {
  return supabase('/rest/v1/rpc/' + name, { method: 'POST', body, token });
}

function authArgs(body) {
  const email = typeof body.email === 'string' ? body.email.trim() : '';
  if (!email || email.length > 254 || !email.includes('@')) throw new ApiError(400, 'invalid_input');
  return { email };
}

async function authenticate(action, body, headers) {
  const { email } = authArgs(body);
  let session;
  if (action === 'verify') {
    if (typeof body.code !== 'string' || !/^\d{6,10}$/.test(body.code)) {
      throw new ApiError(400, 'invalid_input');
    }
    session = await supabase('/auth/v1/verify', {
      method: 'POST', body: { email, token: body.code, type: 'email' },
    });
  } else if (action === 'resend') {
    await supabase('/auth/v1/resend', { method: 'POST', body: { email, type: 'signup' } });
    return { pending: true };
  } else {
    const password = body.password;
    if (typeof password !== 'string' || !password || Buffer.byteLength(password) > 72 ||
        (action === 'register' && password.length < 8)) {
      throw new ApiError(400, 'invalid_password');
    }
    session = await supabase(action === 'register' ? '/auth/v1/signup' : '/auth/v1/token?grant_type=password', {
      method: 'POST', body: { email, password },
    });
  }
  if (action === 'register' && !session?.access_token) return { pending: true };
  if (!session?.access_token || !session.refresh_token || !session.user?.email) {
    throw new ApiError(502, 'connection_failed');
  }
  writeCookies(headers, session);
  return { email: session.user.email, userId: session.user.id ?? null };
}

async function updateData(action, body, token) {
  const isTrip = action.endsWith('Trip');
  const table = isTrip ? 'trips' : 'trip_items';
  const fields = isTrip ? tripFields : itemFields;
  const isDelete = action.startsWith('delete');
  const creating = action.startsWith('create');
  const filter = creating ? '' : '?id=eq.' + requireId(body.id);
  const values = selectFields(body, fields);
  if (creating && !isTrip) values.trip_id = requireId(body.trip_id);
  if (creating) values.id = requireId(body.id);
  const results = await supabase('/rest/v1/' + table + filter, {
    token,
    method: isDelete ? 'DELETE' : creating ? 'POST' : 'PATCH',
    returning: true,
    body: isDelete ? undefined : values,
  });
  if (!results?.[0]) throw new ApiError(404, 'not_found');
  return results[0];
}

function sameOrigin(req) {
  const origin = req.headers.get('origin');
  if (req.headers.get('sec-fetch-site') === 'cross-site' || !origin) return false;
  try {
    const url = new URL(origin);
    return url.host === new URL(req.url).host &&
      ['https:', ...(process.env.VERCEL ? [] : ['http:'])].includes(url.protocol);
  } catch { return false; }
}

export async function handler(req) {
  const headers = new Headers({
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  const url = new URL(req.url);
  const action = url.searchParams.get('action') || 'session';
  try {
    if (!['GET', 'POST'].includes(req.method)) throw new ApiError(405, 'method_not_allowed');
    if (req.method === 'POST' && !sameOrigin(req)) throw new ApiError(403, 'invalid_origin');
    if (req.method === 'POST' && action === 'mapLocation') {
      const { link } = await requestBody(req);
      return json(headers, 200, { position: await readMapCoordinates(link) });
    }
    const configured = Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_PUBLISHABLE_KEY);
    if (!configured && action === 'session' && req.method === 'GET') {
      return json(headers, 200, { configured: false, email: null });
    }
    if (!configured) throw new ApiError(503, 'not_configured');

    if (req.method === 'POST' && ['login', 'register', 'verify', 'resend'].includes(action)) {
      return json(headers, 200, await authenticate(action, await requestBody(req), headers));
    }

    if (req.method === 'POST' && action === 'logout') {
      try {
        const token = await accessToken(req, headers);
        if (token) await supabase('/auth/v1/logout?scope=local', { method: 'POST', token });
      } finally {
        writeCookies(headers, null);
      }
      return json(headers, 200, {});
    }

    const token = await accessToken(req, headers);
    if (req.method === 'GET' && action === 'session') {
      const user = token ? await supabase('/auth/v1/user', { token }) : null;
      return json(headers, 200, { configured: true, email: user?.email ?? null, userId: user?.id ?? null });
    }
    if (!token) throw new ApiError(401, 'session_required');

    if (req.method === 'GET' && action === 'trips') {
      const trips = await supabase('/rest/v1/trips?order=start_date.desc,created_at.desc', { token });
      return json(headers, 200, trips);
    }
    if (req.method === 'GET' && action === 'items') {
      const tripId = requireId(url.searchParams.get('trip'));
      const items = await supabase('/rest/v1/trip_items?trip_id=eq.' + tripId + '&order=created_at.asc,id.asc', { token });
      return json(headers, 200, items);
    }
    if (req.method === 'GET' && action === 'sharing') {
      const data = await sharingRpc('trip_sharing', { p_trip: requireId(url.searchParams.get('trip')) }, token);
      return json(headers, 200, data);
    }
    if (req.method === 'POST' && action === 'createInvite') {
      const { trip_id } = await requestBody(req);
      const invite = randomBytes(32).toString('hex');
      const expiresAt = await sharingRpc('trip_invite_create', {
        p_trip: requireId(trip_id), p_digest: inviteDigest(invite),
      }, token);
      return json(headers, 200, { invite, expiresAt });
    }
    if (req.method === 'POST' && action === 'acceptInvite') {
      const { invite } = await requestBody(req);
      const tripId = await sharingRpc('trip_invite_accept', { p_digest: inviteDigest(invite) }, token);
      return json(headers, 200, { tripId });
    }
    if (req.method === 'POST' && (action === 'revokeInvite' || action === 'removeMember')) {
      const { trip_id, member_id } = await requestBody(req);
      const params = { p_trip: requireId(trip_id) };
      if (action === 'removeMember') params.p_member = requireId(member_id);
      await sharingRpc(action === 'revokeInvite' ? 'trip_invite_revoke' : 'trip_member_remove', params, token);
      return json(headers, 200, {});
    }
    if (req.method === 'POST' && ['createTrip', 'editTrip', 'deleteTrip', 'createItem', 'editItem', 'deleteItem'].includes(action)) {
      const row = await updateData(action, await requestBody(req), token);
      return json(headers, 200, row);
    }
    throw new ApiError(404, 'not_found');
  } catch (error) {
    if (!(error instanceof ApiError)) return json(headers, 500, { code: 'request_failed' });
    if (req.method === 'GET' && action === 'session' && [401, 403].includes(error.status)) {
      writeCookies(headers, null);
      return json(headers, 200, { configured: true, email: null });
    }
    return json(headers, error.status, { code: error.code });
  }
}

export default { fetch: handler };
