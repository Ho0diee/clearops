import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const INTUITION_ORIGIN = 'https://airbnb710.com';
export const OWNER_SESSION = '__Host-intuition-owner';
export const OWNER_DEVICE = '__Host-intuition-owner-device';
export const OWNER_OAUTH = '__Host-intuition-owner-oauth';
export const OWNER_PAIR_TTL = 600;
export const OWNER_SESSION_TTL = 30 * 24 * 60 * 60;

export interface OwnerConfig {
  email: string;
  key: string;
}

export function ownerModeEnabled(): boolean {
  return Boolean(process.env.INTUITION_OWNER_GOOGLE_EMAIL?.trim());
}

export function getOwnerConfig(): OwnerConfig | null {
  const email = process.env.INTUITION_OWNER_GOOGLE_EMAIL?.trim().toLowerCase() || '';
  const key = process.env.INTUITION_GOAL_INBOX_KEY?.trim() || '';
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && key.length >= 32 ? { email, key } : null;
}

type Kind = 'owner' | 'device' | 'ticket' | 'oauth';
interface Claim { kind: Kind; id: string; exp: number; pair?: string; verifier?: string }

export const ownerNonce = () => randomBytes(32).toString('base64url');
export const ownerChallenge = (value: string) => createHash('sha256').update(value).digest('base64url');
const stableBytes = (value: string) => createHash('sha256').update(value).digest();
export const ownerEqual = (a: string, b: string) => timingSafeEqual(stableBytes(a), stableBytes(b));

export function ownerSeal(config: OwnerConfig, claim: Claim): string {
  const data = Buffer.from(JSON.stringify(claim)).toString('base64url');
  return data + '.' + createHmac('sha256', config.key).update('intuition-owner:' + data).digest('base64url');
}

export function ownerOpen(config: OwnerConfig, raw: string, kind: Kind, at = Date.now()): Claim | null {
  if (!/^[A-Za-z0-9_-]{1,1400}\.[A-Za-z0-9_-]{43}$/.test(raw)) return null;
  const [data, sig] = raw.split('.');
  const expected = createHmac('sha256', config.key).update('intuition-owner:' + data).digest('base64url');
  if (!ownerEqual(sig, expected)) return null;
  try {
    const claim = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as Partial<Claim>;
    return claim.kind === kind && typeof claim.id === 'string'
      && typeof claim.exp === 'number' && Number.isSafeInteger(claim.exp) && claim.exp > at
      ? claim as Claim : null;
  } catch {
    return null;
  }
}

export function ownerCookie(name: string, value: string, maxAge: number): string {
  return `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

export function getOwnerCookie(request: Request, name: string): string {
  const prefix = name + '=';
  const cookies = request.headers.get('cookie')?.split(';').map((x) => x.trim()) ?? [];
  const matches = cookies.filter((x) => x.startsWith(prefix));
  return matches.length === 1 ? matches[0].slice(prefix.length) : '';
}

export function createOwnerSession(config: OwnerConfig, at = Date.now()): string {
  return ownerCookie(OWNER_SESSION, ownerSeal(config, {
    kind: 'owner', id: config.email, exp: at + OWNER_SESSION_TTL * 1000,
  }), OWNER_SESSION_TTL);
}

export function ownerSameOrigin(request: Request): boolean {
  return new URL(request.url).origin === INTUITION_ORIGIN && request.headers.get('origin') === INTUITION_ORIGIN;
}

export function hasOwnerSession(request: Request, config: OwnerConfig): boolean {
  if (new URL(request.url).origin !== INTUITION_ORIGIN) return false;
  const claim = ownerOpen(config, getOwnerCookie(request, OWNER_SESSION), 'owner');
  return claim !== null && ownerEqual(claim.id, config.email);
}

export function ownerJson(body: unknown, status = 200, cookies: string[] = []): Response {
  const headers = new Headers({ 'Cache-Control': 'private, no-store', Vary: 'Cookie' });
  for (const value of cookies) headers.append('Set-Cookie', value);
  return Response.json(body, { status, headers });
}

export function requireOwner(request: Request): Response | null {
  if (!ownerModeEnabled()) return null;
  const config = getOwnerConfig();
  if (!config) return ownerJson({ error: 'Intuition owner sign-in is not configured.' }, 503);
  if (!['GET', 'HEAD'].includes(request.method) && !ownerSameOrigin(request)) {
    return ownerJson({ error: 'Open Intuition to continue.' }, 403);
  }
  if (!hasOwnerSession(request, config)) return ownerJson({ needsAuth: true, error: 'Sign in with Google in Intuition.' }, 401);
  return null;
}
