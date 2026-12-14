import { error, json, type RequestHandler } from '@sveltejs/kit';
import { randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { multi } from '$lib/server/auth';
import { database, persist, workspace, viewer } from '$lib/server/store';
import { dashboard } from '$lib/server/dashboard';
import { schema, simulate, valid } from '$lib/server/routing';
import { connect, connection, MetaError, online, subscribe } from '$lib/server/instagram';
import { newFlow } from '$lib/model';

const command = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('connect'),
    token: z.string().trim().min(10).max(4096),
    secret: z.string().trim().min(10).max(128)
  }),
  z.object({ action: z.literal('subscribe') }),
  z.object({ action: z.literal('read') }),
  z.object({ action: z.literal('reset') }),
  z.object({
    action: z.literal('test'),
    text: z.string().min(1).max(1000),
    story: z.boolean(),
    person: z.enum(['Alex', 'Sam']),
    drafts: z.boolean(),
    live: z.boolean().optional()
  }),
  z.object({
    action: z.enum(['create', 'save', 'publish', 'simulate', 'pause', 'up', 'down', 'remove']),
    id: z.string(),
    revision: z.number().int(),
    draft: schema.optional()
  })
]);
export const POST: RequestHandler = async ({ request }) => {
  const tenant = viewer();
  if (Number(request.headers.get('content-length')) > 500000) error(413);
  if (request.headers.get('content-type') === 'image/jpeg') {
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (
      bytes.length > 450000 ||
      bytes[0] !== 255 ||
      bytes[1] !== 216 ||
      bytes[2] !== 255 ||
      bytes.at(-2) !== 255 ||
      bytes.at(-1) !== 217
    )
      error(400, 'Choose a smaller JPEG photo.');
    const key = randomBytes(24).toString('hex');
    const upload = await (
      await database()
    ).execute({
      sql: 'INSERT INTO media(key,bytes,tenant) SELECT ?,?,? WHERE (SELECT COUNT(*) FROM media WHERE tenant=?) < 100',
      args: [key, bytes, tenant, tenant]
    });
    if (!upload.rowsAffected) error(413, 'Upload limit reached. Use an image URL instead.');
    return json({ url: '/media/' + key });
  }
  if (request.headers.get('content-type') !== 'application/json') error(415);
  const parsed = command.safeParse(await request.json().catch(() => null));
  if (!parsed.success) error(400, 'Fill in the required fields and check the character limits.');
  const body = parsed.data;
  try {
    if (body.action === 'test')
      return json(await simulate(body.text, body.story, body.person, body.drafts, body.live));
    if (body.action === 'reset') {
      await (
        await database()
      ).execute({ sql: 'DELETE FROM settings WHERE key GLOB ?', args: ['test/' + tenant + '/*'] });
    } else if (body.action === 'connect') {
      if (multi) error(403);
      await connect(body.token, body.secret);
    } else if (body.action === 'subscribe') {
      if (multi) error(403);
      const c = await connection();
      if (!c) error(400, 'Connect your account first.');
      await subscribe(c);
    } else if (body.action !== 'read') {
      const { items, revision } = await workspace();
      if (revision !== body.revision)
        error(409, 'Another tab saved changes. Reload before editing again.');
      const index = items.findIndex((a) => a.id === body.id);
      const item = items[index];
      if (body.action === 'create') {
        items.push({ id: randomUUID(), draft: newFlow(), active: false });
      } else if (!item) error(404, 'Automation not found.');
      else if (body.action === 'remove') {
        if (item.active) error(409, 'Pause this automation first.');
        items.splice(index, 1);
      } else if (body.action === 'up' || body.action === 'down') {
        const dest = index + (body.action === 'up' ? -1 : 1);
        if (items[dest]) [items[index], items[dest]] = [items[dest], item];
      } else if (body.action === 'pause') {
        item.active = false;
      } else if (body.action === 'save') {
        if (!body.draft) error(400);
        const media = [
          ...new Set(
            body.draft.cards
              .map((c) => c.imageUrl)
              .filter((u) => u.startsWith('/media/'))
              .map((u) => u.slice(7))
          )
        ];
        if (media.length) {
          const allowed = await (
            await database()
          ).execute({
            sql:
              'SELECT key FROM media WHERE tenant=? AND key IN (' + media.map(() => '?').join(',') + ')',
            args: [tenant, ...media]
          });
          if (allowed.rows.length !== media.length) error(400, 'Choose an image from this workspace.');
        }
        item.draft = body.draft;
      } else {
        const live = body.action === 'publish';
        const c = await connection();
        if (live && !online(c)) error(409, 'Finish connecting your inbox before going live.');
        if (!live && item.account)
          error(409, 'Use draft preview to test changes to a live reply.');
        valid(item.draft, live);
        if (
          item.draft.trigger === 'default' &&
          items.some(
            (a) => a !== item && a.active && !!a.account === live && a.published?.trigger === 'default'
          )
        )
          error(409, 'Pause the other default reply first. Only one can run at a time.');
        item.published = item.draft;
        item.account = live ? c?.id : undefined;
        item.active = true;
      }
      await persist(revision, items);
    }
  } catch (e) {
    if (e instanceof MetaError) error(400, e.message);
    throw e;
  }
  return json(await dashboard());
};
