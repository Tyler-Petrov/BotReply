import { redirect, isHttpError, type RequestHandler } from '@sveltejs/kit';
import { canConnect } from '$lib/server/auth';
import { hosted, equal } from '$lib/server/config';
import { authorize } from '$lib/server/instagram';
import { database, facebook, viewer } from '$lib/server/store';

export const GET: RequestHandler = async ({ url, cookies }) => {
  const target = facebook() ? '/?channel=facebook&facebook=' : '/?instagram=';
  const state = url.searchParams.get('state') ?? '';
  if (
    !hosted ||
    !canConnect(facebook()) ||
    !equal(state, cookies.get(facebook() ? '__Host-facebook' : '__Host-instagram') ?? '')
  )
    redirect(303, target + 'expired');
  const claim = await (
    await database()
  ).execute({
    sql: 'DELETE FROM oauth WHERE state=? AND tenant=? AND expires>?',
    args: [state, viewer(), Date.now()]
  });
  if (!claim.rowsAffected) redirect(303, target + 'expired');
  cookies.delete(facebook() ? '__Host-facebook' : '__Host-instagram', { path: '/', secure: true });
  const code = url.searchParams.get('code');
  if (!code || url.searchParams.has('error')) redirect(303, target + 'cancelled');
  try {
    await authorize(code);
  } catch (e) {
    redirect(
      303,
      target + (isHttpError(e, 409) ? 'conflict' : isHttpError(e, 422) ? 'selection' : 'failed')
    );
  }
  redirect(303, target + 'verify');
};
