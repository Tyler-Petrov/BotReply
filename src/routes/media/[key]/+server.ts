import { database } from '$lib/server/store';
import { error, type RequestHandler } from '@sveltejs/kit';
export const GET: RequestHandler = async ({ params }) => {
  const row = (
    await (await database()).execute({ sql: 'SELECT bytes FROM media WHERE key=?', args: [params.key!] })
  ).rows[0];
  if (!row) error(404);
  return new Response(new Uint8Array(row.bytes as number[]), {
    headers: {
      'Content-Type': 'image/jpeg',
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Content-Security-Policy': "default-src 'none'; sandbox"
    }
  });
};
