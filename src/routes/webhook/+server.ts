import { createHmac } from 'node:crypto';
import { env } from '$env/dynamic/private';
import { json, error, type RequestHandler } from '@sveltejs/kit';
import { accountKey, connection, online, refresh, save } from '$lib/server/instagram';
import { equal } from '$lib/server/config';
import { multi } from '$lib/server/auth';
import { enqueue, drain, parseInbound } from '$lib/server/routing';
import { database } from '$lib/server/store';

export const GET: RequestHandler = async ({ url }) => {
  const c = multi
    ? undefined
    : await connection(url.searchParams.get('channel') === 'facebook' ? 'fb-owner' : 'owner');
  const p = url.searchParams;
  const challenge = p.get('hub.challenge');
  const verify = multi ? env.META_VERIFY_TOKEN : c?.verify;
  if (
    !verify ||
    !challenge ||
    p.get('hub.mode') !== 'subscribe' ||
    !equal(verify, p.get('hub.verify_token') ?? '')
  )
    error(403);
  if (c && !c.checked) await save({ ...c, checked: true });
  return new Response(challenge, { headers: { 'Content-Type': 'text/plain' } });
};
export const POST: RequestHandler = async ({ request, platform, url }) => {
  const page = url.searchParams.get('channel') === 'facebook';
  const owner = multi ? undefined : await connection(page ? 'fb-owner' : 'owner');
  const secret = multi ? env.META_APP_SECRET : owner?.secret;
  if (!secret) error(403);
  const bytes = Buffer.from(await request.arrayBuffer());
  const signature = 'sha256=' + createHmac('sha256', secret).update(bytes).digest('hex');
  if (!equal(signature, request.headers.get('x-hub-signature-256') ?? '')) error(403);
  let body;
  try {
    body = JSON.parse(bytes.toString());
  } catch {
    error(400);
  }
  const isPage = body?.object === 'page';
  if (
    (!isPage && body?.object !== 'instagram') ||
    (!multi && page !== isPage) ||
    !Array.isArray(body.entry)
  )
    error(400);

  const batches = new Map<string, unknown[]>();
  for (const entry of body.entry) {
    if (typeof entry?.id !== 'string' || !Array.isArray(entry.messaging)) continue;
    batches.set(entry.id, (batches.get(entry.id) ?? []).concat(entry.messaging));
  }
  for (const [id, events] of batches) {
    let c = owner;
    if (multi) {
      const member = (
        await (
          await database()
        ).execute({ sql: 'SELECT id FROM members WHERE account=?', args: [accountKey(id, isPage)] })
      ).rows[0];
      if (!member) continue;
      c = await connection(String(member.id));
    }
    if (!c || c.id !== id || !c.checked || !c.subscribed) continue;
    const account = c;
    const messages = events
      .map((event) => parseInbound(account, event))
      .filter((event) => event !== undefined);
    if (!messages.length) continue;
    await enqueue(c, messages);
    if (c.signed)
      platform!.ctx.waitUntil(
        refresh(c).then((current) => (online(current) ? drain(current) : undefined))
      );
  }
  return json({ received: true });
};
