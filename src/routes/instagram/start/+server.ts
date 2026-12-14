import { env } from '$env/dynamic/private';
import { error, redirect, type RequestHandler } from '@sveltejs/kit';
import { randomBytes } from 'node:crypto';
import { canConnect, loginConfig } from '$lib/server/auth';
import { hosted } from '$lib/server/config';
import { callback } from '$lib/server/instagram';
import { database, facebook, viewer, workspace } from '$lib/server/store';

export const POST: RequestHandler = async ({ cookies }) => {
  if (!hosted || !canConnect(facebook())) error(503, 'Account connection is not available yet.');
  await workspace();
  const state = randomBytes(32).toString('hex');
  await (
    await database()
  ).execute({
    sql: 'INSERT OR REPLACE INTO oauth VALUES (?,?,?)',
    args: [state, viewer(), Date.now() + 600000]
  });
  cookies.set(facebook() ? '__Host-facebook' : '__Host-instagram', state, {
    path: '/',
    sameSite: 'lax',
    secure: true,
    httpOnly: true,
    maxAge: 600
  });
  const url = new URL('https://www.facebook.com/dialog/oauth');
  url.search = new URLSearchParams({
    client_id: env.META_APP_ID!,
    redirect_uri: callback(),
    override_default_response_type: 'true',
    response_type: 'code',
    config_id: loginConfig(facebook())!,
    state,
    prompt: 'login'
  }).toString();
  redirect(303, url.href);
};
