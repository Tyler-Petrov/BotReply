import { loginConfig, multi } from './auth';
import { env } from '$env/dynamic/private';
import { createCipheriv, createDecipheriv, randomBytes, createHash } from 'node:crypto';
import { day, hosted, origin } from './config';
import { get, database, facebook, viewer } from './store';
import { error } from '@sveltejs/kit';

export type Connection = {
  tenant: string;
  snapshot?: string;
  businessId?: string;
  configId?: string;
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
    // Keep the original key derivation label for existing single-owner installations.
    .update((multi ? 'botreply:instagram:v1:' : 'replylane:instagram:v1:') + env.OWNER_PASSWORD)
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
export function accountKey(id: string, page: boolean) {
  return page ? 'fb:' + id : id;
}
export function current(c: Connection) {
  return c.tenant === 'owner'
    ? {
        sql: "EXISTS (SELECT 1 FROM settings WHERE key='instagram' AND value=?)",
        args: [c.snapshot ?? '']
      }
    : {
        sql: 'EXISTS (SELECT 1 FROM members WHERE id=? AND config=?)',
        args: [c.tenant, c.snapshot ?? '']
      };
}
export async function save(c: Connection, requireChange = false) {
  const { snapshot, ...config } = c;
  const owner = c.tenant === 'owner';
  const encrypted = encrypt(JSON.stringify(config), owner ? '' : c.tenant);
  const account = accountKey(c.id, facebook(c.tenant));
  const db = await database();
  const result = await db.execute(
    owner
      ? snapshot
        ? {
            sql: "UPDATE settings SET value=? WHERE key='instagram' AND value=?",
            args: [encrypted, snapshot]
          }
        : { sql: "INSERT OR IGNORE INTO settings VALUES ('instagram',?)", args: [encrypted] }
      : {
          sql: "UPDATE OR IGNORE members SET account=?,config=?,due=? WHERE id=? AND (account IS NULL OR account=?) AND COALESCE(config,'')=?",
          args: [account, encrypted, c.nextRefresh, c.tenant, account, snapshot ?? '']
        }
  );
  if (result.rowsAffected) return { ...c, snapshot: encrypted };
  if (requireChange) error(409, 'This account changed or is already connected.');
}
export async function connection(tenant = viewer()): Promise<Connection | undefined> {
  const c = await storedConnection(tenant);
  return c?.host === origin ? c : undefined;
}
// Reconnection must compare the previous account and ciphertext even after a hostname change.
async function storedConnection(tenant: string): Promise<Connection | undefined> {
  if (!hosted) return;
  const value =
    tenant === 'owner'
      ? await get('instagram')
      : (
          await (
            await database()
          ).execute({ sql: 'SELECT config FROM members WHERE id=?', args: [tenant] })
        ).rows[0]?.config;
  if (!value) return;
  try {
    const c = JSON.parse(decrypt(String(value), tenant === 'owner' ? '' : tenant)) as Connection;
    return { ...c, tenant, snapshot: String(value) };
  } catch {
    error(503, 'Could not unlock this account. Contact the BotReply administrator.');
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
async function graph(token: string, path: string, body?: object, page = false) {
  const refresh = path === 'refresh_access_token';
  const host = multi || page ? 'https://graph.facebook.com/' : 'https://graph.instagram.com/';
  const url = new URL(host + (refresh ? path : 'v27.0/' + path));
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
    throw new MetaError('Could not reach Meta. Check your connection.');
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
    throw new MetaError((page ? 'Messenger' : 'Instagram') + ' error ' + code + '. ' + reason, code);
  }
  return data;
}
export async function connect(token: string, secret: string) {
  if (!hosted) error(400, 'Host BotReply over HTTPS first.');
  const page = facebook();
  const data = await graph(
    token,
    page ? 'me?fields=id,name,category' : 'me?fields=user_id,username',
    undefined,
    page
  );
  if (page && (!data.category || !data.name)) throw new MetaError('Use a Facebook Page token.');
  const { user_id, username } = page
    ? { user_id: data.id, username: data.name }
    : (data.data?.[0] ?? data);
  if (!/^\d+$/.test(user_id) || !username)
    throw new MetaError('Use a long-lived token from Instagram API setup.');
  const old = await storedConnection(viewer());
  if (old && old.id !== String(user_id)) error(409, 'Use the same account for this workspace.');
  await save(
    {
      tenant: viewer(),
      snapshot: old?.snapshot,
      id: String(user_id),
      username,
      token,
      secret,
      host: origin,
      checked: false,
      subscribed: false,
      verify: randomBytes(24).toString('hex'),
      expires: page ? Number.MAX_SAFE_INTEGER : Date.now() + 60 * day,
      nextRefresh: page ? Number.MAX_SAFE_INTEGER : Date.now() + 2 * day
    },
    true
  );
}
export async function subscribe(c: Connection) {
  if (!c.checked) error(400, 'Verify the callback in Meta first.');
  const data = await graph(
    c.token,
    c.id + '/subscribed_apps?subscribed_fields=messages,messaging_postbacks',
    {},
    facebook(c.tenant)
  );
  if (data.success !== true) throw new MetaError('Meta did not confirm the subscription.');
  await save({ ...c, subscribed: true, subscribedAt: Date.now(), signed: false }, true);
}
export async function refresh(c: Connection) {
  // Unified Login system-user tokens follow the selected configuration's lifetime.
  // They cannot be renewed with the Instagram user-token refresh endpoint.
  if (multi || c.nextRefresh > Date.now()) return c;
  try {
    const data = await graph(c.token, 'refresh_access_token');
    if (!data.access_token || !(Number(data.expires_in) > 0))
      throw new MetaError('Reconnect with a new token.');
    const expires = Date.now() + Number(data.expires_in) * 1000;
    c = { ...c, token: data.access_token, expires, nextRefresh: expires - 15 * day, problem: undefined };
  } catch (e) {
    if (!(e instanceof MetaError)) throw e;
    c = { ...c, problem: e.message, nextRefresh: Date.now() + day };
  }
  return (await save(c)) ?? (await connection(c.tenant)) ?? c;
}
export async function send(c: Connection, payload: object) {
  const page = facebook(c.tenant);
  const data = await graph(
    c.token,
    c.id + '/messages',
    page ? { ...payload, messaging_type: 'RESPONSE' } : payload,
    page
  );
  if (typeof data.message_id !== 'string' || !data.message_id)
    throw new MetaError('No message ID returned. Delivery is unconfirmed.');
}

export const callback = () => origin + (facebook() ? '/facebook/callback' : '/instagram/callback');

async function exchange(url: URL) {
  try {
    const response = await fetch(url, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(10000)
    });
    if (response.ok) {
      const result = await response.json();
      const token = result.data?.[0] ?? result;
      if (typeof token.access_token === 'string' && token.access_token) return token;
    }
  } catch {
    /* Never log a credential-bearing URL or error. */
  }
  throw new MetaError('Meta authorization failed.');
}

async function instagramAccount(token: string, expires: number) {
  const [business, shared] = await Promise.all([
    graph(token, 'me?fields=client_business_id'),
    graph(token, 'me/assigned_instagram_accounts?fields=id,username')
  ]);
  if (!/^\d+$/.test(business.client_business_id)) throw new MetaError('Select a business portfolio.');
  const { id, username } = single(shared);
  return { id, username, token, businessId: String(business.client_business_id), expires };
}
function single(shared: { data?: Record<string, string>[]; paging?: { next?: string } }) {
  if (!Array.isArray(shared.data) || shared.data.length !== 1 || shared.paging?.next)
    error(422, 'Choose one account.');
  return shared.data[0];
}
async function pageAccount(token: string) {
  // A Page token obtained with a long-lived user token has no scheduled expiry.
  // Discard both user tokens as soon as the selected Page has been resolved.
  const permanent = await exchange(
    tokenURL({ grant_type: 'fb_exchange_token', fb_exchange_token: token })
  );
  const pages = await graph(permanent.access_token, 'me/accounts?fields=id,name,access_token');
  const { id, name, access_token } = single(pages);
  return { id, username: name, token: access_token, expires: Number.MAX_SAFE_INTEGER };
}
function tokenURL(fields: Record<string, string>) {
  const url = new URL('https://graph.facebook.com/v27.0/oauth/access_token');
  url.search = new URLSearchParams({
    client_id: env.META_APP_ID!,
    client_secret: env.META_APP_SECRET!,
    ...fields
  }).toString();
  return url;
}
export async function authorize(code: string) {
  const tenant = viewer();
  const page = facebook();
  const old = await storedConnection(viewer());
  const { access_token, expires_in } = await exchange(
    tokenURL(page ? { code, redirect_uri: callback() } : { code })
  );
  const account = page
    ? await pageAccount(access_token)
    : await instagramAccount(
        access_token,
        Number(expires_in) > 0 ? Date.now() + Number(expires_in) * 1000 : Number.MAX_SAFE_INTEGER
      );
  if (!/^\d+$/.test(account.id) || !account.username || !account.token)
    throw new MetaError('Invalid account.');
  const key = accountKey(account.id, page);
  const allowed = await (
    await database()
  ).execute({
    sql: 'SELECT id FROM members WHERE id=? AND (account IS NULL OR account=?) AND NOT EXISTS (SELECT 1 FROM members WHERE account=? AND id<>?)',
    args: [tenant, key, key, tenant]
  });
  if (!allowed.rows.length) error(409, 'Account already connected or different from the original.');
  // Commit only after Meta confirms the subscription. The unique key and snapshot
  // check on save protect against concurrent callbacks and reconnects.
  await subscribe({
    tenant,
    ...account,
    id: String(account.id),
    snapshot: old?.snapshot,
    configId: loginConfig(page),
    secret: env.META_APP_SECRET!,
    host: origin,
    checked: true,
    subscribed: false,
    verify: '',
    nextRefresh: Number.MAX_SAFE_INTEGER
  });
}
