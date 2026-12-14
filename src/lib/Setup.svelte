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
  let facebook = $derived(!!setup.facebook);
  let handle = $derived(setup.username ? (facebook ? '' : '@') + setup.username : '');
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
    This local workspace can’t send {facebook ? 'Messenger' : 'Instagram'} messages. Use the test inbox to
    try your drafts for free.
  </p>
  <details>
    <summary>How to connect your own account</summary>
    <p>
      Run <code>pnpm release</code> from your copy of BotReply and sign in to Cloudflare. Open the secure
      site it creates, sign in and select Connect {facebook ? 'Facebook Page' : 'Instagram'}. The hosted
      workspace starts with a fresh example.
    </p>
    <p>
      {facebook
        ? 'You’ll need a Facebook Page you manage.'
        : 'You’ll need a Business or Creator account.'} The wizard will guide you through Meta’s app setup,
      callback and subscription.
    </p>
  </details>
{:else if setup.multi}
  {#if !setup.oauthEnabled}
    <h3>{facebook ? 'Facebook Page' : 'Instagram'} connections are coming soon</h3>
    <p>
      You can build and test your replies now. We’ll keep them as drafts until you connect and choose Set
      Live.
    </p>
  {:else}
    {#if setup.ready}
      <h3>{handle} is connected</h3>
      <p>Choose Set Live in the editor to turn on a reply. Pause it there at any time.</p>
    {:else if setup.subscribed && !setup.problem && (setup.expires ?? 0) > Date.now()}
      <h3>One last check for {handle}</h3>
      <p>
        {facebook
          ? `Message ${handle} on Messenger from a different Facebook account.`
          : `Send a DM to ${handle} from a different Instagram account.`} We’ll check that it arrives without
        sending a reply. {#if !setup.publicAccess}Use a sender with a role on the Meta app during private
          testing.{/if}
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
          {facebook
            ? 'Still waiting. Check that BotReply has messaging access for your Page.'
            : 'Still waiting. Check that Instagram allows connected tools to access messages.'}
        </p>{/if}
    {:else}
      {#if !setup.publicAccess}
        <p>
          {facebook ? 'Facebook Page' : 'Instagram'} connection is in private testing for Meta app team members.
          Everyone can use the test inbox.
        </p>
      {/if}
      {#if facebook}
        <h3>{setup.username ? 'Reconnect ' + handle : 'Link your Facebook Page'}</h3>
        <p>
          Sign in with Facebook and choose one business Facebook Page. We use Page messaging access to
          receive and reply to Messenger conversations. Replies stay off until you choose Set Live.
        </p>
      {:else}
        <h3>{setup.username ? 'Reconnect ' + handle : 'Link your professional account'}</h3>
        <p>
          Sign in with Instagram or Facebook. Choose your business portfolio and one professional
          Instagram account. We use profile access to identify your account and message access to receive
          and reply to DMs. Replies stay off until you choose Set Live.
        </p>
      {/if}
    {/if}
    {#snippet oauth()}
      <form
        method="post"
        action={facebook ? '/facebook/start' : '/instagram/start'}
        data-sveltekit-reload
      >
        <button class="primary w-full" disabled={busy}>
          {setup.username ? 'Reconnect' : 'Continue with'}
          {facebook ? 'Facebook' : 'Instagram'}
        </button>
      </form>
    {/snippet}
    {#if setup.subscribed && !setup.problem && (setup.expires ?? 0) > Date.now()}
      <details>
        <summary>Connection details</summary>
        <p>Last verified message · {setup.last ? new Date(setup.last).toLocaleString() : 'None yet'}</p>
        {@render oauth()}
      </details>
    {:else}
      {@render oauth()}
    {/if}
  {/if}
{:else if facebook && (!setup.username || replace)}
  <h3>1 of 4 · Add your Facebook Page</h3>
  <p>Use a Facebook Page you manage. Messenger replies go out as the Page.</p>
  <ol>
    <li>
      Open <a href="https://developers.facebook.com/apps/" target="_blank" rel="noreferrer">
        Meta for Developers <ExternalLink />
      </a>. Create a business app and add the Messenger use case.
    </li>
    <li>
      Under Messenger API settings, add your Page and select <strong>Generate token</strong>.
    </li>
    <li>Copy the Page access token below. Find your app secret under App settings → Basic.</li>
  </ol>
  <form class="stack" onsubmit={connect}>
    <label>
      Page access token<input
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
    <button class="primary" disabled={busy}>Check Page</button>
  </form>
  <details>
    <summary>Permissions and app review</summary>
    <p>
      Use a Page access token with pages_messaging and pages_manage_metadata. For a Page you own, start
      with Standard Access and an app role. Follow Meta’s prompts for Live mode, review or verification
      if required for your audience. Do not use Instagram or user tokens.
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
      On older apps, choose <strong>API setup with Instagram login</strong>. Add your account, accept the
      tester invitation in Instagram if prompted, and select Generate token.
    </li>
    <li>
      If Meta only shows Unified Login, use the hosted signup setup in the project’s environment guide
      instead. It supports new Meta apps.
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
    In {facebook ? 'Messenger API settings' : 'Instagram API setup'}, open Configure webhooks. Copy these
    two values, then select Verify and save in Meta.
  </p>
  {#each [setup.origin + (facebook ? '/webhook?channel=facebook' : '/webhook'), setup.verify ?? ''] as value, i (value)}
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
    In Meta’s {facebook ? 'Page' : 'Instagram'} webhook fields, turn on only
    <strong>messages</strong> and <strong>messaging_postbacks</strong>. Finish below to subscribe {handle}.
    Replies stay off until you choose Set Live.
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
    {facebook
      ? `From a different Facebook account, message ${handle} on Messenger.`
      : `From a different Instagram account, send a DM to ${handle}.`} BotReply needs to verify one incoming
    message. It won’t reply to this check.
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
      If nothing arrives, check the message subscription and app secret. In development mode, use
      {facebook ? 'an account with a role on the app' : 'a tester account'}.
    </p>{/if}
  <button class="secondary" onclick={() => (replace = true)}>
    Re-enter {facebook ? 'Page' : 'account'} details
  </button>
{:else}
  <h3>{handle}</h3>
  <p>
    {setup.ready
      ? 'Connected. Use Set Live in the editor when your reply is ready.'
      : setup.problem || 'Your token expired. Reconnect to resume.'}
  </p>
  <details>
    <summary>Connection details</summary>
    <p>Last verified webhook · {setup.last ? new Date(setup.last).toLocaleString() : 'None yet'}</p>
    {#if facebook}<p>If Page access changes, reconnect with a fresh Page token.</p>
    {:else}
      <p>
        Token expiry · {setup.expires ? new Date(setup.expires).toLocaleDateString() : 'Unknown'}. {setup.scheduled
          ? 'Automatic refresh scheduled.'
          : 'Refresh runs on incoming messages.'}
      </p>
    {/if}
    <p>
      If new messages don’t appear, check the app secret, webhook subscriptions, message access and
      conversation routing in Meta.
    </p>
    <button class="secondary" onclick={() => run('read')}>Check again</button>
  </details>
  <button class="secondary" onclick={() => (replace = true)}>
    Reconnect {facebook ? 'Page' : 'account'}
  </button>
{/if}
