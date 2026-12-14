// Exercises scripts/release.mjs against a stub Wrangler and stub pnpm. No network, no Cloudflare.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {main, parseArgs, runtimeConfig} from '../scripts/release.mjs';

const repo = path.resolve(import.meta.dirname, '..');

const FAKE_WRANGLER = String.raw`
const fs = require('node:fs');
const file = process.env.FAKE_CF;
const cf = JSON.parse(fs.readFileSync(file, 'utf8'));
const args = process.argv.slice(2);
const stdin = args[0] === 'secret' && args[1] === 'bulk' ? fs.readFileSync(0, 'utf8') : '';
cf.calls.push({args, account: process.env.CLOUDFLARE_ACCOUNT_ID, leaked: process.env.OWNER_PASSWORD});
const save = () => fs.writeFileSync(file, JSON.stringify(cf));
const done = (out, code = 0) => { save(); if (out) process.stdout.write(out); process.exit(code); };
const name = args[args.indexOf('--name') + 1];
const [a, b] = args;
if (a === 'auth' && b === 'token') return done('mock');
if (a === 'whoami') return cf.loggedIn ? done(JSON.stringify({loggedIn: true, accounts: cf.accounts})) : (save(), process.stderr.write('Not logged in.'), process.exit(1));
if (a === 'secret' && b === 'list') {
  if (!cf.workers[name]) { save(); process.stderr.write('This Worker does not exist on your account. [code: 10007]'); process.exit(1); }
  return done(JSON.stringify(Object.keys(cf.workers[name].secrets).map((n) => ({name: n, type: 'secret_text'}))));
}
if (a === 'secret' && b === 'bulk') { Object.assign(cf.workers[name].secrets, JSON.parse(stdin)); return done('ok'); }
if (a === 'd1' && b === 'list') return done(JSON.stringify(cf.dbs));
if (a === 'd1' && b === 'create') { cf.dbs.push({uuid: 'db-' + cf.dbs.length, name: args[2]}); return done('created'); }
if (a === 'deploy') {
  const cfg = JSON.parse(fs.readFileSync(args[args.indexOf('--config') + 1], 'utf8'));
  cf.deploys.push(cfg);
  cf.workers[cfg.name] ??= {secrets: {}};
  return done(cfg.workers_dev ? 'Deployed botreply triggers\n  https://botreply.owner-sub.workers.dev\n' : 'Deployed\n');
}
process.exit(2);
`;

function project(fake = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'botreply-release-'));
  for (const f of ['wrangler.json', 'worker.js']) fs.copyFileSync(path.join(repo, f), path.join(root, f));
  fs.mkdirSync(path.join(root, 'node_modules/wrangler/bin'), {recursive: true});
  fs.writeFileSync(path.join(root, 'node_modules/wrangler/bin/wrangler.js'), FAKE_WRANGLER);
  fs.mkdirSync(path.join(root, 'bin'));
  fs.writeFileSync(path.join(root, 'bin/pnpm'), '#!/bin/sh\nmkdir -p .svelte-kit/cloudflare && echo "export default {}" > .svelte-kit/cloudflare-worker.js\n', {mode: 0o755});
  const cfFile = path.join(root, 'fake-cf.json');
  fs.writeFileSync(cfFile, JSON.stringify({loggedIn: true, accounts: [{id: 'acct1', name: 'Mine'}], workers: {}, dbs: [], calls: [], deploys: [], ...fake}));
  const env = {PATH: `${path.join(root, 'bin')}:${process.env.PATH}`, FAKE_CF: cfFile, OWNER_PASSWORD: 'from-shell-should-not-leak'};
  const cf = () => JSON.parse(fs.readFileSync(cfFile, 'utf8'));
  const logs = [];
  const run = (argv, extra = {}) => main({argv, root, env, log: (s) => logs.push(s), resolveHost: async () => false,
    fetchImpl: async () => ({status: 200, json: async()=>({result:{subdomain:'owner-sub'}})}), ...extra});
  return {root, cf, run, logs, read: (f) => fs.readFileSync(path.join(root, '.local', f), 'utf8')};
}

test('parseArgs accepts hostnames and rejects junk', () => {
  assert.equal(parseArgs(['BotReply.example.com']).host, 'botreply.example.com');
  assert.equal(parseArgs(['https://a.example.com/']).host, 'a.example.com');
  assert.equal(parseArgs([]).host, null);
  assert.throws(() => parseArgs(['not a host']));
  assert.throws(() => parseArgs(['x.workers.dev']));
  assert.throws(() => parseArgs(['--force']));
});

test('runtimeConfig points at worker.js with cron, D1 and custom domain', () => {
  const base = JSON.parse(fs.readFileSync(path.join(repo, 'wrangler.json'), 'utf8'));
  const c = runtimeConfig(base, {accountId: 'a', databaseId: 'd', host: 'r.example.com', origin: 'https://r.example.com'});
  assert.equal(c.main, '../worker.js');
  assert.equal(c.assets.directory, '../.svelte-kit/cloudflare');
  assert.equal(c.assets.binding, 'ASSETS');
  assert.equal(c.d1_databases[0].database_id, 'd');
  assert.equal(c.triggers.crons.length, 1);
  assert.equal(c.workers_dev, false);
  assert.deepEqual(c.routes, [{pattern: 'r.example.com', custom_domain: true}]);
  assert.equal(c.vars.APP_ORIGIN, 'https://r.example.com');
  assert.equal(c.$schema, undefined);
});

test('first workers.dev release creates D1, learns origin, stores secrets; second release is stable', async () => {
  const p = project();
  const state = await p.run([]);
  assert.equal(state.origin, 'https://botreply.owner-sub.workers.dev');
  let cf = p.cf();
  assert.equal(cf.dbs.length, 1);
  assert.equal(cf.deploys.length, 1);
  assert.equal(cf.deploys[0].workers_dev, true);
  assert.equal(cf.deploys[0].vars.APP_ORIGIN, state.origin);
  const pw = p.read('owner-password').trim();
  assert.equal(cf.workers.botreply.secrets.OWNER_PASSWORD, pw);
  assert.ok(pw.length >= 24);
  for (const f of ['owner-password', 'cron-secret']) assert.equal(fs.statSync(path.join(p.root, '.local', f)).mode & 0o777, 0o600);
  assert.ok(cf.calls.every((c) => !c.leaked && c.args.every((a) => !a.includes(pw))), 'secrets only via stdin');
  assert.ok(cf.calls.slice(1).every((c) => c.account === 'acct1'), 'account pinned after whoami');
  assert.ok(!p.logs.join('\n').includes(pw), 'password never printed');

  await p.run([]);
  cf = p.cf();
  assert.equal(cf.dbs.length, 1);
  assert.equal(cf.deploys.length, 2);
  assert.equal(p.read('owner-password').trim(), pw);
  assert.ok(!cf.calls.slice(-4).some((c) => c.args[1] === 'bulk'), 'no secret rewrite on re-release');
});

test('custom domain release uses custom_domain and workers_dev false', async () => {
  const p = project();
  await p.run(['botreply.example.com']);
  const d = p.cf().deploys;
  assert.equal(d.length, 1);
  assert.equal(d[0].workers_dev, false);
  assert.deepEqual(d[0].routes, [{pattern: 'botreply.example.com', custom_domain: true}]);
  assert.equal(d[0].vars.APP_ORIGIN, 'https://botreply.example.com');
});

test('refuses a hostname that already resolves, without touching anything', async () => {
  const p = project();
  await assert.rejects(p.run(['taken.example.com'], {resolveHost: async () => true}), /hostname taken.example.com/);
  const cf = p.cf();
  assert.equal(cf.deploys.length + cf.dbs.length, 0);
});

test('refuses unknown existing Worker and D1; --adopt needs the old password', async () => {
  const p = project({workers: {botreply: {secrets: {OWNER_PASSWORD: 'x'.repeat(30)}}}, dbs: [{uuid: 'old', name: 'botreply'}]});
  await assert.rejects(p.run([]), /no record of[\s\S]*D1 database[\s\S]*Worker "botreply"/);
  await assert.rejects(p.run(['--adopt']), /owner-password is missing/);
  fs.mkdirSync(path.join(p.root, '.local'), {recursive: true});
  fs.writeFileSync(path.join(p.root, '.local/owner-password'), 'x'.repeat(30) + '\n', {mode: 0o644});
  await p.run(['--adopt']);
  const cf = p.cf();
  assert.equal(cf.workers.botreply.secrets.OWNER_PASSWORD, 'x'.repeat(30), 'existing password kept');
  assert.ok(cf.workers.botreply.secrets.CRON_SECRET);
  assert.equal(cf.deploys.at(-1).d1_databases[0].database_id, 'old');
  assert.equal(fs.statSync(path.join(p.root, '.local/owner-password')).mode & 0o777, 0o600);
});

test('adopting a custom domain fails closed when the local password is wrong', async () => {
  const p = project({workers: {botreply: {secrets: {OWNER_PASSWORD: 'y'.repeat(30)}}}});
  fs.mkdirSync(path.join(p.root, '.local'));
  fs.writeFileSync(path.join(p.root, '.local/owner-password'), 'z'.repeat(30));
  await assert.rejects(p.run(['r.example.com', '--adopt'], {fetchImpl: async () => ({status: 401})}), /does not match/);
  assert.equal(p.cf().deploys.length, 0);
});

test('refuses to move an existing release to a different target', async () => {
  const p = project();
  await p.run([]);
  await assert.rejects(p.run(['botreply.example.com']), /last released to workers.dev/);
});

test('explains how to sign in', async () => {
  const p = project({loggedIn: false});
  await assert.rejects(p.run([]), /CLOUDFLARE_API_TOKEN[\s\S]*wrangler login/);
});

test('asks for an account id when several are available', async () => {
  const p = project({accounts: [{id: 'a', name: 'A'}, {id: 'b', name: 'B'}]});
  await assert.rejects(p.run([]), /Set CLOUDFLARE_ACCOUNT_ID/);
});

test('asks a new owner to choose a workers.dev address before creating D1',async()=>{
  const p=project();
  await assert.rejects(p.run([],{fetchImpl:async()=>({json:async()=>({result:null,errors:[{code:10007}]})})}),/Choose your free/);
  assert.equal(p.cf().dbs.length,0);
  assert.equal(p.cf().deploys.length,0);
});
test('a denied lookup does not suggest registering another subdomain',async()=>{
  const p=project();
  await assert.rejects(p.run([],{fetchImpl:async()=>({json:async()=>({errors:[{code:10000}]})})}),/token permissions/);
  assert.equal(p.cf().dbs.length,0);
});

test('hosted releases require paired Clerk keys and keep provider credentials out of build configuration and logs', async () => {
  const p = project();
  const env = {
    PATH: p.root + '/bin:' + process.env.PATH,
    FAKE_CF: p.root + '/fake-cf.json',
    CLERK_PUBLISHABLE_KEY: 'publishable-fixture'
  };
  await assert.rejects(p.run([], {env}), /Set both CLERK/);
  assert.equal(p.cf().dbs.length, 0);
  env.CLERK_SECRET_KEY = 'private-clerk-fixture';
  env.META_APP_SECRET = 'private-meta-fixture';
  await p.run([], {env});
  await p.run([], {env, fetchImpl: async () => ({status:303})});
  const cf = p.cf();
  assert.equal(cf.workers.botreply.secrets.CLERK_SECRET_KEY, env.CLERK_SECRET_KEY);
  assert.equal(cf.workers.botreply.secrets.META_APP_SECRET, env.META_APP_SECRET);
  assert.doesNotMatch(JSON.stringify([cf.calls, cf.deploys, p.logs]), /private-(clerk|meta)-fixture/);
});

test('upgrades a recorded single-owner release without replacing its Worker or database', async () => {
  const password='x'.repeat(36);
  const p=project({workers:{replylane:{secrets:{OWNER_PASSWORD:password}}},dbs:[{uuid:'old-db',name:'replylane'}]});
  const local=path.join(p.root,'.local');
  fs.mkdirSync(local);
  fs.writeFileSync(path.join(local,'owner-password'),password);
  fs.writeFileSync(path.join(local,'release.json'),JSON.stringify({
    version:1,accountId:'acct1',target:'workers.dev',origin:'https://replylane.owner-sub.workers.dev',databaseId:'old-db',worker:'replylane'
  }));
  await p.run([]);
  const cf=p.cf();
  assert.equal(cf.deploys[0].name,'replylane');
  assert.equal(cf.deploys[0].d1_databases[0].database_id,'old-db');
  assert.equal(cf.dbs.length,1);
  assert.deepEqual(Object.keys(cf.workers),['replylane']);
});
