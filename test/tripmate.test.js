import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { dateRange, amountInCents, safeLink, sumExpenses } from '../public/model.js';
import { handler } from '../api/tripmate.js';

test('creates inclusive day tabs across a leap day and rejects invalid ranges', () => {
  assert.deepEqual(dateRange('2028-02-28', '2028-03-01'), ['2028-02-28', '2028-02-29', '2028-03-01']);
  assert.deepEqual(dateRange('2028-02-28', '2028-02-28'), ['2028-02-28']);
  assert.deepEqual(dateRange('2028-02-28', '2028-02-27'), []);
  assert.deepEqual(dateRange('2028-01-01', '2029-01-01'), []);
});

test('sums expenses per currency and accepts safe external URLs', () => {
  assert.equal(amountInCents('12.01'), 1201);
  assert.equal(amountInCents('12.10'), 1210);
  assert.equal(amountInCents('12.101'), null);
  assert.equal(amountInCents('1e6'), null);
  assert.deepEqual([...sumExpenses([
    { kind: 'expense', amount_cents: 3000, currency: 'THB' },
    { kind: 'expense', amount_cents: 70000, currency: 'JPY' },
    { kind: 'expense', amount_cents: 3400, currency: 'THB' },
  ])], [['THB', 6400], ['JPY', 70000]]);
  assert.equal(safeLink('javascript:alert(1)'), '');
  assert.equal(safeLink('https://example.com/maps'), 'https://example.com/maps');
});

async function request(action, { method = 'GET', body, cookie, origin = 'https://tripmate.example' } = {}) {
  const target = new URL('/api/tripmate?action=' + action, 'https://tripmate.example');
  const response = await handler(new Request(target, {
    method,
    headers: { origin, ...(cookie && { cookie }), 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }));
  return { status: response.status, headers: response.headers, result: await response.json() };
}

test('requires account credentials and same-origin writes, keeping tokens off the response body', async (t) => {
  const userId = 'a2000000-0000-4000-8000-000000000001';
  const previous = process.env.SUPABASE_URL;
  const previousKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  process.env.SUPABASE_URL = 'https://test.supabase.co';
  process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_example';
  t.after(() => {
    if (previous === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = previous;
    if (previousKey === undefined) delete process.env.SUPABASE_PUBLISHABLE_KEY;
    else process.env.SUPABASE_PUBLISHABLE_KEY = previousKey;
  });
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.endsWith('grant_type=password')) {
      assert.equal(JSON.parse(options.body).email, 'demo@example.com');
      return Response.json({ access_token: 'access', refresh_token: 'refresh', user: { email: 'demo@example.com', id: userId } });
    }
    assert.equal(options.headers.Authorization, 'Bearer access');
    const payload = JSON.parse(options.body);
    assert.equal(payload.owner_id, undefined);
    assert.equal(payload.title, 'Japan');
    return Response.json([{ id: payload.id, title: payload.title }]);
  });
  assert.equal((await request('trips')).status, 401);
  assert.equal((await request('login', { method: 'POST', origin: 'https://other.example', body: {} })).status, 403);
  const login = await request('login', { method: 'POST', body: { email: 'demo@example.com', password: 'example123' } });
  assert.deepEqual(login.result, { email: 'demo@example.com', userId });
  assert.ok(login.headers.getSetCookie().every((entry) => entry.includes('HttpOnly') && entry.includes('SameSite=Lax')));
  assert.match(login.headers.get('Cache-Control'), /no-store/);
  const trip = await request('createTrip', {
    method: 'POST', cookie: 'tripmate_access=access',
    body: { id: 'a1000000-0000-4000-8000-000000000001', owner_id: 'spoofed', title: 'Japan' },
  });
  assert.equal(trip.result.title, 'Japan');
});

test('creates and redeems invitations through authenticated RPCs using a digest', async (t) => {
  const previous = {
    SUPABASE_URL: process.env.SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY: process.env.SUPABASE_PUBLISHABLE_KEY,
  };
  process.env.SUPABASE_URL = 'https://test.supabase.co';
  process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_example';
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const tripId = 'a1000000-0000-4000-8000-000000000001';
  const expiresAt = '2026-12-14T00:00:00Z';
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.Authorization, 'Bearer access');
    const rpc = new URL(url).pathname.split('/').at(-1);
    calls.push([rpc, JSON.parse(options.body)]);
    if (rpc === 'trip_invite_create') return Response.json(expiresAt);
    if (rpc === 'trip_invite_accept' && calls.length === 2) return Response.json(tripId);
    return Response.json({ message: 'invite_unavailable', code: 'P0001' }, { status: 400 });
  });
  const post = { method: 'POST', cookie: 'tripmate_access=access' };
  assert.equal((await request('acceptInvite', { ...post, cookie: '', body: { invite: 'a'.repeat(64) } })).status, 401);
  assert.equal((await request('acceptInvite', { ...post, body: { invite: 'bad' } })).result.code, 'invite_unavailable');
  const created = await request('createInvite', { ...post, body: { trip_id: tripId } });
  assert.equal(created.status, 200);
  assert.equal(created.result.expiresAt, expiresAt);
  assert.match(created.result.invite, /^[a-f0-9]{64}$/);
  const digest = createHash('sha256').update(created.result.invite).digest('hex');
  assert.deepEqual(calls[0], ['trip_invite_create', { p_trip: tripId, p_digest: digest }]);

  const accept = { ...post, body: { invite: created.result.invite } };
  assert.deepEqual((await request('acceptInvite', accept)).result, { tripId });
  assert.deepEqual(calls[1], ['trip_invite_accept', { p_digest: digest }]);
  assert.equal((await request('acceptInvite', accept)).result.code, 'invite_unavailable');
});

test('resolves map share redirects without following an unapproved host', async (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.redirect, 'manual');
    calls.push(url);
    const location = url.endsWith('Allowed')
      ? 'https://www.google.com/maps/place/Fuji/data=!3d35.36!4d138.73'
      : 'https://example.com/maps?q=35.36,138.73';
    return new Response(null, { status: 302, headers: { location } });
  });

  const fromLong = await request('mapLocation', {
    method: 'POST', body: { link: 'https://www.google.com/maps/search/?api=1&query=35.36%2C138.73' },
  });
  assert.deepEqual(fromLong.result.position, { latitude: 35.36, longitude: 138.73 });
  assert.equal(calls.length, 0);
  const fromShort = await request('mapLocation', {
    method: 'POST', body: { link: 'https://maps.app.goo.gl/Allowed' },
  });
  assert.deepEqual(fromShort.result.position, fromLong.result.position);
  const blocked = await request('mapLocation', {
    method: 'POST', body: { link: 'https://maps.app.goo.gl/Blocked' },
  });
  assert.equal(blocked.result.position, null);
  const site = await request('mapLocation', {
    method: 'POST', body: { link: 'https://example.com/maps?q=35.36,138.73' },
  });
  assert.equal(site.result.position, null);
  assert.deepEqual(calls, ['https://maps.app.goo.gl/Allowed', 'https://maps.app.goo.gl/Blocked']);
});
