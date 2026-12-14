import { dev } from '$app/environment';
import { env } from '$env/dynamic/private';
import { equal, session } from '$lib/server/config';
import { redirect, type Handle } from '@sveltejs/kit';
import { authenticate, multi } from '$lib/server/auth';

export const handle: Handle = async ({ event, resolve }) => {
  const { url, request, route } = event;
  let clerkHeaders: Headers | undefined;
  const auth = request.headers.get('authorization') || '';
  const external = ['/webhook', '/go/[key]', '/media/[key]', '/privacy'].includes(route.id ?? '');
  if (route.id === '/refresh') {
    if (!env.CRON_SECRET || !equal(auth, 'Bearer ' + env.CRON_SECRET))
      return new Response(null, { status: 401 });
  } else if (!external) {
    const local =
      dev &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
      ['::1', '127.0.0.1', '::ffff:127.0.0.1'].includes(event.getClientAddress());
    if (multi) {
      const entry = route.id === '/signin' || route.id === '/signup';
      if (entry && request.method !== 'GET' && request.method !== 'HEAD')
        return new Response(null, { status: 405 });
      if (!entry) {
        const result = await authenticate(request);
        clerkHeaders = result.headers;
        if (result.handshake && clerkHeaders.has('location')) {
          clerkHeaders.set('Cache-Control', 'private, no-store');
          return new Response(null, { status: 307, headers: clerkHeaders });
        }
        if (!result.tenant) {
          if (route.id === '/' || route.id?.endsWith('/callback')) redirect(303, '/signin');
          return new Response(null, { status: 401 });
        }
        event.locals.tenant = result.tenant;
      }
    } else if (!local && route.id !== '/signin') {
      if (!env.OWNER_PASSWORD || env.OWNER_PASSWORD.length < 24)
        return new Response('Configure OWNER_PASSWORD with at least 24 characters.', { status: 503 });
      const cookie = event.cookies.get('__Host-owner') ?? '';
      const expires = cookie.split('.')[0];
      if (!(Number(expires) > Date.now() && equal(cookie, session(expires)))) {
        if (route.id === '/') redirect(303, '/signin');
        return new Response(null, { status: 401 });
      }
    }
    if (!multi) event.locals.tenant = 'owner';
    // OAuth paths select their own channel, never one supplied in the query.
    if (
      event.locals.tenant &&
      (route.id?.startsWith('/facebook/') ||
        (['/', '/manage'].includes(route.id ?? '') && url.searchParams.get('channel') === 'facebook'))
    )
      event.locals.tenant = 'fb-' + event.locals.tenant;
    if (
      request.method !== 'GET' &&
      request.method !== 'HEAD' &&
      request.headers.get('origin') !== url.origin
    )
      return new Response(null, { status: 403 });
  }
  const response = await resolve(event);
  for (const value of clerkHeaders?.getSetCookie() ?? []) response.headers.append('Set-Cookie', value);
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'same-origin');
  response.headers.set('X-Frame-Options', 'DENY');
  if (route.id !== '/media/[key]') response.headers.set('Cache-Control', 'private, no-store');
  return response;
};
