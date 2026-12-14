<script lang="ts">
  import { ExternalLink, Check, Copy } from '@lucide/svelte';
  import type { dashboard } from './server/dashboard';
  let {
    setup,
    run,
    busy
  }: {
    setup: Awaited<ReturnType<typeof dashboard>>['setup'];
    run: (action: string, fields?: object) => Promise<boolean>;
    busy: boolean;
  } = $props();
  let token = $state(''),
    secret = $state(''),
    replace = $state(false),
    copied = $state(''),
    waiting = $state(false);
  async function connect(e: SubmitEvent) {
    e.preventDefault();
    if (await run('connect', { token, secret })) {
      replace = false;
      token = '';
      secret = '';
    }
  }
  async function copy(value: string) {
    await navigator.clipboard.writeText(value);
    copied = value;
  }
</script>

{#if !setup.hosted}
  <h3>Try your reply here first</h3>
  <p>
    This local workspace can’t send Instagram messages. Use the test inbox to try your drafts for free.
  </p>
  <details>
    <summary>How to connect your own account</summary>
    <p>
      Run <code>pnpm release</code> from your copy of Replylane and sign in to Cloudflare. Open the secure
      site it creates, sign in and select Connect Instagram. The hosted workspace starts with a fresh example.
    </p>
    <p>
      You’ll need a Business or Creator account. The wizard will guide you through Meta’s app setup,
      callback and subscription.
    </p>
  </details>
{:else if !setup.username || replace}
  <h3>1 of 4 · Add your Instagram account</h3>
  <p>
    Use a Business or Creator account. In Instagram’s message settings, allow connected tools to access
    messages.
  </p>
  <ol>
    <li>
      Open <a href="https://developers.facebook.com/apps/" target="_blank" rel="noreferrer">
        Meta for Developers <ExternalLink />
      </a>. Create a business app and choose the Instagram messaging use case.
    </li>
    <li>
      Under Instagram, choose <strong>API setup with Instagram login</strong>. Add your account, accept
      the tester invitation in Instagram if prompted, and select Generate token.
    </li>
    <li>Copy the token below. Find your app secret under App settings → Basic.</li>
  </ol>
  <form class="stack" onsubmit={connect}>
    <label>
      Instagram access token<input
        type="password"
        autocomplete="off"
        required
        minlength="10"
        bind:value={token}
      />
    </label>
    <label>
      App secret<input type="password" autocomplete="off" required minlength="10" bind:value={secret} />
    </label>
    <p>These stay encrypted on your server. Connecting won’t turn on replies.</p>
    <button class="primary" disabled={busy}>Check account</button>
  </form>
  <details>
    <summary>Permissions and app review</summary>
    <p>
      Use the Instagram User token with instagram_business_basic and instagram_business_manage_messages.
      For accounts you own and manage, start with Standard Access and an app role. Follow Meta’s prompts
      for Live mode, review or verification if required for your audience. Do not use ad or Facebook Page
      tokens.
    </p>
  </details>
{:else if !setup.checked}
  <h3>2 of 4 · Tell Meta where to send DMs</h3>
  <p>
    In Instagram API setup, open Configure webhooks. Copy these two values, then select Verify and save
    in Meta.
  </p>
  {#each [setup.origin + '/webhook', setup.verify ?? ''] as value, i (value)}
    <label>
      {i ? 'Verify token' : 'Callback URL'}<input
        readonly
        {value}
        onclick={(e) => e.currentTarget.select()}
      />
    </label>
    <button class="secondary" onclick={() => copy(value)}>
      {#if copied === value}<Check />Copied{:else}<Copy />Copy {i ? 'token' : 'URL'}{/if}
    </button>
  {/each}
  <button
    class="primary"
    disabled={busy}
    onclick={async () => {
      await run('read');
      waiting = true;
    }}
  >
    I’ve verified it
  </button>
  {#if waiting}<p>Still waiting for Meta. Check both values and try Verify and save again.</p>{/if}
{:else if !setup.subscribed && !setup.problem && (setup.expires ?? 0) > Date.now()}
  <h3>3 of 4 · Listen for new messages</h3>
  <p>
    In Meta’s Instagram webhook fields, turn on <strong>messages</strong> and
    <strong>messaging_postbacks</strong>. Finish below to subscribe @{setup.username}. Replies stay off
    until you choose Set Live.
  </p>
  <button
    class="primary"
    disabled={busy}
    onclick={() => {
      waiting = false;
      run('subscribe');
    }}
  >
    Subscribe to messages
  </button>
{:else if !setup.ready && !setup.problem && (setup.expires ?? 0) > Date.now()}
  <h3>4 of 4 · Check your inbox</h3>
  <p>
    From a different Instagram account, send a DM to @{setup.username}. Replylane needs to verify one
    incoming message. It won’t reply to this check.
  </p>
  <button
    class="primary"
    disabled={busy}
    onclick={async () => {
      await run('read');
      waiting = true;
    }}
  >
    Check for my DM
  </button>
  {#if waiting}<p>
      If nothing arrives, check the message subscription and app secret. In development mode, use a
      tester account.
    </p>{/if}
  <button class="secondary" onclick={() => (replace = true)}>Re-enter account details</button>
{:else}
  <h3>@{setup.username}</h3>
  <p>
    {setup.ready
      ? 'Connected. Use Set Live in the editor when your reply is ready.'
      : setup.problem || 'Your token expired. Reconnect to resume.'}
  </p>
  <details>
    <summary>Connection details</summary>
    <p>Last verified webhook · {setup.last ? new Date(setup.last).toLocaleString() : 'None yet'}</p>
    <p>
      Token expiry · {setup.expires ? new Date(setup.expires).toLocaleDateString() : 'Unknown'}. {setup.scheduled
        ? 'Automatic refresh scheduled.'
        : 'Refresh runs on incoming messages.'}
    </p>
    <p>
      If new messages don’t appear, check the app secret, webhook subscriptions, message access and
      conversation routing in Meta.
    </p>
    <button class="secondary" onclick={() => run('read')}>Check again</button>
  </details>
  <button class="secondary" onclick={() => (replace = true)}>Reconnect account</button>
{/if}
