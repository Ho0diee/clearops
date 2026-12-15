import { del, get, put, BlobNotFoundError } from '@vercel/blob';
import { loadGoogleAuthState, saveGoogleAuthState } from './googleSheets.js';
import {
  INTUITION_ORIGIN, OWNER_DEVICE, OWNER_OAUTH, OWNER_PAIR_TTL,
  createOwnerSession, getOwnerCookie, getOwnerConfig, hasOwnerSession,
  ownerChallenge, ownerCookie, ownerEqual, ownerJson, ownerNonce, ownerOpen, ownerSameOrigin, ownerSeal,
  type OwnerConfig,
} from './intuitionOwnerSession.js';

const CALLBACK = INTUITION_ORIGIN + '/api/schoolwork/oauth';
const PAIR_ID = /^[A-Za-z0-9_-]{43}$/;
const pairPath = (id: string) => 'intuition/owner-pair-v1/' + id + '.json';
const pairCode = (id: string) => id.slice(0, 6);
interface PendingPair { email: string; expires: number }

const ownerDeps = {
  loadAuth: loadGoogleAuthState,
  saveAuth: saveGoogleAuthState,
  fetch: (...args: Parameters<typeof fetch>) => fetch(...args),
  async readPair(id: string): Promise<{ data: PendingPair; url: string } | null> {
    try {
      const pending = await get(pairPath(id), { access: 'private', useCache: false });
      if (!pending || pending.statusCode !== 200 || !pending.stream) return null;
      return { data: await new Response(pending.stream).json() as PendingPair, url: pending.blob.url };
    } catch (error) {
      if (error instanceof BlobNotFoundError) return null;
      throw error;
    }
  },
  async writePair(id: string, data: PendingPair): Promise<void> {
    await put(pairPath(id), JSON.stringify(data), {
      access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true,
    });
  },
  async deletePair(url: string): Promise<void> { await del(url); },
};
type OwnerGoogleDeps = typeof ownerDeps;


function showPage(message: string, continuePath?: string, cookies: string[] = [], status = 200): Response {
  // Messages and links on this page are selected from static templates plus URL-safe random tokens.
  const headers = new Headers({
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'private, no-store',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; style-src 'unsafe-inline'",
    'X-Content-Type-Options': 'nosniff',
  });
  for (const value of cookies) headers.append('Set-Cookie', value);
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Intuition sign-in</title><body style="font-family:system-ui;padding:2rem;max-width:35rem;margin:auto"><h1>Intuition</h1><p>${message}</p>${continuePath ? `<p><a href="${continuePath}">Continue</a></p>` : ''}</body></html>`, { headers, status });
}

export async function handleOwnerGooglePost(request: Request, deps: OwnerGoogleDeps = ownerDeps): Promise<Response> {
  const config = getOwnerConfig();
  if (!config) return ownerJson({ error: 'Owner sign-in is not configured.' }, 503);
  if (!ownerSameOrigin(request)) return ownerJson({ error: 'Open Intuition to sign in.' }, 403);
  const action = new URL(request.url).searchParams.get('action');
  if (action === 'owner-init') {
    const old = ownerOpen(config, getOwnerCookie(request, OWNER_DEVICE), 'device');
    const id = old && PAIR_ID.test(old.id) ? old.id : ownerNonce();
    const exp = old && old.id === id ? old.exp : Date.now() + OWNER_PAIR_TTL * 1000;
    const device = ownerSeal(config, { kind: 'device', id, exp });
    const ticket = ownerSeal(config, { kind: 'ticket', id, exp });
    return ownerJson({
      start: '/api/schoolwork/oauth?action=owner-start&ticket=' + ticket,
      matchCode: pairCode(id),
    }, 200, [ownerCookie(OWNER_DEVICE, device, Math.max(1, Math.ceil((exp - Date.now()) / 1000)))]);
  }
  if (action !== 'owner-finish') return ownerJson({ error: 'Unsupported sign-in action.' }, 400);
  const device = ownerOpen(config, getOwnerCookie(request, OWNER_DEVICE), 'device');
  if (!device || !PAIR_ID.test(device.id)) return hasOwnerSession(request, config)
    ? ownerJson({ signedIn: true }) : ownerJson({ expired: true }, 410);

  try {
    const pending = await deps.readPair(device.id);
    if (!pending) return ownerJson({ pending: true });
    const saved = pending.data;
    if (saved.email !== config.email || typeof saved.expires !== 'number' || saved.expires <= Date.now()) {
      return ownerJson({ expired: true }, 410);
    }
    await deps.deletePair(pending.url);
    return ownerJson({ signedIn: true }, 200, [createOwnerSession(config), ownerCookie(OWNER_DEVICE, '', 0)]);
  } catch {
    return ownerJson({ error: 'Could not finish Google sign-in.' }, 503);
  }
}

async function beginGoogle(config: OwnerConfig, ticket: string | null, deps: OwnerGoogleDeps): Promise<Response> {
  const pair = ticket ? ownerOpen(config, ticket, 'ticket') : null;
  if (ticket && (!pair || !PAIR_ID.test(pair.id))) return showPage('This sign-in expired. Open the Day screen to start again.', undefined, [], 410);
  const auth = await deps.loadAuth();
  if (!auth.clientId || !auth.clientSecret) return showPage('Google sign-in is not configured.', undefined, [], 503);
  const state = ownerNonce();
  const verifier = ownerNonce();
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  const params: Record<string, string> = {
    client_id: auth.clientId, redirect_uri: CALLBACK, response_type: 'code',
    access_type: 'offline', prompt: 'consent', login_hint: config.email, state,
    code_challenge_method: 'S256', code_challenge: ownerChallenge(verifier),
    scope: 'openid email https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/documents',
  };
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  const signed = ownerSeal(config, { kind: 'oauth', id: state, pair: pair?.id, verifier,
    exp: Math.min(pair?.exp ?? Infinity, Date.now() + OWNER_PAIR_TTL * 1000) });
  return new Response(null, { status: 302, headers: {
    Location: url.toString(), 'Set-Cookie': ownerCookie(OWNER_OAUTH, signed, OWNER_PAIR_TTL),
    'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
  } });
}

export async function handleOwnerGoogleGet(request: Request, deps: OwnerGoogleDeps = ownerDeps): Promise<Response> {
  const config = getOwnerConfig();
  const url = new URL(request.url);
  if (!config || url.origin !== INTUITION_ORIGIN) return ownerJson({ error: 'Open the production Intuition app to sign in.' }, 503);
  try {
    const action = url.searchParams.get('action');
    if (action === 'owner-start') {
      const ticket = url.searchParams.get('ticket') || '';
      const pair = ownerOpen(config, ticket, 'ticket');
      if (!pair || !PAIR_ID.test(pair.id)) return showPage('This sign-in expired. Open the Day screen to start again.', undefined, [], 410);
      return showPage(`Continue only if you opened this from Intuition and its Day screen shows <strong>${pairCode(pair.id)}</strong>.`,
        '/api/schoolwork/oauth?action=owner-authorize&amp;ticket=' + ticket);
    }
    if (action === 'owner-authorize') return await beginGoogle(config, url.searchParams.get('ticket') || 'missing', deps);
    if (action === 'start') return await beginGoogle(config, null, deps);
    if (url.searchParams.has('error')) return showPage('Google sign-in did not complete. Open Intuition to try again.', undefined, [ownerCookie(OWNER_OAUTH, '', 0)], 400);
    const code = url.searchParams.get('code');
    if (!code) return ownerJson({ signedIn: hasOwnerSession(request, config) });

    const txn = ownerOpen(config, getOwnerCookie(request, OWNER_OAUTH), 'oauth');
    const state = url.searchParams.get('state') || '';
    const clear = ownerCookie(OWNER_OAUTH, '', 0);
    if (!txn?.verifier || !PAIR_ID.test(txn.verifier) || !ownerEqual(state, txn.id)) {
      return showPage('This sign-in session expired or did not match. Open Intuition to try again.', undefined, [clear], 400);
    }
    const auth = await deps.loadAuth();
    const tokenResponse = await deps.fetch('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: auth.clientId, client_secret: auth.clientSecret, redirect_uri: CALLBACK,
        code, code_verifier: txn.verifier, grant_type: 'authorization_code',
      }),
      signal: AbortSignal.timeout(9000),
    });
    const token = (await tokenResponse.json()) as { access_token?: string; refresh_token?: string; scope?: string };
    if (!tokenResponse.ok || !token.access_token || !token.refresh_token
      || !token.scope?.split(/\s+/).includes('https://www.googleapis.com/auth/spreadsheets')) {
      return showPage('Google did not grant offline Sheets access. Try signing in again and allow Sheets access.', undefined, [clear], 400);
    }
    const profileResponse = await deps.fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: 'Bearer ' + token.access_token }, signal: AbortSignal.timeout(9000),
    });
    const profile = (await profileResponse.json()) as { email?: string; email_verified?: boolean };
    if (!profileResponse.ok || profile.email_verified !== true || profile.email?.trim().toLowerCase() !== config.email) {
      return showPage('Choose the Google account that owns this Intuition installation.', undefined, [clear], 403);
    }
    await deps.saveAuth({ refreshToken: token.refresh_token, connectedEmail: config.email });
    if (txn.pair && PAIR_ID.test(txn.pair)) {
      await deps.writePair(txn.pair, { email: config.email, expires: txn.exp });
    }
    if (!txn.pair) {
      const headers = new Headers({ Location: '/', 'Cache-Control': 'no-store' });
      for (const value of [clear, createOwnerSession(config)]) headers.append('Set-Cookie', value);
      return new Response(null, { status: 302, headers });
    }
    return showPage('Google is connected. Return to Intuition; the Day screen will import your goals automatically.', '/', [clear, createOwnerSession(config)]);
  } catch {
    return showPage('Could not complete Google sign-in. Open Intuition to try again.', undefined, [ownerCookie(OWNER_OAUTH, '', 0)], 502);
  }
}
