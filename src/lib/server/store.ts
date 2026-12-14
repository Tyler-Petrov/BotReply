import { getRequestEvent } from '$app/server';
import { sample, type Automation } from '../model';
import { error } from '@sveltejs/kit';

type Query = string | { sql: string; args: (string | number | Uint8Array)[] };
let initialized = false;
export async function database() {
  const binding = getRequestEvent().platform!.env.DB;
  function statement(q: Query) {
    return typeof q === 'string' ? binding.prepare(q) : binding.prepare(q.sql).bind(...q.args);
  }
  const db = {
    async execute(q: Query) {
      const result = await statement(q).all();
      return { rows: result.results, rowsAffected: result.meta.changes };
    },
    async batch(queries: Query[]) {
      const results = await binding.batch<Record<string, unknown>>(queries.map(statement));
      return results.map((result) => ({ rows: result.results }));
    }
  };
  if (!initialized) {
    await db.batch([
      'CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
      'CREATE TABLE IF NOT EXISTS workspace (id INTEGER PRIMARY KEY, revision INTEGER, items TEXT)',
      { sql: 'INSERT OR IGNORE INTO workspace VALUES (1,0,?)', args: [JSON.stringify([sample()])] },
      'CREATE TABLE IF NOT EXISTS media (key TEXT PRIMARY KEY, bytes BLOB NOT NULL)',
      'CREATE TABLE IF NOT EXISTS links (key TEXT PRIMARY KEY, flow TEXT, label TEXT, url TEXT, clicks INTEGER DEFAULT 0)',
      'CREATE TABLE IF NOT EXISTS events (mid TEXT PRIMARY KEY, flow TEXT, person TEXT, at INTEGER, state TEXT, detail TEXT)',
      'CREATE TABLE IF NOT EXISTS jobs (mid TEXT PRIMARY KEY, recipient TEXT, received INTEGER, version TEXT, available INTEGER)',
      'CREATE INDEX IF NOT EXISTS history ON events(at)',
      'CREATE INDEX IF NOT EXISTS repeats ON events(flow,person,at)'
    ]);
    initialized = true;
  }
  return db;
}
export async function get(key: string) {
  return (
    await (await database()).execute({ sql: 'SELECT value FROM settings WHERE key=?', args: [key] })
  ).rows[0]?.value as string | undefined;
}
export async function set(key: string, value: string) {
  await (
    await database()
  ).execute({ sql: 'INSERT OR REPLACE INTO settings VALUES (?,?)', args: [key, value] });
}
export async function workspace() {
  const row = (await (await database()).execute('SELECT * FROM workspace WHERE id=1')).rows[0];
  return { revision: Number(row.revision), items: JSON.parse(String(row.items)) as Automation[] };
}
export async function persist(revision: number, items: Automation[]) {
  const result = await (
    await database()
  ).execute({
    sql: 'UPDATE workspace SET items=?,revision=revision+1 WHERE id=1 AND revision=?',
    args: [JSON.stringify(items), revision]
  });
  if (!result.rowsAffected) error(409, 'Another tab made changes. Reload before editing again.');
}
export async function stats() {
  const [totals, events, links] = await (
    await database()
  ).batch([
    "SELECT flow, SUM(state='sent') AS sent, SUM(state IN ('failed','partial')) AS failed FROM events GROUP BY flow",
    'SELECT flow,at,state,detail FROM events ORDER BY at DESC LIMIT 40',
    'SELECT flow,label,url,clicks FROM links WHERE clicks>0 ORDER BY clicks DESC'
  ]);
  return {
    totals: totals.rows.map((r) => ({
      id: String(r.flow),
      sent: Number(r.sent),
      failed: Number(r.failed)
    })),
    events: events.rows.map((r) => ({
      id: String(r.flow),
      at: Number(r.at),
      state: String(r.state),
      detail: String(r.detail)
    })),
    links: links.rows.map((r) => ({
      id: String(r.flow),
      label: String(r.label),
      url: String(r.url),
      clicks: Number(r.clicks)
    }))
  };
}
