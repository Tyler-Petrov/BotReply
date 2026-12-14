import { drain } from '$lib/server/routing';
import { connection, online, refresh } from '$lib/server/instagram';
import { database } from '$lib/server/store';
import { day } from '$lib/server/config';
import { multi } from '$lib/server/auth';
import { json } from '@sveltejs/kit';

export async function GET() {
  const db = await database();
  const now = Date.now();
  const cutoff = now - day;
  await db.batch([
    { sql: 'DELETE FROM oauth WHERE expires<=?', args: [now] },
    { sql: 'UPDATE events SET person=NULL WHERE person IS NOT NULL AND at<?', args: [cutoff] },
    {
      sql: "UPDATE events SET state='failed',detail='Messaging window closed.' WHERE state IN ('pending','greeted') AND mid IN (SELECT mid FROM jobs WHERE received<=?)",
      args: [cutoff]
    },
    { sql: 'DELETE FROM jobs WHERE received<=?', args: [cutoff] }
  ]);
  const tenants = multi
    ? (
        await db.execute({
          sql: `SELECT tenant AS id FROM jobs WHERE available<=? AND tenant!='owner'
          GROUP BY tenant ORDER BY MIN(received),tenant LIMIT 6`,
          args: [now]
        })
      ).rows.map((r) => String(r.id))
    : ['owner', 'fb-owner'];
  let ok = true;
  for (const tenant of tenants) {
    try {
      const c = await connection(tenant);
      if (!c) continue;
      const current = await refresh(c);
      if (online(current)) await drain(current);
      else if (multi)
        await db.execute({
          sql: 'UPDATE jobs SET available=? WHERE tenant=? AND available<=?',
          args: [now + 900000, tenant, now]
        });
      if (current.problem) ok = false;
    } catch {
      ok = false;
    }
  }
  return json({ ok }, { status: ok ? 200 : 503 });
}
