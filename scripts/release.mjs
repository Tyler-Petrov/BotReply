#!/usr/bin/env node
// One-command Cloudflare release for BotReply.
//
//   pnpm release                      -> https://botreply.<your-subdomain>.workers.dev
//   pnpm release botreply.example.com -> Custom Domain on a zone in your account
//   pnpm release <host> --adopt        -> take over a Worker/D1/hostname this checkout didn't create
//
// Auth: CLOUDFLARE_API_TOKEN (+ CLOUDFLARE_ACCOUNT_ID), or `pnpm exec wrangler login`.
// Local state lives in .local/ (git-ignored): release.json, owner-password, cron-secret.
// Secrets are only written to 0600 files and piped to Wrangler over stdin, never printed.
// Nothing is ever deleted. Remote secrets that already exist are never overwritten.

import {spawnSync} from 'node:child_process';
import {createHmac,randomBytes} from 'node:crypto';
import {promises as dns} from 'node:dns';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const HOST_RE = /^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/;
const CRON = '*/5 * * * *'; // Recover interrupted work and refresh tokens when due.
const SaaS = ['CLERK_PUBLISHABLE_KEY','CLERK_SECRET_KEY','CLERK_JWT_KEY','META_PUBLIC_ACCESS','META_APP_ID','META_CONFIG_ID','META_FACEBOOK_CONFIG_ID','META_FACEBOOK_PUBLIC_ACCESS','META_APP_SECRET','META_VERIFY_TOKEN'];
const STRIP_ENV = ['OWNER_PASSWORD', 'CRON_SECRET', 'APP_ORIGIN',...SaaS];

class ReleaseError extends Error {}
const fail = (msg) => { throw new ReleaseError(msg); };

const USAGE = `Usage: pnpm release [hostname] [--adopt]

  pnpm release                        Deploy to the free workers.dev subdomain
  pnpm release botreply.example.com  Deploy to a Custom Domain (zone must be on your Cloudflare account)
  --adopt                             Take over an existing Worker, D1 database or hostname that this
                                      checkout has no record of (needs the old .local/owner-password
                                      if the Worker already has one)

Auth: export CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID, or run: pnpm exec wrangler login`;

export function parseArgs(argv) {
  const opts = {host: null, adopt: false, help: false};
  for (const arg of argv) {
    if (arg === '--adopt') opts.adopt = true;
    else if (arg === '-h' || arg === '--help') opts.help = true;
    else if (arg.startsWith('-')) fail(`Unknown option ${arg}\n\n${USAGE}`);
    else if (opts.host) fail(`Pass at most one hostname.\n\n${USAGE}`);
    else {
      const host = arg.toLowerCase().replace(/^https?:\/\//, '').replace(/\/+$/, '');
      if (!HOST_RE.test(host) || host.endsWith('.workers.dev'))
        fail(`"${arg}" is not a hostname. Use a bare custom hostname like botreply.example.com, or no argument for workers.dev.`);
      opts.host = host;
    }
  }
  return opts;
}

/** Parse the first JSON value in noisy CLI output. */
export function parseJson(text) {
  const start = text.search(/[[{]/);
  if (start < 0) throw new Error('no JSON in output');
  return JSON.parse(text.slice(start));
}

export function runtimeConfig(base, {accountId, databaseId, host, origin}) {
  const {$schema, main, assets, d1_databases, routes, workers_dev, triggers, vars, ...rest} = base;
  const db = (d1_databases || []).find((d) => d.binding === 'DB');
  return {
    ...rest,
    account_id: accountId,
    main: '../worker.js',
    assets: {...assets, directory: '../' + assets.directory.replace(/^\.\//, ''), binding: 'ASSETS'},
    d1_databases: [{...db, database_id: databaseId}],
    triggers: {crons: [CRON]},
    vars: {...vars, APP_ORIGIN: origin || ''},
    workers_dev: !host,
    preview_urls: false,
    ...(host ? {routes: [{pattern: host, custom_domain: true}]} : {})
  };
}

function defaultResolveHost(host) {
  // true if the name already has address records, false if it doesn't exist yet.
  return Promise.allSettled([dns.resolve4(host), dns.resolve6(host), dns.resolveCname(host)]).then((results) => {
    if (results.some((r) => r.status === 'fulfilled' && r.value.length)) return true;
    const hard = results.find((r) => r.status === 'rejected' && !['ENOTFOUND', 'ENODATA'].includes(r.reason?.code));
    if (hard) throw hard.reason;
    return false;
  });
}

export async function main({
  argv = process.argv.slice(2),
  root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
  env = process.env,
  resolveHost = defaultResolveHost,
  fetchImpl = globalThis.fetch,
  log = (s) => console.log(s)
} = {}) {
  const opts = parseArgs(argv);
  if (opts.help) return log(USAGE);

  const local = path.join(root, '.local');
  const statePath = path.join(local, 'release.json');
  const cfgPath = path.join(local, 'wrangler.release.json');
  const pwPath = path.join(local, 'owner-password');
  const cronPath = path.join(local, 'cron-secret');
  const wranglerBin = path.join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
  const step = (s) => log(`\n▸ ${s}`);

  if (!fs.existsSync(wranglerBin)) fail('Wrangler is not installed. Run pnpm install first.');
  const base = JSON.parse(fs.readFileSync(path.join(root, 'wrangler.json'), 'utf8'));
  let state = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, 'utf8')) : null;
  if (base.name === 'botreply' && state?.worker === 'replylane' && state.databaseId) {
    base.name = state.worker;
    const db = base.d1_databases?.find((d) => d.binding === 'DB');
    if (db) db.database_name = 'replylane';
  }
  const worker = base.name;
  const dbName = base.d1_databases?.find((d) => d.binding === 'DB')?.database_name;
  if (!worker || !dbName || !base.assets?.directory) fail('wrangler.json needs name, assets.directory and a DB D1 binding.');

  const childEnv = {...env, WRANGLER_HIDE_BANNER: 'true'};
  for (const k of STRIP_ENV) delete childEnv[k];
  const wrangler = (args, {input, inherit = false} = {}) => {
    const r = spawnSync(process.execPath, [wranglerBin, ...args], {
      cwd: root, env: childEnv, input, encoding: 'utf8',
      stdio: inherit ? ['inherit', 'inherit', 'inherit'] : ['pipe', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024
    });
    if (r.error) fail(`Could not run Wrangler: ${r.error.message}`);
    return {ok: r.status === 0, out: r.stdout || '', err: r.stderr || '', all: (r.stdout || '') + (r.stderr || '')};
  };
  const must = (args, what, o) => {
    const r = wrangler(args, o);
    if (!r.ok) fail(`${what} failed.\n${r.all.trim()}`);
    return r;
  };

  // 1. Who are we deploying as?
  step('Checking Cloudflare login');
  const who = wrangler(['whoami', '--json']);
  if (!who.ok) fail(
    'Not signed in to Cloudflare. Either:\n' +
    '  • export CLOUDFLARE_API_TOKEN=… and CLOUDFLARE_ACCOUNT_ID=… (token needs Workers Scripts:Edit, D1:Edit,\n' +
    '    Workers Routes:Edit and, for a custom domain, Zone DNS:Edit + Zone:Read on that zone), or\n' +
    '  • run: pnpm exec wrangler login\n' + who.all.trim().split('\n').slice(-3).join('\n'));
  let accounts = [];
  try { accounts = parseJson(who.out).accounts || []; } catch {}
  let accountId = env.CLOUDFLARE_ACCOUNT_ID;
  if (!accountId) {
    if (accounts.length === 1) accountId = accounts[0].id;
    else fail(accounts.length
      ? `You can access ${accounts.length} accounts. Set CLOUDFLARE_ACCOUNT_ID to one of:\n` + accounts.map((a) => `  ${a.id}  ${a.name}`).join('\n')
      : 'Could not list your accounts. Set CLOUDFLARE_ACCOUNT_ID.');
  }
  childEnv.CLOUDFLARE_ACCOUNT_ID = accountId;
  const target = opts.host || 'workers.dev';
  log(`  account ${accountId}, Worker "${worker}", target ${target}`);

  // 2. What does this checkout remember?

  if (state) {
    if (state.accountId !== accountId) fail(`.local/release.json belongs to account ${state.accountId}, but you're signed in to ${accountId}. Refusing to deploy a second copy.`);
    if (state.worker !== worker) fail(`.local/release.json is for Worker "${state.worker}", but wrangler.json names "${worker}".`);
    if (state.target !== target) fail(
      `This checkout last released to ${state.target}. Refusing to move it to ${target} automatically.\n` +
      `If you mean to move it, edit "target" and "origin" in .local/release.json and run again.`);
  }
  const save = (patch) => {
    state = {version: 1, accountId, worker, target, ...state, ...patch};
    fs.mkdirSync(local, {recursive: true, mode: 0o700});
    fs.writeFileSync(statePath, JSON.stringify(state, null, 2) + '\n');
  };

  // 3. What already exists remotely? (read-only checks)
  step('Checking for existing resources');
  const secretList = wrangler(['secret', 'list', '--name', worker, '--format', 'json']);
  let workerExists = true;
  let remoteSecrets = [];
  if (secretList.ok) remoteSecrets = parseJson(secretList.out).map((s) => s.name);
  else if (/10007|does not exist|not found/i.test(secretList.all)) workerExists = false;
  else fail(`Could not check Worker "${worker}".\n${secretList.all.trim()}`);

  const dbList = must(['d1', 'list', '--json'], 'Listing D1 databases');
  const dbs = parseJson(dbList.out);
  let databaseId = state?.databaseId;
  let createDb = false;
  const unknown = [];
  if (databaseId) {
    if (!dbs.some((d) => d.uuid === databaseId)) fail(`D1 database ${databaseId} from .local/release.json no longer exists. Refusing to create an empty replacement; restore it or fix .local/release.json.`);
  } else {
    const named = dbs.filter((d) => d.name === dbName);
    if (named.length > 1) fail(`Found ${named.length} D1 databases named "${dbName}". Put the right uuid in .local/release.json as "databaseId".`);
    if (named.length) { databaseId = named[0].uuid; unknown.push(`D1 database "${dbName}" (${databaseId})`); }
    else createDb = true;
  }
  if (workerExists && !state) unknown.push(`Worker "${worker}"`);
  if (opts.host && !state) {
    let resolves;
    try { resolves = await resolveHost(opts.host); }
    catch (e) { fail(`Could not check DNS for ${opts.host} (${e.code || e.message}). Try again.`); }
    if (resolves) unknown.push(`hostname ${opts.host} (already has DNS records)`);
  }
  if (unknown.length && !opts.adopt) fail(
    'This checkout has no record of:\n' + unknown.map((u) => `  • ${u}`).join('\n') + '\n' +
    'Refusing to overwrite something that may not be yours. If they are this BotReply, copy .local/ from\n' +
    'the machine that released it, or run again with --adopt to take them over.');

  let knownOrigin = state?.origin || (opts.host ? `https://${opts.host}` : '');
  if (!knownOrigin) {
    // A new Cloudflare account has no subdomain until the owner chooses one.
    // Check it before creating any resources, including on a non-interactive install.
    const token = wrangler(['auth','token']);
    if (!token.ok || !token.out.trim()) fail('Run pnpm exec wrangler login and try again.');
    const result = await fetchImpl(`https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/subdomain`, {
      headers: {authorization: 'Bearer '+token.out.trim()}, redirect: 'error'
    }).then(res=>res.json());
    const name=result.result?.subdomain;
    if (!name && !result.errors?.some(e=>e.code===10007)) fail('Could not read your workers.dev subdomain. Check the Cloudflare account and token permissions.');
    if (!name) fail(`Choose your free workers.dev subdomain at https://dash.cloudflare.com/${accountId}/workers/subdomain and run pnpm release again.`);
    knownOrigin=`https://${worker}.${name}.workers.dev`;
  }

  // 4. Local secrets: generated once, 0600, reused forever.
  const remoteHasPassword = remoteSecrets.includes('OWNER_PASSWORD');
  if (remoteHasPassword && !fs.existsSync(pwPath)) fail(
    `Worker "${worker}" already has an owner password, and .local/owner-password is missing.\n` +
    'Replacing it would lock you out of stored Instagram credentials. Put the existing password in\n' +
    '.local/owner-password (one line, chmod 600) and run again.');

  const password = ensureSecret(pwPath, log);
  const cronSecret = ensureSecret(cronPath, log);
  if (password.length < 24) fail('.local/owner-password must be at least 24 characters.');

  const clerkEnabled = remoteSecrets.includes('CLERK_PUBLISHABLE_KEY') || !!env.CLERK_PUBLISHABLE_KEY;
  if (clerkEnabled !== (remoteSecrets.includes('CLERK_SECRET_KEY') || !!env.CLERK_SECRET_KEY))
    fail('Set both CLERK_PUBLISHABLE_KEY and CLERK_SECRET_KEY to enable sign-ups.');
  if (workerExists && remoteHasPassword && knownOrigin && !remoteSecrets.includes('CLERK_PUBLISHABLE_KEY')) {
    // Prove ownership with a short-lived session. Never send the password to a release hostname.
    const expires = Date.now()+60000;
    const proof = createHmac('sha256',password).update('session:'+expires).digest('hex');
    const res = await fetchImpl(knownOrigin + '/', {
      redirect: 'manual',
      headers: {cookie: '__Host-owner=' + expires + '.' + proof}
    }).catch(() => null);
    if ([303,401].includes(res?.status)) fail(`.local/owner-password does not match the password deployed at ${knownOrigin}. Nothing changed.`);
    if (!res) log(`  (couldn't reach ${knownOrigin} to check the owner password; continuing)`);
  }

  // 5. Database
  if (createDb) {
    step(`Creating D1 database "${dbName}"`);
    must(['d1', 'create', dbName, '--update-config=false'], 'Creating the D1 database');
    const created = parseJson(must(['d1', 'list', '--json'], 'Listing D1 databases').out).find((d) => d.name === dbName);
    if (!created) fail('Created the D1 database but could not find it afterwards. Run again.');
    databaseId = created.uuid;
  }
  save({databaseId, origin: knownOrigin});

  // 6. Build
  step('Building');
  const build = spawnSync('pnpm', ['build'], {cwd: root, env: childEnv, stdio: 'inherit', shell: process.platform === 'win32'});
  if (build.status !== 0) fail('pnpm build failed.');
  if (!fs.existsSync(path.join(root, '.svelte-kit', 'cloudflare-worker.js'))) fail('Build did not produce .svelte-kit/cloudflare-worker.js.');

  // 7. Deploy
  step('Deploying to '+target);
  fs.writeFileSync(cfgPath, JSON.stringify(runtimeConfig(base, {accountId, databaseId, host: opts.host, origin:state.origin}), null, 2) + '\n');
  must(['deploy', '--config', cfgPath, '--autoconfig=false'], 'Deploying', {inherit: true});

  // 8. Secrets: add the missing ones; never replace an existing owner password.
  const after = wrangler(['secret', 'list', '--name', worker, '--format', 'json']);
  if (!after.ok) fail(`Deployed, but could not list secrets.\n${after.all.trim()}`);
  const have = parseJson(after.out).map((s) => s.name);
  const put = {};
  if (!have.includes('OWNER_PASSWORD')) put.OWNER_PASSWORD = password;
  if (!have.includes('CRON_SECRET')) put.CRON_SECRET = cronSecret;
  for (const name of SaaS) if (env[name] && !have.includes(name)) put[name]=env[name];
  if (Object.keys(put).length) {
    step(`Storing ${Object.keys(put).join(' and ')} as Worker secrets`);
    must(['secret', 'bulk', '--name', worker], 'Uploading secrets', {input: JSON.stringify(put)});
  }

  log(`\n✓ BotReply is live at ${state.origin}
  ${clerkEnabled ? 'Clerk sign-up is enabled. Keep the local encryption key safe.' : 'Sign in with the password in '+pwPath}
  Delivery recovery and token refresh cron: ${CRON} (UTC)`);
  return state;
}

function ensureSecret(file, log) {
  fs.mkdirSync(path.dirname(file), {recursive: true, mode: 0o700});
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, randomBytes(32).toString('base64url') + '\n', {mode: 0o600, flag: 'wx'});
    log(`  generated ${path.basename(file)} in .local/ (keep it; it's needed for every release)`);
  } else if (process.platform !== 'win32' && (fs.statSync(file).mode & 0o077)) {
    fs.chmodSync(file, 0o600);
    log(`  tightened permissions on .local/${path.basename(file)} to 600`);
  }
  const value = fs.readFileSync(file, 'utf8').trim();
  if (!value || /\s/.test(value)) fail(`.local/${path.basename(file)} must contain one line with no spaces.`);
  return value;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().catch((e) => {
    console.error(`\n✗ ${e instanceof ReleaseError ? e.message : e.stack || e}`);
    process.exit(1);
  });
}
