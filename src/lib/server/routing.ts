import { z } from 'zod';
import { createHash, createHmac } from 'node:crypto';
import { error } from '@sveltejs/kit';
import { carousel } from './carousel';
import { day, origin } from './config';
import { type Connection, MetaError, current, send, save, encrypt, decrypt } from './instagram';
import { database, facebook, workspace, viewer } from './store';
import { greetingTooLong, keywords, modes, selectFlow, type Flow } from '../model';

const https = z
  .string()
  .max(2048)
  .trim()
  .refine((value) => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  });
export const schema = z.object({
  name: z.string().trim().min(1).max(80),
  trigger: z.enum(['default', 'keyword']),
  keywords: z.string().max(1000),
  match: z.enum(Object.keys(modes) as (keyof typeof modes)[]),
  daily: z.boolean(),
  skipStory: z.boolean(),
  greeting: z.string().max(1000),
  cards: z
    .array(
      z.object({
        title: z.string().max(160),
        subtitle: z.string().max(160).optional(),
        imageUrl: z.union([https, z.string().regex(/^\/(?:media\/[a-f0-9]{48}|florist\/[012]\.jpg)$/)]),
        buttons: z.array(z.object({ title: z.string().max(40), url: https })).max(3)
      })
    )
    .max(10)
});
export function valid(flow: Flow, live = false) {
  if (greetingTooLong(flow.greeting)) error(400, 'Shorten the greeting to fit the 1,000-byte limit.');
  if (flow.trigger === 'keyword' && !keywords(flow).length) error(400, 'Add a keyword to your trigger.');
  if (!flow.cards.length && !flow.greeting.trim()) error(400, 'Write a greeting or add a gallery card.');
  if (!flow.cards.length) return;
  for (const card of flow.cards) {
    if (!card.imageUrl || !card.title.trim()) error(400, 'Give each card an image and a title.');
    if (
      live &&
      card.buttons.some((b) => /^https:\/\/(?:www\.)?example\.com(?:[/:?#]|$)/i.test(b.url.trim()))
    )
      error(400, 'Replace the sample bouquet links with your own websites before going live.');
  }
  try {
    template('preview', flow, 'https://preview.invalid');
  } catch {
    error(
      400,
      'Check your cards. Use HTTPS links, titles and subtitles up to 80 characters and button names up to 20.'
    );
  }
}
function template(person: string, flow: Flow, host: string) {
  return carousel(
    person,
    flow.cards.map((card) => ({
      ...card,
      imageUrl: /^\/(?:media\/[a-f0-9]{48}|florist\/[012]\.jpg)$/.test(card.imageUrl)
        ? host + card.imageUrl
        : card.imageUrl
    }))
  );
}
export async function simulate(
  text: string,
  story: boolean,
  person: string,
  drafts: boolean,
  live = false
) {
  const { items } = await workspace();
  const hit = selectFlow(
    drafts ? items : items.filter((a) => !!a.account === live),
    text,
    story && !facebook(),
    drafts
  );
  if (!hit) return { reason: 'No matching reply. Check the trigger and the selected versions.' };
  valid(hit.flow);
  const db = await database();
  const key = ['test', viewer(), drafts ? 'draft' : live ? 'live' : 'test', person, hit.id].join('/');
  const now = Date.now();
  const result = await db.execute({
    sql: `INSERT INTO settings VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value
    WHERE CAST(value AS INTEGER)<=?`,
    args: [key, String(now), hit.flow.daily ? now - day : now]
  });
  if (!result.rowsAffected)
    return { reason: hit.flow.name + ' already replied to this person in the past 24 hours.' };
  return { flow: hit.flow };
}
const incoming = z.object({
  sender: z.object({ id: z.string().regex(/^\d+$/) }),
  recipient: z.object({ id: z.string() }),
  timestamp: z.number().int(),
  message: z.object({
    mid: z.string().min(1),
    text: z.string().optional(),
    attachments: z.array(z.unknown()).optional(),
    is_echo: z.boolean().optional(),
    is_self: z.boolean().optional(),
    is_deleted: z.boolean().optional(),
    is_unsupported: z.boolean().optional(),
    admin_text: z.unknown().optional(),
    reply_to: z.object({ story: z.unknown().optional() }).optional()
  })
});
export function parseInbound(c: Connection, event: unknown) {
  const result = incoming.safeParse(event);
  if (!result.success) return;
  const { message: m, sender, recipient, timestamp } = result.data;
  if (
    recipient.id !== c.id ||
    sender.id === c.id ||
    m.is_echo ||
    m.is_self ||
    m.is_deleted ||
    m.is_unsupported ||
    m.admin_text ||
    (!m.text && !m.attachments?.length)
  )
    return;
  const now = Date.now();
  if (timestamp < (c.subscribedAt ?? 0) || timestamp <= now - day || timestamp > now + 60000) return;
  return result.data;
}
type Incoming = NonNullable<ReturnType<typeof parseInbound>>;
function version(flow: Flow) {
  return createHash('sha256').update(JSON.stringify(flow)).digest('hex');
}

// Persist the matching decision before acknowledging Meta. Never retain the incoming text.
export async function enqueue(c: Connection, messages: Incoming[]) {
  const db = await database();
  const guard = current(c);
  const proof = c.tenant === 'owner' ? 'proof/' : 'proof/' + c.tenant + '/';
  const hash = (value: string) =>
    createHmac('sha256', c.secret)
      .update(c.tenant === 'owner' ? value : c.tenant + '/' + value)
      .digest('hex');
  const now = Date.now();
  await db.execute({
    sql: `INSERT OR REPLACE INTO settings SELECT ?,? WHERE ${guard.sql}`,
    args: ['lastWebhook/' + c.tenant, String(now), ...guard.args]
  });
  async function commit(queries: Parameters<typeof db.batch>[0]) {
    // Test the snapshot in the same D1 transaction as the guarded inserts.
    // A concurrent refresh must cause redelivery, not a successful empty acknowledgment.
    const [check] = await db.batch([
      { sql: `SELECT 1 WHERE ${guard.sql}`, args: guard.args },
      ...queries
    ]);
    if (!check.rows.length) error(503, 'Connection changed. Retry the webhook.');
  }
  if (!c.signed) {
    await commit(
      messages.map(({ message }) => ({
        sql: `INSERT OR IGNORE INTO settings SELECT ?,? WHERE ${guard.sql}`,
        args: [proof + hash(message.mid), String(now), ...guard.args]
      }))
    );
    await save({ ...c, signed: true });
    return;
  }
  const { items } = await workspace(c.tenant);
  const active = items.filter((a) => a.account === c.id);
  const queries = [];
  for (const { message: m, sender, timestamp } of messages) {
    const hit = selectFlow(active, m.text ?? '', !facebook(c.tenant) && !!m.reply_to?.story);
    if (!hit) continue;
    const { id, flow } = hit;
    const mid = hash(m.mid),
      person = hash(sender.id);
    queries.push(
      {
        sql: `INSERT OR IGNORE INTO events
        SELECT ?,?,?,?,'pending','Waiting for delivery',?
        WHERE ${guard.sql} AND NOT EXISTS (SELECT 1 FROM settings WHERE key=?)
        AND NOT EXISTS (SELECT 1 FROM events WHERE tenant=? AND flow=? AND person=? AND at>? AND state IN ('pending','greeted','sent','partial','unconfirmed'))`,
        args: [
          mid,
          id,
          person,
          now,
          c.tenant,
          ...guard.args,
          proof + mid,
          c.tenant,
          id,
          person,
          flow.daily ? now - day : now
        ]
      },
      {
        sql: `INSERT OR IGNORE INTO jobs SELECT mid,?,?,?,0,tenant FROM events
        WHERE tenant=? AND mid=? AND flow=? AND state IN ('pending','greeted') AND ${guard.sql}`,
        args: [encrypt(sender.id, mid), timestamp, version(flow), c.tenant, mid, id, ...guard.args]
      }
    );
  }
  if (queries.length) await commit(queries);
}

// A lease protects concurrent deliveries. If a Worker stops, cron can reclaim the job.
export async function drain(c: Connection) {
  const db = await database();
  const jobs = await db.execute({
    sql: 'SELECT mid FROM jobs WHERE tenant=? AND available<=? ORDER BY received LIMIT 4',
    args: [c.tenant, Date.now()]
  });
  for (const job of jobs.rows) {
    if ((await deliver(c, String(job.mid))) === 'token-rejected') break;
  }
}
async function deliver(c: Connection, mid: string) {
  const db = await database();
  const now = Date.now();
  const guard = current(c);
  const job = (
    await db.execute({
      sql: `UPDATE jobs SET available=? WHERE tenant=? AND mid=? AND available<=? AND ${guard.sql} RETURNING *`,
      args: [now + 60000, c.tenant, mid, now, ...guard.args]
    })
  ).rows[0];
  if (!job) return;
  const event = (await db.execute({ sql: 'SELECT flow,state FROM events WHERE mid=?', args: [mid] }))
    .rows[0];
  if (!event) return;
  const claimArgs = [mid, c.tenant, Number(job.available)];
  const claim = 'EXISTS (SELECT 1 FROM jobs WHERE mid=? AND tenant=? AND available=?)';
  const cleanup = { sql: 'DELETE FROM jobs WHERE mid=? AND tenant=? AND available=?', args: claimArgs };
  // A prior attempt crossed the API boundary but did not record its outcome.
  // Instagram has no idempotency key for this send. Leave the result for the owner.
  if (event.state !== 'pending' && event.state !== 'greeted') {
    await db.execute(cleanup);
    return;
  }
  const id = String(event.flow);
  const timestamp = Number(job.received);
  const recipient = decrypt(String(job.recipient), mid);
  let greeted = event.state === 'greeted';
  const { items } = await workspace(c.tenant);
  const flow = items.find((a) => a.id === id && a.active && a.account === c.id)?.published;
  let tokenRejected = false;
  const channel = facebook(c.tenant) ? 'Messenger' : 'Instagram';
  const lease = `${claim} AND ${guard.sql}`;
  const leaseArgs = [...claimArgs, ...guard.args];
  let state = 'sent',
    detail = channel + ' confirmed the reply';
  try {
    if (!flow || version(flow) !== job.version)
      throw new MetaError('Reply paused or changed before delivery.');
    const gallery = flow.cards.length ? template(recipient, flow, origin) : null;
    if (gallery) {
      const inserts = [];
      for (const [index, card] of gallery.message.attachment.payload.elements.entries()) {
        for (const b of card.buttons ?? []) {
          const label = card.title + ' · ' + b.title;
          const key = createHash('sha256')
            .update(JSON.stringify([c.tenant, id, index, label, b.url]))
            .digest('hex')
            .slice(0, 32);
          inserts.push({
            sql: `INSERT OR IGNORE INTO links(key,flow,label,url,tenant) SELECT ?,?,?,?,? WHERE ${lease}`,
            args: [key, id, label, b.url, c.tenant, ...leaseArgs]
          });
          b.url = origin + '/go/' + key;
        }
      }
      if (inserts.length) await db.batch(inserts);
    }
    const deliverPart = async (part: 'greeting' | 'gallery', payload: object) => {
      // Mark each attempt before sending. Only a confirmed greeting may advance to a gallery.
      const attempt = await db.execute({
        sql: `UPDATE events SET state='unconfirmed',detail=? WHERE mid=? AND state=?
          AND ${lease}`,
        args: [
          `No recorded confirmation for the ${part}. Check ${channel} before replying manually.`,
          mid,
          greeted ? 'greeted' : 'pending',
          ...leaseArgs
        ]
      });
      if (!attempt.rowsAffected) throw new Error('Delivery lease lost');
      if (Date.now() - timestamp >= day) throw new MetaError('The 24-hour messaging window closed.');
      await send(c, payload);
    };
    if (!greeted && flow.greeting.trim()) {
      await deliverPart('greeting', {
        recipient: { id: recipient },
        message: { text: flow.greeting.trim() }
      });
      greeted = true;
      if (gallery)
        await db.execute({
          sql: `UPDATE events SET state='greeted', detail='Greeting confirmed. Waiting for gallery.' WHERE mid=? AND ${claim}`,
          args: [mid, ...claimArgs]
        });
    }
    if (gallery) await deliverPart('gallery', gallery);
  } catch (e) {
    if (!(e instanceof MetaError)) throw e;
    state = greeted ? 'partial' : 'failed';
    detail = (greeted ? 'Only the greeting was confirmed. ' : '') + e.message;
    tokenRejected = e.code === 190;
    if (tokenRejected) await save({ ...c, problem: e.message });
  }
  await db.batch([
    {
      sql: `UPDATE events SET state=?,detail=? WHERE mid=? AND ${claim}`,
      args: [state, detail, mid, ...claimArgs]
    },
    cleanup
  ]);
  if (tokenRejected) return 'token-rejected';
}
