import { createHmac } from 'node:crypto';
import { json, error, type RequestHandler } from '@sveltejs/kit';
import { connection, online, refresh, save } from '$lib/server/instagram';
import { equal } from '$lib/server/config';
import { enqueue, drain, parseInbound } from '$lib/server/routing';
import { set } from '$lib/server/store';

export const GET: RequestHandler = async ({ url }) => {
  const c = await connection(),
    p = url.searchParams;
  const challenge = p.get('hub.challenge');
  if (
    !c ||
    !challenge ||
    p.get('hub.mode') !== 'subscribe' ||
    !equal(c.verify, p.get('hub.verify_token') ?? '')
  )
    error(403);
  if (!c.checked) await save({ ...c, checked: true });
  return new Response(challenge, { headers: { 'Content-Type': 'text/plain' } });
};
export const POST: RequestHandler = async ({ request, platform }) => {
  const c = await connection();
  if (!c) error(403);
  const bytes = Buffer.from(await request.arrayBuffer());
  const signature = 'sha256=' + createHmac('sha256', c.secret).update(bytes).digest('hex');
  if (!equal(signature, request.headers.get('x-hub-signature-256') ?? '')) error(403);
  let body;
  try {
    body = JSON.parse(bytes.toString());
  } catch {
    error(400);
  }
  if (body?.object !== 'instagram' || !Array.isArray(body.entry)) error(400);
  const messages = body.entry
    .flatMap((entry: { id?: string; messaging?: unknown[] }) =>
      entry?.id === c.id && Array.isArray(entry.messaging) ? entry.messaging : []
    )
    .map((event: unknown) => parseInbound(c, event))
    .filter(Boolean);
  if (c.checked && c.subscribed && messages.length) {
    await set('lastWebhook', String(Date.now()));
    await enqueue(c, messages);
    if (c.signed) {
      platform!.ctx.waitUntil(
        refresh(c).then((current) => (online(current) ? drain(current) : undefined))
      );
    }
  }
  return json({ received: true });
};
