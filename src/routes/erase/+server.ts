import { error, redirect, type RequestHandler } from '@sveltejs/kit';
import { database, viewer } from '$lib/server/store';
import { multi } from '$lib/server/auth';

export const POST: RequestHandler = async ({ request }) => {
  const id = viewer();
  if (!multi || id === 'owner') error(403);
  if ((await request.formData()).get('confirmation') !== 'DELETE') error(400);
  const db = await database();
  await db.batch(
    [id, 'fb-' + id].flatMap((id) => [
      ...['jobs', 'events', 'links', 'media', 'oauth'].map((table) => ({
        sql: `DELETE FROM ${table} WHERE tenant=?`,
        args: [id]
      })),
      {
        sql: 'DELETE FROM settings WHERE key GLOB ? OR key=? OR key GLOB ?',
        args: ['test/' + id + '/*', 'lastWebhook/' + id, 'proof/' + id + '/*']
      },
      { sql: 'DELETE FROM members WHERE id=?', args: [id] }
    ])
  );
  redirect(303, '/');
};
