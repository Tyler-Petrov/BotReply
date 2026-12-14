<script lang="ts">
  import { resolve } from '$app/paths';
  import '../../style.css';
</script>

<svelte:head><title>Privacy &amp; data · BotReply</title></svelte:head>
<main class="stack">
  <a class="brand" href={resolve('/')} data-sveltekit-reload>
    <img width="32" src="/favicon.svg" alt="" />BotReply
  </a>
  <h1>Privacy &amp; data</h1>
  <h2>Your workspace</h2>
  <p>
    Clerk handles sign-in and verification, including your email address and Google login if you choose
    it. BotReply uses a private account identifier to keep your drafts, images, rules and activity
    together. Cloudflare hosts the service and stores this data. Your workspace stays available until you
    clear it.
  </p>
  <h2>Instagram and Messenger messages</h2>
  <p>
    When you connect an Instagram professional account or a Facebook Page, BotReply stores its username
    or Page name, account ID and encrypted credentials. We use message text to match your rules. We don’t
    save incoming DM text. We keep a hashed sender identifier for about 24 hours to enforce repeat
    limits, and an encrypted recipient ID while a reply is queued. We keep delivery results and counts
    for troubleshooting.
  </p>
  <p>
    Images need public links so Instagram and Messenger can display them. Anyone with the image link can
    view it. Website buttons count visits before redirecting to the destination. Only upload images and
    share links that are safe to make public.
  </p>
  <h2>Disconnect and delete data</h2>
  <p>
    Pause live replies in the editor. You can also remove BotReply from Instagram’s Apps and websites
    settings, or from Business Integrations in your Facebook settings. To erase your BotReply workspace,
    sign in first and open the option below. This clears Instagram and Messenger drafts, credentials,
    uploads, saved links, scheduled replies and activity. It cannot recall messages already sent. Cached
    images may persist until their cache expires.
  </p>
  <details>
    <summary>Erase my workspace</summary>
    <form method="post" action="/erase" data-sveltekit-reload class="stack">
      <p>
        This permanently clears your workspace for both channels. Your Clerk login remains available.
        Opening the app again starts a new workspace.
      </p>
      <label>
        Type DELETE to confirm<input name="confirmation" required pattern="DELETE" autocomplete="off" />
      </label>
      <button class="danger">Permanently erase my workspace</button>
    </form>
  </details>
  <a href={resolve('/')} data-sveltekit-reload>Back to BotReply</a>
</main>

<style>
  main {
    max-width: 640px;
    margin: auto;
    padding: 48px 24px 90px;
    gap: 18px;
  }
  h2 {
    margin-top: 10px;
  }
  form {
    margin-top: 16px;
  }
</style>
