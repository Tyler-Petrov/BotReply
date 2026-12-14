import { clerkKey } from '$lib/server/auth';
import { env } from '$env/dynamic/private';
import { fail, redirect } from '@sveltejs/kit';
import { day, equal, session } from '$lib/server/config';
import type { Actions } from './$types';
export const actions: Actions = {
  default: async ({ request, cookies }) => {
    const password = String((await request.formData()).get('password') ?? '');
    if (!env.OWNER_PASSWORD || env.OWNER_PASSWORD.length < 24 || !equal(password, env.OWNER_PASSWORD))
      return fail(401, { invalid: true });
    cookies.set('__Host-owner', session(String(Date.now() + 7 * day)), {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: true,
      maxAge: 7 * 86400
    });
    redirect(303, '/');
  }
};

export const load = () => ({ clerkKey });
