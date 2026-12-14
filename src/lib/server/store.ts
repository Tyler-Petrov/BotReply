import { getRequestEvent } from '$app/server';
import { sample, type Automation } from '../model';
import { error } from '@sveltejs/kit';

type Query = string | { sql: string; args: (string | number | Uint8Array)[] };
export function viewer() {
  const tenant = getRequestEvent().locals.tenant;
  if (!tenant) error(401);
  return tenant;
}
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
    if (
      (await db.execute("SELECT name FROM sqlite_master WHERE type='index' AND name='tenant_media'"))
        .rows.length
    ) {
      initialized = true;
      return db;
    }
    const [columns] = await db.batch([
      "SELECT name FROM pragma_table_info('events') WHERE name='tenant'",
      'CREATE TABLE IF NOT EXISTS members (id TEXT PRIMARY KEY, revision INTEGER DEFAULT 0, items TEXT NOT NULL, account TEXT UNIQUE, config TEXT, due INTEGER)',
      'CREATE INDEX IF NOT EXISTS refresh_time ON members(due)',
      'CREATE TABLE IF NOT EXISTS oauth (state TEXT PRIMARY KEY, tenant TEXT UNIQUE, expires INTEGER)',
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
    // The original single-owner tables stay readable across upgrades.
    if (!columns.rows.length) {
      try {
        await db.batch(
          ['events', 'jobs', 'links', 'media'].map(
            (table) => `ALTER TABLE ${table} ADD COLUMN tenant TEXT NOT NULL DEFAULT 'owner'`
          )
        );
      } catch (e) {
        // Another isolate may have finished the same atomic migration.
        if (
          !(await db.execute("SELECT name FROM pragma_table_info('events') WHERE name='tenant'")).rows
            .length
        )
          throw e;
      }
    }
    await db.batch([
      'CREATE INDEX IF NOT EXISTS tenant_history ON events(tenant,at)',
      'CREATE INDEX IF NOT EXISTS tenant_jobs ON jobs(tenant,available)',
      'CREATE INDEX IF NOT EXISTS tenant_links ON links(tenant)',
      'CREATE INDEX IF NOT EXISTS tenant_media ON media(tenant)'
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
export function facebook(tenant = viewer()) {
  return tenant.startsWith('fb-');
}
export async function workspace(existing?: string) {
  const tenant = existing ?? viewer();
  const db = await database();
  let row =
    tenant === 'owner'
      ? (await db.execute('SELECT * FROM workspace WHERE id=1')).rows[0]
      : (await db.execute({ sql: 'SELECT revision,items FROM members WHERE id=?', args: [tenant] }))
          .rows[0];
  if (!row && existing) return { revision: 0, items: [] as Automation[] };
  if (!row && tenant !== 'owner') {
    const [, created] = await db.batch([
      {
        sql: 'INSERT OR IGNORE INTO members(id,items) VALUES(?,?)',
        args: [tenant, JSON.stringify([{ ...sample(), id: crypto.randomUUID() }])]
      },
      { sql: 'SELECT revision,items FROM members WHERE id=?', args: [tenant] }
    ]);
    row = created.rows[0];
  }
  return { revision: Number(row.revision), items: JSON.parse(String(row.items)) as Automation[] };
}
export async function persist(revision: number, items: Automation[]) {
  const tenant = viewer();
  const value = JSON.stringify(items);
  if (new TextEncoder().encode(value).length > 1200000)
    error(413, 'Your workspace is full. Remove unused automations first.');
  const result = await (
    await database()
  ).execute(
    tenant === 'owner'
      ? {
          sql: 'UPDATE workspace SET items=?,revision=revision+1 WHERE id=1 AND revision=?',
          args: [value, revision]
        }
      : {
          sql: 'UPDATE members SET items=?,revision=revision+1 WHERE id=? AND revision=?',
          args: [value, tenant, revision]
        }
  );
  if (!result.rowsAffected) error(409, 'Another tab made changes. Reload before editing again.');
}
export async function stats() {
  const tenant = viewer();
  const [totals, events, links] = await (
    await database()
  ).batch([
    {
      sql: "SELECT flow, SUM(state='sent') AS sent, SUM(state IN ('failed','partial')) AS failed FROM events WHERE tenant=? GROUP BY flow",
      args: [tenant]
    },
    {
      sql: 'SELECT flow,at,state,detail FROM events WHERE tenant=? ORDER BY at DESC LIMIT 40',
      args: [tenant]
    },
    {
      sql: 'SELECT flow,label,url,clicks FROM links WHERE tenant=? AND clicks>0 ORDER BY clicks DESC',
      args: [tenant]
    }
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
