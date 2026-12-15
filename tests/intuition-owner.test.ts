import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handleOwnerGoogleGet, handleOwnerGooglePost } from '../api/_lib/intuitionOwnerGoogle.js';
import {
  INTUITION_ORIGIN, OWNER_DEVICE, OWNER_OAUTH, OWNER_SESSION, getOwnerConfig,
  getOwnerCookie, hasOwnerSession, ownerOpen, ownerSeal, requireOwner,
} from '../api/_lib/intuitionOwnerSession.js';

process.env.INTUITION_OWNER_GOOGLE_EMAIL = 'owner@example.test';
process.env.INTUITION_GOAL_INBOX_KEY = 'fixture-secret-not-for-live-use-32plus';
const config = getOwnerConfig()!;
const path = INTUITION_ORIGIN + '/api/schoolwork/oauth';
function req(query: string, opts: { cookie?: string; method?: string; origin?: string } = {}) {
  const headers = new Headers();
  if (opts.cookie) headers.set('Cookie', opts.cookie);
  if (opts.method === 'POST') headers.set('Origin', opts.origin ?? INTUITION_ORIGIN);
  return new Request(path + query, { method: opts.method ?? 'GET', headers });
}
function cookie(response: Response, name: string) {
  const found = response.headers.getSetCookie().find((c) => c.startsWith(name + '='));
  assert.ok(found, name + ' cookie should be present');
  assert.match(found, /HttpOnly/);
  assert.match(found, /Secure/);
  assert.match(found, /SameSite=Lax/);
  return found.split(';')[0];
}

test('signed owner cookie uses the configured account and rejects tampering, expiry and duplicate cookies', () => {
  assert.equal(requireOwner(req(''))?.status, 401);
  const raw = ownerSeal(config, { kind: 'owner', id: config.email, exp: Date.now() + 1000 });
  assert.equal(hasOwnerSession(req('', { cookie: OWNER_SESSION + '=' + raw }), config), true);
  assert.equal(ownerOpen(config, raw + 'x', 'owner'), null);
  assert.equal(ownerOpen(config, raw, 'owner', Date.now() + 1500), null);
  const duplicate = OWNER_SESSION + '=' + raw + '; ' + OWNER_SESSION + '=' + raw;
  assert.equal(getOwnerCookie(req('', { cookie: duplicate }), OWNER_SESSION), '');
  assert.equal(requireOwner(req('', { method: 'POST', cookie: OWNER_SESSION + '=' + raw, origin: 'https://other.example.test' }))?.status, 403);
});

test('Google sign-in bridges to the paired iPhone session and rejects unrelated accounts and bad state', async () => {
  const pairs = new Map<string, { email: string; expires: number }>();
  let email = 'someone-else@example.test';
  let authWrites = 0, tokenCalls = 0;
  const deps: NonNullable<Parameters<typeof handleOwnerGoogleGet>[1]> = {
    loadAuth: async () => ({ clientId: 'test-client', clientSecret: 'test-client-secret', refreshToken: '', connectedEmail: null }),
    saveAuth: async (patch) => { assert.equal(patch.connectedEmail, config.email); authWrites++; },
    fetch: async (input, init) => {
      const url = String(input);
      if (url.endsWith('/token')) {
        tokenCalls++;
        const body = init?.body as URLSearchParams;
        assert.equal(body.get('redirect_uri'), path);
        assert.match(body.get('code_verifier')!, /^[A-Za-z0-9_-]{43}$/);
        return Response.json({ access_token: 'mock-access', refresh_token: 'mock-refresh',
          scope: 'openid email https://www.googleapis.com/auth/spreadsheets' });
      }
      assert.equal(url, 'https://openidconnect.googleapis.com/v1/userinfo');
      return Response.json({ email, email_verified: true });
    },
    readPair: async (id) => pairs.has(id) ? { data: pairs.get(id)!, url: id } : null,
    writePair: async (id, data) => { pairs.set(id, data); },
    deletePair: async (id) => { pairs.delete(id); },
  };
  const init = await handleOwnerGooglePost(req('?action=owner-init', { method: 'POST' }), deps);
  const device = cookie(init, OWNER_DEVICE);
  const pair = await init.json() as { start: string; matchCode: string };
  const ticket = new URL(pair.start, INTUITION_ORIGIN).searchParams.get('ticket');
  assert.ok(ticket);
  const intro = await handleOwnerGoogleGet(req('?action=owner-start&ticket=' + ticket), deps);
  assert.match(await intro.text(), new RegExp(pair.matchCode));
  const start = await handleOwnerGoogleGet(req('?action=owner-authorize&ticket=' + ticket), deps);
  assert.equal(start.status, 302);
  const oauth = cookie(start, OWNER_OAUTH);
  const redirect = new URL(start.headers.get('Location')!);
  assert.equal(redirect.origin, 'https://accounts.google.com');
  assert.equal(redirect.searchParams.get('code_challenge_method'), 'S256');
  const state = redirect.searchParams.get('state');
  assert.equal((await handleOwnerGoogleGet(req('?code=x&state=not-matching', { cookie: oauth }), deps)).status, 400);
  assert.equal(tokenCalls, 0);
  const callback = '?code=x&state=' + state;
  assert.equal((await handleOwnerGoogleGet(req(callback, { cookie: oauth }), deps)).status, 403);
  assert.equal(authWrites, 0);
  const pending = await handleOwnerGooglePost(req('?action=owner-finish', { cookie: device, method: 'POST' }), deps);
  assert.equal((await pending.json()).pending, true);
  email = config.email;
  const approved = await handleOwnerGoogleGet(req(callback, { cookie: oauth }), deps);
  assert.equal(approved.status, 200);
  assert.equal(authWrites, 1);
  assert.equal((await handleOwnerGooglePost(req('?action=owner-finish', { method: 'POST' }), deps)).status, 410);
  const claimed = await handleOwnerGooglePost(req('?action=owner-finish', { cookie: device, method: 'POST' }), deps);
  assert.equal((await claimed.json()).signedIn, true);
  assert.equal(hasOwnerSession(req('', { cookie: cookie(claimed, OWNER_SESSION) }), config), true);
  assert.equal(pairs.size, 0);
});
