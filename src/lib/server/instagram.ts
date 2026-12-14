import { env } from '$env/dynamic/private';
import { createCipheriv, createDecipheriv, randomBytes, createHash } from 'node:crypto';
import { day, hosted, origin } from './config';
import { get, set } from './store';
import { error } from '@sveltejs/kit';

export type Connection = {
  id: string;
  username: string;
  token: string;
  secret: string;
  verify: string;
  checked: boolean;
  subscribed: boolean;
  signed?: boolean;
  subscribedAt?: number;
  expires: number;
  nextRefresh: number;
  host: string;
  problem?: string;
};
let key: Buffer;
function secretKey() {
  return (key ??= createHash('sha256')
    .update('replylane:instagram:v1:' + env.OWNER_PASSWORD)
    .digest());
}
export function encrypt(value: string, context = '') {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', secretKey(), iv);
  if (context) cipher.setAAD(Buffer.from(context));
  const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}
export function decrypt(value: string, context = '') {
  const bytes = Buffer.from(value, 'base64');
  const cipher = createDecipheriv('aes-256-gcm', secretKey(), bytes.subarray(0, 12));
  if (context) cipher.setAAD(Buffer.from(context));
  cipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString();
}
export async function save(c: Connection) {
  await set('instagram', encrypt(JSON.stringify(c)));
}
export async function connection(): Promise<Connection | undefined> {
  if (!hosted) return;
  const value = await get('instagram');
  if (!value) return;
  try {
    const c = JSON.parse(decrypt(value)) as Connection;
    if (c.host === origin) return c;
  } catch {
    error(503, 'Could not unlock Instagram. Restore your original owner password.');
  }
}
export function online(c?: Connection) {
  return !!c?.signed && c.subscribed && c.checked && c.expires > Date.now() && !c.problem;
}

// Never expose the response body, request URL or a token-bearing error to logs or clients.
export class MetaError extends Error {
  code?: number;
  constructor(message: string, code?: number) {
    super(message);
    this.code = code;
  }
}
async function graph(token: string, path: string, body?: object) {
  const refresh = path === 'refresh_access_token';
  const url = new URL('https://graph.instagram.com/' + (refresh ? path : 'v27.0/' + path));
  if (refresh)
    url.search = new URLSearchParams({ grant_type: 'ig_refresh_token', access_token: token }).toString();
  let res: Response;
  try {
    res = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(8000),
      redirect: 'manual'
    });
  } catch {
    throw new MetaError('Could not reach Instagram. Check your connection.');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || data.error) {
    const code = Number(data?.error?.code) || res.status;
    const reason =
      code === 190
        ? 'Reconnect with a fresh token.'
        : code === 10 || code === 200
          ? 'Check messaging permission.'
          : code === 100
            ? 'Check your account, images and links.'
            : code === 429 || code === 4
              ? 'Rate limit reached. Try again later.'
              : 'Check your Meta app and permissions.';
    throw new MetaError('Instagram error ' + code + '. ' + reason, code);
  }
  return data;
}
export async function connect(token: string, secret: string) {
  if (!hosted) error(400, 'Host Replylane over HTTPS first.');
  const data = await graph(token, 'me?fields=user_id,username');
  const { user_id, username } = data.data?.[0] ?? data;
  if (!/^\d+$/.test(user_id) || !username)
    throw new MetaError('Use a long-lived token from Instagram API setup.');
  const old = await connection();
  if (old && old.id !== String(user_id))
    error(409, 'Use the same Instagram account for this workspace.');
  await save({
    id: String(user_id),
    username,
    token,
    secret,
    host: origin,
    checked: false,
    subscribed: false,
    verify: randomBytes(24).toString('hex'),
    expires: Date.now() + 60 * day,
    nextRefresh: Date.now() + 2 * day
  });
}
export async function subscribe(c: Connection) {
  if (!c.checked) error(400, 'Verify the callback in Meta first.');
  const data = await graph(
    c.token,
    c.id + '/subscribed_apps?subscribed_fields=messages,messaging_postbacks',
    {}
  );
  if (data.success !== true) throw new MetaError('Instagram did not confirm the subscription.');
  await save({ ...c, subscribed: true, subscribedAt: Date.now(), signed: false });
}
export async function refresh(c: Connection) {
  if (c.nextRefresh > Date.now()) return c;
  try {
    const data = await graph(c.token, 'refresh_access_token');
    if (!data.access_token || !(Number(data.expires_in) > 0))
      throw new MetaError('Reconnect with a new token.');
    const expires = Date.now() + Number(data.expires_in) * 1000;
    c = { ...c, token: data.access_token, expires, nextRefresh: expires - 15 * day, problem: undefined };
    await save(c);
  } catch (e) {
    if (!(e instanceof MetaError)) throw e;
    c = { ...c, problem: e.message, nextRefresh: Date.now() + day };
    await save(c);
  }
  return c;
}
export async function send(c: Connection, payload: object) {
  const data = await graph(c.token, c.id + '/messages', payload);
  if (typeof data.message_id !== 'string' || !data.message_id)
    throw new MetaError('No message ID returned. Delivery is unconfirmed.');
}
