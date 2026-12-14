import { env } from '$env/dynamic/private';
import { dev } from '$app/environment';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export function equal(a: string, b: string) {
  const hash = (s: string) => createHash('sha256').update(s).digest();
  return !!a && !!b && timingSafeEqual(hash(a), hash(b));
}
export const origin = env.APP_ORIGIN?.replace(/\/$/, '') || '';
export const hosted =
  !dev &&
  /^https:\/\/[^/]+$/.test(origin) &&
  new URL(origin).origin === origin &&
  (env.OWNER_PASSWORD?.length ?? 0) >= 24;
export const day = 86400000;

export function session(expires: string) {
  return (
    expires +
    '.' +
    createHmac('sha256', env.OWNER_PASSWORD!)
      .update('session:' + expires)
      .digest('hex')
  );
}
