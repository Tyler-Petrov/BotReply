// Integration tests for the built Worker. `pnpm test:integration` builds first.
// The Worker runs in Miniflare with a local in-memory D1. Every outbound fetch goes
// to the Graph API mock below, so no test reaches Meta or needs real credentials.
import {after, before, describe, test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {generateKeyPairSync, sign, createCipheriv, createDecipheriv, createHash, createHmac, randomBytes} from 'node:crypto';
import {runtimeConfig} from "../scripts/release.mjs";
import {writeFileSync,mkdtempSync, readFileSync, readdirSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {extname, join, normalize} from 'node:path';
import {Miniflare, convertV4MiniflareOptions} from 'miniflare';

const root = new URL('..', import.meta.url).pathname;
const base = JSON.parse(readFileSync(join(root, 'wrangler.json'), 'utf8'));
const ORIGIN = 'https://botreply.test';
const PASSWORD = 'test-owner-password-0123456789abcdef';
const CRON_SECRET = 'test-cron-secret-0123456789';
const IG = '17841400000000001';
const TOKEN = 'IGAAtest-long-lived-token-1';
const APP_SECRET = 'test-app-secret-abcdef';
const DAY = 86400000;

// Bundle exactly what `wrangler deploy` would upload.
const outdir = mkdtempSync(join(tmpdir(), 'botreply-it-'));
const wranglerConfig=runtimeConfig(base,{databaseId:'local',origin:ORIGIN});
const config=join(outdir,'wrangler.json');
const assetsDir=join(root,base.assets.directory);
// Wait for Worker background tasks in tests so replies can be inspected deterministically.
const wrapper=join(outdir,'entry.mjs');
writeFileSync(wrapper,`
import app from ${JSON.stringify(join(root,'worker.js'))};
export default {...app,async fetch(request,env,ctx){
  const tasks=[];
  const response=await app.fetch(request,env,{waitUntil(task){tasks.push(task);ctx.waitUntil(task)}});
  // Observe background failures separately from the HTTP status already returned to Meta.
  const results=await Promise.allSettled(tasks);
  if(results.some(r=>r.status==='rejected'))response.headers.set('x-test-worker-interrupted','true');
  return response;
}};
`);
writeFileSync(config,JSON.stringify({...wranglerConfig,main:wrapper,assets:{...wranglerConfig.assets,directory:assetsDir}}));
execFileSync(join(root, 'node_modules/.bin/wrangler'), ['deploy','--config',config,'--dry-run', '--outdir', outdir], {
  cwd: root, stdio: 'pipe',
  env: {...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true', CLOUDFLARE_API_TOKEN: ''}
});
const bundle = readdirSync(outdir).find(f => f.endsWith('.js'));
after(() => rmSync(outdir, {recursive: true, force: true}));


const types = {'.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.txt': 'text/plain', '.js': 'text/javascript', '.css': 'text/css'};
function serveAsset(request) {
  const path = normalize(decodeURIComponent(new URL(request.url).pathname)).replace(/^\/+/, '');
  if (path.startsWith('..')) return new Response(null, {status: 404});
  try {
    return new Response(readFileSync(join(assetsDir, path)), {headers: {'content-type': types[extname(path)] ?? 'application/octet-stream'}});
  } catch {
    return new Response(null, {status: 404});
  }
}

// Graph API mock. Accepts only the current token, like Meta does.
function graphMock() {
  const mock = {calls: [], token: TOKEN, override: undefined, sent: 0};
  mock.handle = async request => {
    const url = new URL(request.url);
    const text = request.method === 'POST' ? await request.text() : '';
    const call = {method: request.method, host: url.host, path: url.pathname, query: Object.fromEntries(url.searchParams),
      auth: request.headers.get('authorization'), body: text ? JSON.parse(text) : undefined};
    mock.calls.push(call);
    if (url.host === 'graph.facebook.com' && mock.unified) return mock.unified(call);
    if (url.host !== 'graph.instagram.com') return new Response('Blocked by test', {status: 599});
    const custom = mock.override?.(call);
    if (custom) return custom;
    const fail = code => Response.json({error: {code, message: 'mock'}}, {status: 400});
    if (call.path === '/refresh_access_token') {
      if (call.query.access_token !== mock.token) return fail(190);
      mock.token = 'IGAArefreshed-' + randomBytes(4).toString('hex');
      return Response.json({access_token: mock.token, token_type: 'bearer', expires_in: 5184000});
    }
    if (call.auth !== 'Bearer ' + mock.token) return fail(190);
    if (call.path === '/v27.0/me') return Response.json({user_id: IG, username: 'bloomroom'});
    if (call.path === `/v27.0/${IG}/subscribed_apps` && call.method === 'POST') return Response.json({success: true});
    if (call.path === `/v27.0/${IG}/messages` && call.method === 'POST')
      return Response.json({recipient_id: call.body.recipient.id, message_id: 'mid.' + ++mock.sent});
    return fail(100);
  };
  mock.messages = () => mock.calls.filter(c => c.path === `/v27.0/${IG}/messages`);
  mock.clear = () => { mock.calls.length = 0; mock.override = undefined; };
  return mock;
}

async function boot(bindings={}) {
  const graph = graphMock();
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: readFileSync(join(outdir, bundle), 'utf8'),
    compatibilityDate: wranglerConfig.compatibility_date, compatibilityFlags: wranglerConfig.compatibility_flags,
    bindings: {OWNER_PASSWORD: PASSWORD, APP_ORIGIN: ORIGIN, CRON_SECRET,...bindings},
    d1Databases: {DB: 'botreply-test-' + randomBytes(4).toString('hex')},
    serviceBindings: {ASSETS: serveAsset},
    outboundService: graph.handle
  }));
  const app = {mf, graph, cookie: '', revision: 0, sender: 9000000};
  app.clerk=!!bindings.CLERK_SECRET_KEY;
  app.fetch = (path, init = {}) => mf.dispatchFetch(ORIGIN + path, {redirect: 'manual', ...init});
  app.signIn = async (password = PASSWORD, origin = ORIGIN) => app.fetch('/signin', {
    method: 'POST', headers: {'content-type': 'application/x-www-form-urlencoded', accept: 'text/html', origin},
    body: new URLSearchParams({password})
  });
  app.manage = async (body, {cookie = app.cookie, origin = ORIGIN} = {}) => {
    const res = await app.fetch(app.page ? '/manage?channel=facebook' : '/manage', {method: 'POST',
      headers: {'content-type': 'application/json', ...(cookie && {cookie}), ...(origin && {origin})}, body: JSON.stringify(body)});
    const text = await res.text();
    const data = res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : undefined;
    if (res.ok && typeof data?.revision === 'number') app.revision = data.revision;
    return {status: res.status, data, text};
  };
  app.ok = async body => {
    const res = await app.manage(body);
    assert.equal(res.status, 200, `${body.action} failed: ${res.text}`);
    return res.data;
  };
  app.edit = (action, id = '', draft) => app.ok({action, id, revision: app.revision, ...(draft && {draft})});
  app.read = () => app.ok({action: 'read'});
  app.dm = (text, extra = {}) => ({
    sender: {id: String(extra.sender ?? ++app.sender)}, recipient: {id: IG}, timestamp: extra.timestamp ?? Date.now(),
    message: {mid: extra.mid ?? 'aWdfZAG-' + randomBytes(6).toString('hex'), text, ...extra.message}
  });
  app.webhook = async (messaging, {secret = APP_SECRET, signature, entryId = IG, raw} = {}) => {
    const body = raw ?? JSON.stringify({object: 'instagram', entry: [{id: entryId, time: Date.now(), messaging}]});
    const headers = {'content-type': 'application/json'};
    const sig = signature === undefined ? 'sha256=' + createHmac('sha256', secret).update(body).digest('hex') : signature;
    if (sig) headers['x-hub-signature-256'] = sig;
    return app.fetch(app.page && !app.clerk ? '/webhook?channel=facebook' : '/webhook', {method: 'POST', headers, body});
  };
  // Sends one signed DM and returns the Graph sends it caused.
  app.message = async (text, extra) => {
    const before = app.graph.messages().length;
    const event = app.dm(text, extra);
    const res = await app.webhook([event]);
    assert.equal(res.status, 200);
    return {event, sends: app.graph.messages().slice(before)};
  };
  app.connection = async () => {
    const db = await mf.getD1Database('DB');
    const row = await db.prepare("SELECT value FROM settings WHERE key='instagram'").first();
    return row && decrypt(row.value);
  };
  app.setConnection = async c => {
    const db = await mf.getD1Database('DB');
    await db.prepare("UPDATE settings SET value=? WHERE key='instagram'").bind(encrypt(c)).run();
  };
  return app;
}

// Mirrors the AES-GCM format in src/lib/server/instagram.ts so tests can move token timers.
const connectionKey = createHash('sha256').update('replylane:instagram:v1:' + PASSWORD).digest();
function decrypt(value) {
  const bytes = Buffer.from(value, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', connectionKey, bytes.subarray(0, 12));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString());
}
function encrypt(c) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', connectionKey, iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(c)), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}

function sessionCookie(res) {
  return res.headers.getSetCookie().map(c => c.split(';')[0]).filter(c => !/=(?:$|;)/.test(c)).join('; ');
}
async function signIn(app) {
  const res = await app.signIn();
  assert.ok([302, 303].includes(res.status), `sign-in returned ${res.status}`);
  app.cookie = sessionCookie(res);
  assert.ok(app.cookie, 'sign-in sets a session cookie');
  await app.read();
}
async function connect(app) {
  await signIn(app);
  const connected = await app.ok({action: 'connect', token: TOKEN, secret: APP_SECRET});
  const verify = connected.setup.verify;
  const challenge = await app.fetch(`/webhook?hub.mode=subscribe&hub.verify_token=${verify}&hub.challenge=1158201444`);
  assert.equal(challenge.status, 200);
  await app.ok({action: 'subscribe'});
  await app.webhook([app.dm('connection check')]);
  const ready=await app.read();
  assert.equal(ready.setup.ready, true);
  app.graph.clear();
  return ready;
}

const card = (title = 'Peonies', path = 'peonies') => ({
  title, subtitle: 'Fresh this week', imageUrl: '/florist/0.jpg',
  buttons: [{title: 'Order now', url: 'https://shop.bloomroom.test/' + path}]
});
const flow = overrides => ({name: 'Automation', trigger: 'keyword', keywords: '', match: 'contains', daily: true,
  skipStory: true, greeting: '', cards: [], ...overrides});
// Creates an automation, saves its draft and optionally goes live or test-only.
async function automation(app, overrides, publish = 'publish') {
  const created = await app.edit('create');
  const {id} = created.items.at(-1);
  await app.edit('save', id, flow(overrides));
  if (publish) await app.edit(publish, id);
  return id;
}
const greetingOf = send => send.body.message.text;
const events = async app => (await app.read()).report.events;

describe('owner sign-in', () => {
  let app;
  before(async () => { app = await boot(); });
  after(() => app.mf.dispose());

  test('rejects the wrong password without a session', async () => {
    const res = await app.signIn('not-the-owner-password-at-all');
    assert.equal(sessionCookie(res), '');
    const manage = await app.manage({action: 'read'}, {cookie: ''});
    assert.ok([401, 403, 303, 302].includes(manage.status), `unauthenticated /manage returned ${manage.status}`);
    assert.doesNotMatch(manage.text, /revision|florist/);
  });

  test('rejects a sign-in form posted from another site', async () => {
    const res = await app.signIn(PASSWORD, 'https://evil.test');
    assert.equal(res.status, 403);
    assert.equal(sessionCookie(res), '');
  });

  test('protects the dashboard until the owner signs in', async () => {
    const login = await app.fetch('/signin');
    assert.equal(login.headers.get('referrer-policy'),'same-origin');
    const anonymous = await app.fetch('/');
    assert.notEqual(anonymous.status, 200);
    assert.doesNotMatch(await anonymous.text(), /Bouquet showcase/);
    await signIn(app);
    const res = await app.fetch('/', {headers: {cookie: app.cookie}});
    assert.equal(res.status, 200);
    assert.match(await res.text(), /Bouquet showcase/);
  });

  test('requires a same-origin Origin header on /manage', async () => {
    assert.equal((await app.manage({action: 'read'}, {origin: ''})).status, 403);
    assert.equal((await app.manage({action: 'read'}, {origin: 'https://evil.test'})).status, 403);
    assert.equal((await app.manage({action: 'read'})).status, 200);
  });

  test('keeps webhook, link and media routes public', async () => {
    assert.equal((await app.fetch('/webhook?hub.mode=subscribe')).status, 403);
    assert.equal((await app.fetch('/go/' + 'a'.repeat(32))).status, 404);
    assert.equal((await app.fetch('/media/' + 'a'.repeat(48))).status, 404);
    assert.equal((await app.fetch('/refresh')).status, 401);
  });
});

describe('Instagram connection', () => {
  let app;
  before(async () => { app = await boot(); await signIn(app); });
  after(() => app.mf.dispose());

  test('refuses webhooks and live publishing before connecting', async () => {
    assert.equal((await app.webhook([app.dm('tulip')])).status, 403);
    assert.equal((await app.fetch('/webhook?hub.mode=subscribe&hub.verify_token=x&hub.challenge=1')).status, 403);
    const id = await automation(app, {keywords: 'tulip', greeting: 'Hi'}, null);
    assert.equal((await app.manage({action: 'publish', id, revision: app.revision})).status, 409);
    assert.equal(app.graph.calls.length, 0);
  });

  test('connects, verifies the callback and subscribes without exposing credentials', async () => {
    const res = await app.manage({action: 'connect', token: TOKEN, secret: APP_SECRET});
    assert.equal(res.status, 200, res.text);
    assert.equal(res.data.setup.username, 'bloomroom');
    assert.equal(res.data.setup.ready, false);
    assert.ok(!res.text.includes(TOKEN) && !res.text.includes(APP_SECRET), 'dashboard leaks a credential');
    assert.deepEqual(app.graph.calls.map(c => [c.method, c.path, c.query.fields, c.auth]),
      [['GET', '/v27.0/me', 'user_id,username', 'Bearer ' + TOKEN]]);
    const stored = await (await app.mf.getD1Database('DB')).prepare("SELECT value FROM settings WHERE key='instagram'").first();
    assert.ok(!stored.value.includes(TOKEN), 'token is stored in plain text');

    assert.equal((await app.manage({action: 'subscribe'})).status, 400, 'subscribes before the callback is verified');
    const {verify} = res.data.setup;
    assert.equal((await app.fetch('/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=42')).status, 403);
    const challenge = await app.fetch(`/webhook?hub.mode=subscribe&hub.verify_token=${verify}&hub.challenge=42`);
    assert.equal(challenge.status, 200);
    assert.equal(await challenge.text(), '42');
    assert.match(challenge.headers.get('content-type'), /^text\/plain/);

    const ready = await app.ok({action: 'subscribe'});
    assert.equal(ready.setup.ready, false);
    assert.equal((await app.webhook([app.dm('test')],{secret:'wrong secret'})).status,403);
    await app.webhook([app.dm('self',{sender:IG})]);
    await app.webhook([app.dm('before subscription',{timestamp:Date.now()-60000})]);
    assert.equal((await app.read()).setup.ready,false);
    assert.equal((await app.manage({action:'publish',id:'florist',revision:app.revision})).status,409);
    const check=app.dm('verify');
    await app.webhook([check]);
    assert.equal((await app.read()).setup.ready,true);
    const proofId=await automation(app,{keywords:'verify',greeting:'Never send to the setup message'});
    await app.webhook([check]);
    assert.equal(app.graph.messages().length,0);
    await app.edit('pause',proofId);
    assert.equal(ready.setup.verify, undefined);
    const sub = app.graph.calls.at(-1);
    assert.deepEqual([sub.method, sub.path, sub.query.subscribed_fields], ['POST', `/v27.0/${IG}/subscribed_apps`, 'messages,messaging_postbacks']);
    assert.ok(app.graph.calls.every(c => c.host === 'graph.instagram.com'));
  });

  test('refuses to connect a different Instagram account', async () => {
    app.graph.override = c => c.path === '/v27.0/me' ? Response.json({user_id: '17841499999999999', username: 'other'}) : undefined;
    assert.equal((await app.manage({action: 'connect', token: TOKEN, secret: APP_SECRET})).status, 409);
    assert.equal((await app.connection()).id, IG);
  });

  test('blocks going live with the sample bouquet links', async () => {
    const res = await app.manage({action: 'publish', id: 'florist', revision: app.revision});
    assert.equal(res.status, 400);
    assert.match(res.text, /sample bouquet links/);
  });
});

describe('webhook replies', () => {
  let app, tulips, roses, fallback;
  before(async () => {
    app = await boot();
    await connect(app);
    fallback = await automation(app, {name: 'Welcome', trigger: 'default', greeting: 'Welcome in!', skipStory: false});
    tulips = await automation(app, {name: 'Tulips', keywords: 'tulip', greeting: 'Tulips are in!', cards: [card('Blush Tulips', 'tulips')]});
    roses = await automation(app, {name: 'Roses', keywords: 'rose, tulip', match: 'word', greeting: 'Roses!', skipStory: false});
  });
  after(() => app.mf.dispose());

  test('rejects missing and wrong signatures and malformed bodies', async () => {
    assert.equal((await app.webhook([app.dm('tulip')], {signature: ''})).status, 403);
    assert.equal((await app.webhook([app.dm('tulip')], {secret: 'some-other-secret'})).status, 403);
    assert.equal((await app.webhook([app.dm('tulip')], {signature: 'sha256=' + '0'.repeat(64)})).status, 403);
    assert.equal((await app.webhook([], {raw: '{not json'})).status, 400);
    assert.equal((await app.webhook([], {raw: JSON.stringify({object: 'page', entry: []})})).status, 400);
    assert.equal(app.graph.messages().length, 0);
  });

  test('sends the greeting, then the gallery with tracked links', async () => {
    const {event, sends} = await app.message('Do you have TULIPS today?');
    assert.equal(sends.length, 2);
    assert.deepEqual(sends[0].body, {recipient: {id: event.sender.id}, message: {text: 'Tulips are in!'}});
    assert.equal(sends[0].auth, 'Bearer ' + TOKEN);
    const {recipient, message} = sends[1].body;
    assert.deepEqual(recipient, {id: event.sender.id});
    assert.equal(message.attachment.payload.template_type, 'generic');
    const [element] = message.attachment.payload.elements;
    assert.equal(element.image_url, ORIGIN + '/florist/0.jpg');
    assert.equal(element.buttons[0].type, 'web_url');
    assert.match(element.buttons[0].url, new RegExp(`^${ORIGIN}/go/[a-f0-9]{32}$`));
    const [latest] = await events(app);
    assert.deepEqual([latest.id, latest.state], [tulips, 'sent']);
  });

  test('ignores echoes, own messages, deletions and other accounts', async () => {
    const ignored = [
      app.dm('tulip', {message: {is_echo: true}}),
      app.dm('tulip', {sender: IG}),
      app.dm('tulip', {message: {is_deleted: true}}),
      app.dm('tulip', {message: {is_unsupported: true}}),
      {...app.dm('tulip'), recipient: {id: '17841400000000999'}}
    ];
    assert.equal((await app.webhook(ignored)).status, 200);
    assert.equal((await app.webhook([app.dm('tulip')], {entryId: '17841400000000999'})).status, 200);
    assert.equal(app.graph.messages().length, 2, 'only the earlier reply was sent');
  });

  test('replies once to a redelivered message', async () => {
    const event = app.dm('tulip');
    const before = app.graph.messages().length;
    await app.webhook([event]);
    await app.webhook([event]);
    await app.webhook([{...event, timestamp: event.timestamp + 1}]);
    assert.equal(app.graph.messages().length - before, 2);
  });

  test('replies once per person per day, separately for each person', async () => {
    const sender = ++app.sender;
    assert.equal((await app.message('tulip', {sender})).sends.length, 2);
    assert.equal((await app.message('tulip please', {sender})).sends.length, 0);
    assert.equal((await app.message('tulip', {sender: ++app.sender})).sends.length, 2);
  });

  test('ignores messages outside the 24-hour window', async () => {
    assert.equal((await app.message('tulip', {timestamp: Date.now() - DAY - 60000})).sends.length, 0);
    assert.equal((await app.message('tulip', {timestamp: Date.now() + 5 * 60000})).sends.length, 0);
  });

  test('skips story replies when the automation says so', async () => {
    const story = {message: {reply_to: {story: {id: '1801', url: 'https://lookaside.test/story'}}}};
    const {sends} = await app.message('tulip', story);
    assert.deepEqual(sends.map(greetingOf), ['Roses!'], 'Tulips skips stories, Roses handles them');
    const {sends: fallbackSends} = await app.message('lovely story', story);
    assert.deepEqual(fallbackSends.map(greetingOf), ['Welcome in!']);
  });

  test('uses the first matching keyword automation, then the default reply', async () => {
    assert.deepEqual((await app.message('one rose please')).sends.map(greetingOf), ['Roses!']);
    assert.deepEqual((await app.message('roses please')).sends.map(greetingOf), ['Welcome in!'], 'whole-word match');
    await app.edit('down', tulips);
    assert.deepEqual((await app.message('tulip')).sends.map(greetingOf), ['Roses!'], 'Roses now ranks first');
    await app.edit('up', tulips);
    assert.equal((await app.message('tulip')).sends[0].body.message.text, 'Tulips are in!');
  });

  test('sends the published version until the draft is published', async () => {
    const draft = flow({name: 'Roses', keywords: 'rose, tulip', match: 'word', greeting: 'Roses v2!', skipStory: false});
    const saved = await app.edit('save', roses, draft);
    assert.equal(saved.items.find(a => a.id === roses).published.greeting, 'Roses!');
    assert.deepEqual((await app.message('rose')).sends.map(greetingOf), ['Roses!']);
    await app.edit('publish', roses);
    assert.deepEqual((await app.message('rose')).sends.map(greetingOf), ['Roses v2!']);
  });

  test('stops replying when paused and allows only one default reply', async () => {
    await app.edit('pause', roses);
    assert.deepEqual((await app.message('rose')).sends.map(greetingOf), ['Welcome in!']);
    assert.equal((await app.manage({action: 'remove', id: tulips, revision: app.revision})).status, 409, 'removes a live automation');
    const second = await automation(app, {name: 'Second default', trigger: 'default', greeting: 'Hello'}, null);
    assert.equal((await app.manage({action: 'publish', id: second, revision: app.revision})).status, 409);
    await app.edit('pause', fallback);
    assert.equal((await app.message('hello there')).sends.length, 0);
    await app.edit('publish', fallback);
  });

  test('a test-only default can coexist with a live default',async()=>{
    const id=await automation(app,{trigger:'default',greeting:'Test default'},'simulate');
    await app.edit('publish',fallback);
    const check=live=>app.ok({action:'test',text:'hello',person:'Sam',story:false,drafts:false,live});
    assert.equal((await check(false)).flow.greeting,'Test default');
    assert.equal((await check(true)).flow.greeting,'Welcome in!');
    await app.ok({action:'reset'});
    assert.deepEqual((await app.message('hello again')).sends.map(greetingOf),['Welcome in!']);
    await app.edit('pause',id);
  });

  test('requires a greeting within the UTF-8 byte limit',async()=>{
    const id=await automation(app,{keywords:'greeting',greeting:'👋'.repeat(251)},null);
    assert.equal((await app.manage({action:'publish',id,revision:app.revision})).status,400);
    assert.equal((await app.manage({action:'test',text:'greeting',person:'Sam',story:false,drafts:true})).status,400);
    await app.edit('save',id,flow({keywords:'greeting',greeting:'👋'.repeat(250)}));
    await app.edit('publish',id);
    assert.equal((await app.message('greeting')).sends.length,1);
  });

  test('D1 must accept the work before Meta receives a successful response',async()=>{
    const db=await app.mf.getD1Database('DB');
    const event=app.dm('tulip');
    await db.exec("CREATE TRIGGER reject_job BEFORE INSERT ON events BEGIN SELECT RAISE(ABORT,'test failure'); END;");
    const before=app.graph.messages().length;
    try {assert.ok((await app.webhook([event])).status>=500)} finally {await db.exec('DROP TRIGGER reject_job')}
    assert.equal(app.graph.messages().length,before);
    await app.webhook([event]);
    assert.equal(app.graph.messages().length,before+2);
  });

  test('a scheduled retry can deliver an interrupted job without retaining DM text',async()=>{
    const db=await app.mf.getD1Database('DB');
    const event=app.dm('tulip private order');
    const before=app.graph.messages().length;
    await db.exec("CREATE TRIGGER hold_job AFTER INSERT ON jobs BEGIN UPDATE jobs SET available=9999999999999 WHERE mid=NEW.mid; END;");
    await app.webhook([event]);
    assert.equal(app.graph.messages().length,before);
    const job=await db.prepare('SELECT * FROM jobs').first();
    assert.ok(job);
    assert.ok(!JSON.stringify(job).includes('private order'));
    assert.notEqual(job.recipient,event.sender.id);
    await db.exec('DROP TRIGGER hold_job');
    await db.exec("UPDATE jobs SET available=0");
    const retry=()=>app.fetch('/refresh',{headers:{authorization:'Bearer '+CRON_SECRET}});
    assert.equal((await retry()).status,200);
    await retry();
    await app.webhook([event]);
    assert.equal(app.graph.messages().length,before+2);
    assert.equal(await db.prepare('SELECT * FROM jobs').first(),null);
  });

  test('a redelivered interrupted reply resumes at the unconfirmed gallery',async()=>{
    const {event}=await app.message('tulip');
    const db=await app.mf.getD1Database('DB');
    const key=createHmac('sha256',APP_SECRET).update(event.message.mid).digest('hex');
    await db.prepare("UPDATE events SET state='greeted',at=at-61000 WHERE mid=?").bind(key).run();
    const before=app.graph.messages().length;
    await app.webhook([event]);
    await app.webhook([event]);
    const sends=app.graph.messages().slice(before);
    assert.equal(sends.length,1);
    assert.ok(sends[0].body.message.attachment);
  });

  test('rejects stale revisions', async () => {
    const res = await app.manage({action: 'pause', id: tulips, revision: app.revision - 1});
    assert.equal(res.status, 409);
    assert.equal((await app.read()).items.find(a => a.id === tulips).active, true);
  });

  test('counts gallery link clicks and redirects to the saved URL', async () => {
    const {sends} = await app.message('tulip');
    const link = new URL(sends[1].body.message.attachment.payload.elements[0].buttons[0].url);
    const head = await app.fetch(link.pathname, {method: 'HEAD'});
    assert.equal(head.status, 302);
    for (let i = 0; i < 2; i++) {
      const res = await app.fetch(link.pathname);
      assert.equal(res.status, 302);
      assert.equal(res.headers.get('location'), 'https://shop.bloomroom.test/tulips');
    }
    const {links} = (await app.read()).report;
    assert.deepEqual(links.map(l => [l.id, l.label, l.clicks]), [[tulips, 'Blush Tulips · Order now', 2]]);
  });

  test('keeps test conversations out of Instagram and live history', async () => {
    const orchids = await automation(app, {name: 'Orchids', keywords: 'orchid', greeting: 'Orchids!'}, 'simulate');
    const historyBefore = (await events(app)).length;
    app.graph.clear();
    const test = body => app.ok({action: 'test', story: false, person: 'Alex', drafts: false, ...body});
    assert.equal((await test({text: 'orchid'})).flow.name, 'Orchids');
    assert.match((await test({text: 'orchid'})).reason, /already replied/);
    assert.equal((await test({text: 'orchid', person: 'Sam'})).flow.name, 'Orchids');
    assert.equal((await test({text: 'tulip', drafts: true})).flow.name, 'Tulips');
    await app.ok({action: 'reset'});
    assert.equal((await test({text: 'orchid'})).flow.name, 'Orchids');
    assert.equal(app.graph.calls.length, 0, 'test messages reached Instagram');
    assert.equal((await app.message('orchid')).sends.map(greetingOf)[0], 'Welcome in!', 'test-only automation answered a real DM');
    assert.equal((await events(app)).filter(e => e.id === orchids).length, 0);
    assert.equal((await events(app)).length, historyBefore + 1);
  });

  test('uploads JPEG media and serves it in galleries', async () => {
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(64), Buffer.from([0xff, 0xd9])]);
    const upload = body => app.fetch('/manage', {method: 'POST', body,
      headers: {'content-type': 'image/jpeg', cookie: app.cookie, origin: ORIGIN}});
    assert.equal((await upload(Buffer.from('not a jpeg'))).status, 400);
    assert.notEqual((await app.fetch('/manage', {method: 'POST', body: jpeg, headers: {'content-type': 'image/jpeg', origin: ORIGIN}})).status, 200);
    const res = await upload(jpeg);
    assert.equal(res.status, 200);
    const {url} = await res.json();
    assert.match(url, /^\/media\/[a-f0-9]{48}$/);
    const media = await app.fetch(url);
    assert.equal(media.status, 200);
    assert.equal(media.headers.get('content-type'), 'image/jpeg');
    assert.match(media.headers.get('cache-control'), /immutable/);
    assert.match(media.headers.get('content-security-policy'), /sandbox/);
    assert.deepEqual(Buffer.from(await media.arrayBuffer()), jpeg);

    await automation(app, {name: 'Lilies', keywords: 'lily', cards: [{...card('Lilies', 'lilies'), imageUrl: url}]});
    const {sends} = await app.message('lily');
    assert.equal(sends.length, 1, 'no greeting, gallery only');
    assert.equal(sends[0].body.message.attachment.payload.elements[0].image_url, ORIGIN + url);
  });

  test('records partial and failed deliveries', async () => {
    app.graph.override = c => c.body?.message?.attachment ? Response.json({error: {code: 100}}, {status: 400}) : undefined;
    assert.equal((await app.message('tulip')).sends.length, 2);
    let [latest] = await events(app);
    assert.equal(latest.state, 'partial');
    assert.match(latest.detail, /^Only the greeting was confirmed\. Instagram error 100\./);

    app.graph.override = c => c.body ? Response.json({recipient_id: '1'}) : undefined;
    await app.message('rose');
    [latest] = await events(app);
    assert.deepEqual([latest.state, latest.detail], ['failed', 'No message ID returned. Delivery is unconfirmed.']);

    app.graph.override = c => c.body ? new Response('<html>Bad gateway</html>', {status: 502}) : undefined;
    await app.message('rose');
    [latest] = await events(app);
    assert.deepEqual([latest.state, latest.detail], ['failed', 'Instagram error 502. Check your Meta app and permissions.']);
    app.graph.override = undefined;

    const totals = (await app.read()).report.totals.find(t => t.id === tulips);
    assert.ok(totals.failed >= 1 && totals.sent >= 1);
  });

  test('does not resend an attempted part if its confirmation write fails', async()=>{
    const db=await app.mf.getD1Database('DB');
    for (const [message,part,count] of [['hello','greeting',1], ['tulip','gallery',2]]) {
      const event=app.dm(message);
      const before=app.graph.messages().length;
      await db.exec("CREATE TRIGGER lose_confirmation BEFORE UPDATE ON events WHEN NEW.state='sent' BEGIN SELECT RAISE(ABORT,'interrupted'); END;");
      try {
        const res=await app.webhook([event]);
        assert.equal(res.status,200);
        assert.equal(res.headers.get('x-test-worker-interrupted'),'true');
      } finally {await db.exec('DROP TRIGGER lose_confirmation')}
      assert.equal(app.graph.messages().length,before+count);
      await db.exec('UPDATE jobs SET available=0');
      await app.fetch('/refresh',{headers:{authorization:'Bearer '+CRON_SECRET}});
      await app.webhook([event]);
      assert.equal(app.graph.messages().length,before+count,'replayed '+part);
      const [latest]=await events(app);
      assert.equal(latest.state,'unconfirmed');
      assert.ok(latest.detail.includes(part));
      assert.equal(await db.prepare('SELECT * FROM jobs').first(),null);
    }
  });

  test('a pre-upgrade verification message stays silent',async()=>{
    const db=await app.mf.getD1Database('DB');
    const mid='legacy-proof';
    const hash=createHmac('sha256',APP_SECRET).update(mid).digest('hex');
    await db.prepare('INSERT INTO settings VALUES(?,?)').bind('proof/'+hash,String(Date.now())).run();
    assert.equal((await app.message('hello',{mid})).sends.length,0);
  });

  test('a replaced lease prevents stale confirmation and cleanup',async()=>{
    const db=await app.mf.getD1Database('DB');
    try{
      for(const text of ['hello','tulip']){
        app.graph.override=async()=>{
          await db.exec('UPDATE jobs SET available=available+1000');
          return Response.json({message_id:'confirmed-after-reclaim'});
        };
        assert.equal((await app.message(text)).sends.length,1);
        assert.equal((await events(app))[0].state,'unconfirmed');
        assert.equal(await db.prepare('SELECT COUNT(*) n FROM jobs').first('n'),1);
        await db.exec('DELETE FROM jobs');
      }
    }finally{app.graph.override=undefined;await db.exec('DELETE FROM jobs')}
  });

  test('stops the batch after an invalid token and resumes other queued replies on reconnect',async()=>{
    const db=await app.mf.getD1Database('DB');
    const before=app.graph.messages().length;
    app.graph.override=c=>c.body?Response.json({error:{code:190}},{status:401}):undefined;
    await app.webhook([app.dm('first'),app.dm('second')]);
    app.graph.override=undefined;
    assert.equal(app.graph.messages().length,before+1);
    assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM jobs').first()).n,1);
    await connect(app);
    await app.fetch('/refresh',{headers:{authorization:'Bearer '+CRON_SECRET}});
    assert.equal(app.graph.messages().length,1);
    assert.equal(await db.prepare('SELECT * FROM jobs').first(),null);
  });

  test('takes the account offline after an invalid token error', async () => {
    app.graph.override = c => c.body ? Response.json({error: {code: 190}}, {status: 401}) : undefined;
    await app.message('rose');
    app.graph.override = undefined;
    const {setup} = await app.read();
    assert.equal(setup.ready, false);
    assert.match(setup.problem, /Instagram error 190/);
    assert.equal((await app.message('rose')).sends.length, 0);
  });
});

describe('token refresh', () => {
  let app;
  before(async () => {
    app = await boot();
    await connect(app);
    await automation(app, {name: 'Any', trigger: 'default', greeting: 'Hi!'});
  });
  after(() => app.mf.dispose());
  const refresh = (secret = CRON_SECRET) => app.fetch('/refresh', {headers: {authorization: 'Bearer ' + secret}});
  const due = async () => app.setConnection({...await app.connection(), nextRefresh: Date.now() - 1000});

  test('requires the cron secret', async () => {
    assert.equal((await app.fetch('/refresh')).status, 401);
    assert.equal((await refresh('wrong-secret')).status, 401);
    assert.equal((await refresh()).status, 200);
    assert.equal(app.graph.calls.length, 0, 'refreshed a token that was not due');
  });

  test('refreshes a due token and replies with the new one', async () => {
    await due();
    assert.equal((await refresh()).status, 200);
    const call = app.graph.calls.at(-1);
    assert.deepEqual([call.path, call.query.grant_type, call.query.access_token], ['/refresh_access_token', 'ig_refresh_token', TOKEN]);
    const c = await app.connection();
    assert.equal(c.token, app.graph.token);
    assert.ok(c.expires > Date.now() + 59 * DAY && c.nextRefresh > Date.now());
    const {sends} = await app.message('hello');
    assert.equal(sends[0].auth, 'Bearer ' + app.graph.token);
  });

  test('a refresh during enqueue asks Meta to retry and then delivers only once',async()=>{
    const db=await app.mf.getD1Database('DB');
    const fresh=encrypt({...await app.connection(),nextRefresh:Date.now()+DAY});
    await db.exec("CREATE TRIGGER rotate BEFORE INSERT ON settings WHEN NEW.key='lastWebhook/owner' BEGIN UPDATE settings SET value='"+fresh+"' WHERE key='instagram'; END;");
    const event=app.dm('overlap');
    const before=app.graph.messages().length;
    try{
      assert.equal((await app.webhook([event])).status,503);
      assert.equal(app.graph.messages().length,before);
    } finally {await db.exec('DROP TRIGGER rotate')}
    assert.equal((await app.webhook([event])).status,200);
    await app.webhook([event]);
    assert.equal(app.graph.messages().length,before+1);
  });

  test('a host change requires explicit reconnection and a new verification',async()=>{
    const c=await app.connection();
    try{
      await app.setConnection({...c,host:'https://former-host.test'});
      assert.equal((await app.read()).setup.ready,false);
      const result=await app.manage({action:'connect',token:app.graph.token,secret:APP_SECRET});
      assert.equal(result.status,200);
      assert.equal(result.data.setup.ready,false);
      assert.ok(result.data.setup.verify);
      assert.equal((await app.connection()).host,ORIGIN);
    }finally{await app.setConnection(c)}
  });

  test('a late owner refresh cannot overwrite a newer connection', async()=>{
    const c=await app.connection();
    await due();
    try{
      app.graph.override=async call=>{
        if(call.path!=='/refresh_access_token')return;
        await app.setConnection({...c,token:'reconnected-owner'});
        return Response.json({error:{code:190}},{status:400});
      };
      await refresh();
      assert.equal((await app.connection()).token,'reconnected-owner');
    } finally {app.graph.override=undefined;await app.setConnection(c)}
  });
  test('delivers immediately after an incoming webhook refreshes the owner token',async()=>{
    await due();
    const {sends}=await app.message('fresh credentials');
    assert.equal(sends[0]?.auth,'Bearer '+app.graph.token);
  });

  test('forgets who sent messages after 24 hours', async () => {
    const db = await app.mf.getD1Database('DB');
    await db.prepare('UPDATE events SET at=at-?').bind(DAY + 1000).run();
    await refresh();
    const {n} = await db.prepare('SELECT COUNT(*) AS n FROM events WHERE person IS NOT NULL').first();
    assert.equal(n, 0);
  });

  test('runs the refresh from the deployed cron trigger', async () => {
    assert.ok(wranglerConfig.triggers?.crons?.length, 'wrangler.json has no cron trigger');
    const scheduled = async () => (await (await app.mf.getWorker()).scheduled({cron: wranglerConfig.triggers.crons[0], scheduledTime: new Date()})).outcome;
    await due();
    const before = app.graph.token;
    assert.equal(await scheduled(), 'ok');
    assert.notEqual(app.graph.token, before, 'the cron run did not refresh the token');
    assert.equal((await app.connection()).token, app.graph.token);
    await due();
    app.graph.override = c => c.path === '/refresh_access_token' ? Response.json({error: {code: 190}}, {status: 400}) : undefined;
    assert.equal(await scheduled(), 'exception', 'a failed refresh should fail the cron run');
    app.graph.override = undefined;
  });

  test('reports a failed refresh and stops replying', async () => {
    await due();
    app.graph.override = c => c.path === '/refresh_access_token' ? Response.json({error: {code: 190}}, {status: 400}) : undefined;
    assert.equal((await refresh()).status, 503);
    app.graph.override = undefined;
    const {setup} = await app.read();
    assert.match(setup.problem, /Instagram error 190/);
    assert.equal(setup.ready, false);
    assert.equal((await app.message('hello')).sends.length, 0);
  });
});

// Deliberately collide Page, sender and message IDs with the Instagram fixtures.
function pageGraph({path,query,method,auth,body}) {
  if(auth==='Bearer page-only-token'){
    if(path==='/v27.0/me' && query.fields==='id,name,category')
      return Response.json({id:IG,name:'Blossom Store',category:'Florist'});
    if(method==='POST' && path==='/v27.0/'+IG+'/subscribed_apps' && query.subscribed_fields==='messages,messaging_postbacks')
      return Response.json({success:true});
    if(method==='POST' && path==='/v27.0/'+IG+'/messages' && body.messaging_type==='RESPONSE')
      return Response.json({message_id:'page-accepted'});
  }
  return Response.json({error:{code:100}},{status:400});
}
function pageEvent(app,msg,options={}) {
  return app.webhook([],{raw:JSON.stringify({object:'page',entry:[{id:IG,messaging:[msg]}]}),...options});
}
test('self-hosted Messenger verifies the Page webhook separately and sends with a Page token',async()=>{
  const app=await boot();
  try{
    await signIn(app);
    app.page=true;
    app.graph.unified=pageGraph;
    const workspace=await app.read();
    const connected=await app.ok({action:'connect',token:'page-only-token',secret:APP_SECRET});
    const challenge='/webhook?hub.mode=subscribe&hub.challenge=234&hub.verify_token='+connected.setup.verify;
    assert.equal((await app.fetch(challenge)).status,403);
    assert.equal((await app.fetch(challenge+'&channel=facebook')).status,200);
    await app.ok({action:'subscribe'});
    await pageEvent(app,app.dm('proof'));
    assert.equal((await app.read()).setup.ready,true);
    await automation(app,{trigger:'default',greeting:'Page greeting'});
    await pageEvent(app,app.dm('hello'));
    assert.equal(greetingOf(app.graph.messages()[0]),'Page greeting');
    app.page=false;
    const ig=await app.read();
    assert.notEqual(workspace.items[0].id,ig.items[0].id);
    assert.equal(ig.setup.ready,false);
    assert.equal(ig.report.events.length,0);
  }finally{await app.mf.dispose()}
});

describe('Clerk workspaces and Meta Unified Login',()=>{
  const issuer='https://clerk.botreply.test';
  const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
  const encode=data=>Buffer.from(JSON.stringify(data)).toString('base64url');
  function cookie(name,extra={}) {
    const now=Math.floor(Date.now()/1000);
    const header=encode({typ:'JWT',alg:'RS256',kid:'fixture',cat:'cl_B7d4PD111AAA'});
    const claims=encode({iss:issuer,azp:ORIGIN,sub:'user_'+name,sid:'sess_'+name,iat:now,exp:now+60,nbf:now-5,v:2,sts:'active',...extra});
    const jwt=header+'.'+claims;
    return '__client_uat='+now+'; __session='+jwt+'.'+sign('sha256',Buffer.from(jwt),privateKey).toString('base64url');
  }
  const other='17841400000000002';
  let app;
  before(async()=>{
    app=await boot({
      CLERK_PUBLISHABLE_KEY:'pk_live_'+Buffer.from('clerk.botreply.test$').toString('base64url'),
      CLERK_SECRET_KEY:'sk_live_fixture',
      CLERK_JWT_KEY:publicKey.export({format:'pem',type:'spki'}),
      META_APP_ID:'123456',META_CONFIG_ID:'654321',META_FACEBOOK_CONFIG_ID:'555555',META_APP_SECRET:APP_SECRET,META_VERIFY_TOKEN:'verify-fixture'
    });
    app.graph.unified=call=>{
      const {path,auth,query}=call;
      if (query.grant_type==='fb_exchange_token' && query.fb_exchange_token==='page-user')
        return Response.json({access_token:'extended-user'});
      if (query.code==='page' && query.redirect_uri===ORIGIN+'/facebook/callback')
        return Response.json({access_token:'page-user'});
      if (path==='/v27.0/me/accounts' && auth==='Bearer extended-user' && query.fields==='id,name,access_token')
        return Response.json({data:[{id:IG,name:'Blossom Store',access_token:'page-only-token'}]});
      if (auth==='Bearer page-only-token')return pageGraph(call);
      if(path==='/v27.0/oauth/access_token' && query.client_id==='123456' && query.client_secret===APP_SECRET)
        return Response.json({access_token:'unified-'+query.code});
      const code=auth?.split('unified-').at(-1);
      const id=code==='second'?other:IG;
      if(path==='/v27.0/me' && query.fields==='client_business_id') return Response.json({client_business_id:'999'});
      if(path==='/v27.0/me/assigned_instagram_accounts' && query.fields==='id,username')
        return Response.json({data:code==='multiple'?[{id:IG},{id:other}]:[{id,username:'florist'+code}]});
      if(path.endsWith('/subscribed_apps') && code==='fail-subscribe')return Response.json({success:false});
      if(path==='/v27.0/'+id+'/subscribed_apps' && query.subscribed_fields==='messages,messaging_postbacks')return Response.json({success:true});
      if(path==='/v27.0/'+id+'/messages')return Response.json({message_id:'mock-message'});
      return Response.json({error:{code:100}},{status:400});
    };
  });
  after(()=>app.mf.dispose());
  const read=async user=>{
    app.cookie=cookie(user);
    return app.read();
  };
  async function start(user,channel='instagram'){
    const r=await app.fetch('/'+channel+'/start',{method:'POST',headers:{cookie:cookie(user),origin:ORIGIN}});
    assert.equal(r.status,303);
    const url=new URL(r.headers.get('location'));
    assert.equal(url.origin,'https://www.facebook.com');
    assert.equal(url.searchParams.get('config_id'),channel==='instagram'?'654321':'555555');
    assert.equal(url.searchParams.get('redirect_uri'),ORIGIN+'/'+channel+'/callback');
    assert.equal(url.searchParams.has('client_secret'),false);
    const state=url.searchParams.get('state');
    const stateCookie=sessionCookie(r);
    return async (as,code,route=channel)=>{
      const r=await app.fetch('/'+route+'/callback?code='+code+'&state='+state,{headers:{cookie:cookie(as)+'; '+stateCookie}});
      return r.headers.get('location');
    };
  }
  test('requires Clerk even with an owner password, rejects forged sessions and wrong issuers',async()=>{
    assert.equal((await app.signIn()).status,405);
    for(const token of ['',cookie('x',{azp:'https://example.com'}),cookie('x',{iss:'https://clerk.example.com'}),cookie('x')+'forged']){
      const result=await app.manage({action:'read'},{cookie:token});
      assert.equal(result.status,401);
    }
    const a=await read('first');
    assert.equal(a.setup.multi,true);
    assert.doesNotMatch(JSON.stringify(a),/sk_live_|test-app-secret|verify-fixture/);
    assert.equal((await app.manage({action:'connect',token:TOKEN,secret:APP_SECRET})).status,403);
  });
  test('isolates drafts, uploaded images, revision checks and test inboxes',async()=>{
    const a=await read('first');
    const x=a.items[0];
    const jpeg=Uint8Array.from([255,216,255,0,255,217]);
    const res=await app.fetch('/manage',{method:'POST',headers:{cookie:app.cookie,'content-type':'image/jpeg',origin:ORIGIN},body:jpeg});
    const {url}=await res.json();
    x.draft.cards[0].imageUrl=url;
    x.draft.greeting='First private draft';
    await app.edit('save',x.id,x.draft);
    const sim={action:'test',story:false,person:'Alex',text:'hi',drafts:true};
    assert.ok((await app.ok(sim)).flow);
    const b=await read('second');
    assert.notEqual(b.items[0].id,x.id);
    assert.equal(b.revision,0);
    assert.doesNotMatch(JSON.stringify(b),/First private draft/);
    assert.equal((await app.manage({action:'save',id:x.id,revision:0,draft:x.draft})).status,404);
    assert.equal((await app.manage({action:'save',id:b.items[0].id,revision:0,draft:x.draft})).status,400);
    await app.ok({action:'reset'});
    await read('first');
    assert.match((await app.ok(sim)).reason,/already replied/);
  });
  test('a rejected subscription never reserves the account',async()=>{
    assert.match(await (await start('first'))('first','fail-subscribe'),/failed/);
    const result=await read('first');
    assert.equal(result.setup.username,undefined);
  });
  test('binds OAuth to a single browser and Clerk user and rejects replay and multiple accounts',async()=>{
    const complete=await start('first');
    assert.match(await complete('second','first'),/expired/);
    assert.match(await complete('first','multiple'),/selection/);
    assert.match(await complete('first','first'),/expired/);
    assert.match(await (await start('first'))('first','first'),/verify/);
    assert.match(await (await start('second'))('second','first'),/conflict/);
    assert.match(await (await start('second'))('second','second'),/verify/);
    const a=await read('first');
    assert.equal(a.setup.ready,false);
    assert.equal(a.setup.username,'floristfirst');
    assert.doesNotMatch(JSON.stringify(a),/unified-first/);
    const db=await app.mf.getD1Database('DB');
    const rows=await db.prepare('SELECT config FROM members').all();
    assert.doesNotMatch(JSON.stringify(rows.results),/unified-|test-app-secret/);
  });
  test('routes signed multi-account batches, confirmations, links and activity to their owners',async()=>{
    const batch=async mid=>{
      const entry=[IG,other].map((id,i)=>({id,messaging:[{...app.dm('hello',{mid,sender:777}),recipient:{id}}]}));
      const r=await app.webhook([],{raw:JSON.stringify({object:'instagram',entry})});
      assert.equal(r.status,200);
    };
    await batch('proof');
    for(const name of ['first','second']){
      const a=await read(name);
      assert.equal(a.setup.ready,true);
      await automation(app,{trigger:'default',greeting:name,cards:[card()]});
    }
    app.graph.clear();
    await batch('proof');
    assert.equal(app.graph.calls.length,0);
    await batch('same-mid');
    await batch('same-mid');
    const calls=app.graph.calls.filter(c=>c.path.endsWith('/messages'));
    assert.equal(calls.length,4);
    const urls=[];
    for(const [name,id] of [['first',IG],['second',other]]){
      const sends=calls.filter(c=>c.path==='/v27.0/'+id+'/messages');
      assert.equal(sends[0].auth,'Bearer unified-'+name);
      assert.equal(greetingOf(sends[0]),name);
      urls.push(new URL(sends[1].body.message.attachment.payload.elements[0].buttons[0].url).pathname);
      assert.equal((await read(name)).report.events.length,1);
    }
    assert.notEqual(urls[0],urls[1]);
    await app.fetch(urls[0]);
    assert.equal((await read('first')).report.links[0].clicks,1);
    assert.equal((await read('second')).report.links.length,0);
  });
  test('binds Page authorization to the correct inbox and requires a signed proof before publishing',async()=>{
    const complete=await start('first','facebook');
    assert.match(await complete('first','page','instagram'),/expired/);
    assert.equal(await complete('first','page'),'/?channel=facebook&facebook=verify');
    assert.match(await (await start('second','facebook'))('second','page'),/conflict/);
    const ig=await read('first');
    app.page=true;
    try{
      const fb=await read('first');
      assert.equal(fb.setup.facebook,true);
      assert.equal(fb.setup.username,'Blossom Store');
      assert.notEqual(fb.items[0].id,ig.items[0].id);
      assert.doesNotMatch(JSON.stringify(fb),/page-only-token|extended-user|page-user|floristfirst/);
      assert.equal((await app.manage({action:'publish',id:fb.items[0].id,revision:fb.revision})).status,409);
      const proof=app.dm('proof',{mid:'proof'});
      assert.equal((await pageEvent(app,proof,{secret:'wrong'})).status,403);
      assert.equal((await app.read()).setup.ready,false);
      await pageEvent(app,proof);
      assert.equal((await app.read()).setup.ready,true);
    }finally{app.page=false}
  });
  test('Messenger uses only the Page token, suppresses duplicates, tracks clicks and pauses independently',async()=>{
    app.page=true;
    try{
      await read('first');
      const id=await automation(app,{trigger:'default',greeting:'Page only',cards:[card()]});
      app.graph.clear();
      const m=app.dm('hello',{mid:'same-mid',sender:777});
      await pageEvent(app,app.dm('echo',{message:{is_echo:true}}));
      await pageEvent(app,app.dm('stale',{timestamp:Date.now()-DAY}));
      await pageEvent(app,m);
      await pageEvent(app,m);
      await pageEvent(app,app.dm('repeat',{sender:777}));
      const calls=app.graph.messages();
      assert.equal(calls.length,2);
      for(const c of calls){
        assert.equal(c.body.messaging_type,'RESPONSE');
        assert.equal(c.auth,'Bearer page-only-token');
        assert.equal(c.body.recipient.id,'777');
      }
      assert.equal(greetingOf(calls[0]),'Page only');
      const gallery=calls[1].body.message.attachment.payload;
      assert.equal(gallery.template_type,'generic');
      await app.fetch(new URL(gallery.elements[0].buttons[0].url).pathname);
      assert.equal((await app.read()).report.links[0].clicks,1);
      await app.edit('pause',id);
      await pageEvent(app,app.dm('paused'));
      assert.equal(app.graph.messages().length,2);
    }finally{app.page=false}
    const ig=await read('first');
    assert.equal(ig.report.links[0].clicks,1);
    assert.ok(ig.items.some(a=>a.active));
    assert.equal(ig.setup.username,'floristfirst');
  });
  test('a failed reconnect preserves an existing verified connection',async()=>{
    assert.match(await (await start('first'))('first','fail-subscribe'),/failed/);
    const {setup}=await read('first');
    assert.equal(setup.username,'floristfirst');
    assert.equal(setup.ready,true);
  });
  test('a late invalid-token error cannot overwrite a reconnect',async()=>{
    const db=await app.mf.getD1Database('DB');
    const account=await db.prepare('SELECT id,config FROM members WHERE account=?').bind(IG).first();
    const mock=app.graph.unified;
    let replacement;
    app.graph.unified=async call=>{
      if(!call.path.endsWith('/messages'))return mock(call);
      assert.match(await (await start('first'))('first','reconnected'),/verify/);
      replacement=await db.prepare('SELECT config FROM members WHERE id=?').bind(account.id).first('config');
      return Response.json({error:{code:190}},{status:400});
    };
    try{
      await app.webhook([app.dm('hello')]);
      assert.ok(replacement);
      assert.equal((await db.prepare('SELECT config FROM members WHERE id=?').bind(account.id).first('config'))===replacement,true);
      assert.equal((await read('first')).setup.username,'floristreconnected');
    }finally{
      app.graph.unified=mock;
      await db.prepare('UPDATE members SET config=? WHERE id=?').bind(account.config,account.id).run();
    }
  });
  test('scheduled recovery considers the oldest runnable job across workspaces',async()=>{
    const db=await app.mf.getD1Database('DB');
    await db.exec("CREATE TRIGGER hold_work AFTER INSERT ON jobs BEGIN UPDATE jobs SET available=9999999999999 WHERE mid=NEW.mid; END;");
    await app.webhook([app.dm('oldest')]);
    await db.exec("DROP TRIGGER hold_work");
    assert.equal(await db.prepare('SELECT COUNT(*) n FROM jobs').first('n'),1);
    await db.exec("UPDATE jobs SET available=0,received=received-60000");
    for(let i=0;i<6;i++)await db.prepare("INSERT INTO jobs VALUES(?,?,?,'test',0,?)").bind('new'+i,'unused',Date.now(),'!'+i).run();
    const response=await app.fetch('/refresh',{headers:{authorization:'Bearer '+CRON_SECRET}});
    assert.equal(response.status,200);
    assert.equal(await db.prepare("SELECT COUNT(*) n FROM jobs WHERE mid NOT LIKE 'new%'").first('n'),0);
    await db.exec("DELETE FROM jobs WHERE mid LIKE 'new%'");
  });
  test('erasure during delivery cannot recreate public links or webhook activity',async()=>{
    const db=await app.mf.getD1Database('DB');
    const id=await db.prepare('SELECT id FROM members WHERE account=?').bind(IG).first('id');
    // Simulate workspace removal between loading a connection and accepting the webhook.
    await db.exec("CREATE TRIGGER erase_inflight AFTER INSERT ON settings WHEN NEW.key='lastWebhook/"+id+"' BEGIN DELETE FROM members WHERE id='"+id+"'; DELETE FROM settings WHERE key=NEW.key; END;");
    await app.webhook([app.dm('after erasure')]);
    await db.exec("DROP TRIGGER erase_inflight");
    assert.equal(await db.prepare('SELECT COUNT(*) n FROM members WHERE id=?').bind(id).first('n'),0);
    await read('first');
    assert.match(await (await start('first'))('first','first'),/verify/);
    await app.webhook([app.dm('verify again')]);
    await automation(app,{trigger:'default',cards:[card('New gallery','new-gallery')]});
    await db.exec("CREATE TRIGGER remove_lease AFTER UPDATE OF available ON jobs BEGIN DELETE FROM jobs WHERE mid=NEW.mid; END;");
    await app.webhook([app.dm('link after removal')]);
    await db.exec("DROP TRIGGER remove_lease");
    assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM links WHERE url LIKE '%/new-gallery'").first('n'),0);
  });
  test('requires explicit confirmation and clears just the current workspace',async()=>{
    const erase=confirmation=>app.fetch('/erase',{method:'POST',headers:{cookie:cookie('first'),origin:ORIGIN},body:new URLSearchParams({confirmation})});
    assert.equal((await erase('')).status,400);
    assert.equal((await erase('DELETE')).status,303);
    assert.equal((await read('first')).report.events.length,0);
    assert.equal((await read('second')).report.events.length,1);
    app.page=true;
    assert.equal((await read('first')).setup.username,undefined);
    assert.equal((await read('first')).report.events.length,0);
  });
});
