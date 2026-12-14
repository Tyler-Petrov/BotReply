import { database } from '$lib/server/store';
import { error, type RequestHandler } from '@sveltejs/kit';
export const GET: RequestHandler = async ({ params, request }) => {
  const db = await database();
  const query =
    request.method === 'HEAD'
      ? 'SELECT url FROM links WHERE key=?'
      : 'UPDATE links SET clicks=clicks+1 WHERE key=? RETURNING url';
  const row = (await db.execute({ sql: query, args: [params.key!] })).rows[0];
  if (!row) error(404);
  return new Response(null, { status: 302, headers: { location: String(row.url) } });
};
