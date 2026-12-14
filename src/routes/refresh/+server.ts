import { drain } from '$lib/server/routing';
import { connection, online, refresh } from '$lib/server/instagram';
import { database } from '$lib/server/store';
import { day } from '$lib/server/config';
import { json } from '@sveltejs/kit';

export async function GET() {
  const c = await connection();
  const result = c && (await refresh(c));
  const db = await database();
  const cutoff = Date.now() - day;
  await db.batch([
    { sql: 'UPDATE events SET person=NULL WHERE person IS NOT NULL AND at<?', args: [cutoff] },
    {
      sql: "UPDATE events SET state='failed',detail='Messaging window closed.' WHERE state IN ('pending','greeted') AND mid IN (SELECT mid FROM jobs WHERE received<=?)",
      args: [cutoff]
    },
    { sql: 'DELETE FROM jobs WHERE received<=?', args: [cutoff] }
  ]);
  if (result && online(result)) await drain(result);
  return json({ ok: !result?.problem }, { status: result?.problem ? 503 : 200 });
}
