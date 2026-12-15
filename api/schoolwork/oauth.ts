import { loadGoogleAuthState, saveGoogleAuthState } from '../_lib/googleSheets.js';
import { ownerModeEnabled } from '../_lib/intuitionOwnerSession.js';
import { handleOwnerGoogleGet, handleOwnerGooglePost } from '../_lib/intuitionOwnerGoogle.js';

function getRedirectUri(request: Request): string {
  const url = new URL(request.url);
  return `${url.origin}/api/schoolwork/oauth`;
}

export async function POST(request: Request): Promise<Response> {
  if (ownerModeEnabled()) return handleOwnerGooglePost(request);
  try {
    const body = (await request.json().catch(() => ({}))) as {
      action?: string;
      clientId?: string;
      clientSecret?: string;
    };
    if (body?.action !== 'save-client-secret') {
      return Response.json({ ok: false, error: 'Unsupported action' }, { status: 400 });
    }
    const clientSecret = typeof body.clientSecret === 'string' ? body.clientSecret.trim() : '';
    const clientId = typeof body.clientId === 'string' ? body.clientId.trim() : undefined;
    if (!clientSecret) {
      return Response.json({ ok: false, error: 'Missing clientSecret' }, { status: 400 });
    }
    await saveGoogleAuthState({ clientId, clientSecret });
    return Response.json({ ok: true }, { status: 200 });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'Failed to save client secret' },
      { status: 500 }
    );
  }
}

export async function GET(request: Request): Promise<Response> {
  if (ownerModeEnabled()) return handleOwnerGoogleGet(request);
  const url = new URL(request.url);
  const action = url.searchParams.get('action');
  const code = url.searchParams.get('code');
  const oauthError = url.searchParams.get('error');

  const auth = await loadGoogleAuthState();
  const redirectUri = getRedirectUri(request);

  if (oauthError) {
    return Response.redirect(
      `${url.origin}/?sheetsError=${encodeURIComponent(oauthError)}`,
      302
    );
  }

  if (action === 'start') {
    if (!auth.clientId || !auth.clientSecret) {
      return Response.json(
        {
          ok: false,
          error: 'Google OAuth client credentials are missing on Vercel.',
        },
        { status: 400 }
      );
    }

    const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authUrl.searchParams.set('client_id', auth.clientId);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('access_type', 'offline');
    authUrl.searchParams.set('prompt', 'consent');
    authUrl.searchParams.set(
      'scope',
      [
        'https://www.googleapis.com/auth/spreadsheets',
        'https://www.googleapis.com/auth/documents',
        'https://www.googleapis.com/auth/userinfo.email',
      ].join(' ')
    );

    return Response.redirect(authUrl.toString(), 302);
  }

  if (code) {
    if (!auth.clientId || !auth.clientSecret) {
      return Response.json(
        { ok: false, error: 'Missing Google Client ID/Secret during OAuth callback.' },
        { status: 400 }
      );
    }

    const tokenResp = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: auth.clientId,
        client_secret: auth.clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }).toString(),
    });

    const tokenData = (await tokenResp.json()) as {
      access_token?: string;
      refresh_token?: string;
      error_description?: string;
    };

    if (!tokenResp.ok || !tokenData.access_token) {
      return Response.redirect(
        `${url.origin}/?sheetsError=${encodeURIComponent(
          tokenData.error_description || 'OAuth code exchange failed'
        )}`,
        302
      );
    }

    let email: string | null = null;
    try {
      const userResp = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      });
      if (userResp.ok) {
        const userJson = (await userResp.json()) as { email?: string };
        if (userJson.email) email = userJson.email;
      }
    } catch {
      /* ignore */
    }

    await saveGoogleAuthState({
      refreshToken: tokenData.refresh_token,
      connectedEmail: email,
    });

    return Response.redirect(`${url.origin}/?sheetsConnected=1`, 302);
  }

  return Response.json(
    {
      ok: true,
      connected: Boolean(auth.refreshToken),
      email: auth.connectedEmail,
      hasClientCreds: Boolean(auth.clientId && auth.clientSecret),
      redirectUri,
    },
    { status: 200, headers: { 'Cache-Control': 'no-store' } }
  );
}
