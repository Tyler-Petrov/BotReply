<script lang="ts">
  import { resolve } from '$app/paths';
  import { clerk } from './clerk';
  import '../style.css';
  let { publishableKey, signup = false }: { publishableKey: string; signup?: boolean } = $props();
  let status = $state('Opening secure sign-in…');
  let failed = $state(false);
  function mount(target: HTMLDivElement) {
    let disposed = false;
    let cleanup = () => {};
    clerk(publishableKey)
      .then((client) => {
        if (disposed) return;
        if (client.session) {
          location.replace('/');
          return;
        }
        status = '';
        if (signup) {
          client.mountSignUp(target, { routing: 'hash', signInUrl: '/signin' });
          cleanup = () => client.unmountSignUp(target);
        } else {
          client.mountSignIn(target, { routing: 'hash', signUpUrl: '/signup' });
          cleanup = () => client.unmountSignIn(target);
        }
      })
      .catch(() => {
        status = 'Couldn’t load secure sign-in. Check your connection and try again.';
        failed = true;
      });
    return () => {
      disposed = true;
      cleanup();
    };
  }
</script>

<svelte:head><title>{signup ? 'Sign up' : 'Sign in'} · BotReply</title></svelte:head>
<main class="entry">
  <div class="intro">
    <div class="brand"><img src="/favicon.svg" width="44" height="44" alt="" />BotReply</div>
    <h1>Turn Instagram and Messenger DMs into a <span>swipeable gallery.</span></h1>
    <p>Build a reply, try it in your private inbox and choose when to go live.</p>
    <div class="example" aria-hidden="true">
      <div class="bubble">Can I see your bouquets?</div>
      <div class="gallery">
        {#each ['Pink Lemonade', 'Wild Garden', 'Blush Tulips'] as name, i (name)}
          <div><img src={'/florist/' + i + '.jpg'} alt="" /><strong>{name}</strong></div>
        {/each}
      </div>
    </div>
  </div>
  <div class="account" data-sveltekit-reload>
    {#if status}<div class="waiting">
        <p role="status">{status}</p>
        {#if failed}<button class="secondary" onclick={() => location.reload()}>Try again</button>{/if}
      </div>{/if}
    <div {@attach mount}></div>
    <footer>
      <a href={resolve('/privacy')}>Privacy</a>
      <a href="https://github.com/Tyler-Petrov/BotReply">Open source ↗</a>
    </footer>
  </div>
</main>

<style>
  .entry {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: clamp(48px, 8vw, 146px);
    min-height: 100svh;
    padding: 48px 5vw;
    background: radial-gradient(ellipse at 22% 30%, #2b2043, transparent 55%), #101015;
  }
  .intro {
    width: min(448px, 46%);
  }
  .brand {
    font-size: 27px;
    display: flex;
    align-items: center;
    gap: 10px;
  }
  h1 {
    font-size: clamp(35px, 3.5vw, 52px);
    letter-spacing: -0.05em;
    line-height: 1.1;
    margin: 33px 0 18px;
    text-wrap: balance;
  }
  h1 span {
    color: #bf9aff;
  }
  .intro p {
    font-size: 17px;
    max-width: 375px;
    line-height: 1.6;
    color: #bdb9ca;
  }
  .account {
    width: min(404px, 48%);
    min-width: 0;
  }
  .waiting {
    display: grid;
    justify-items: center;
    gap: 16px;
    text-align: center;
    padding: 36px 20px;
  }
  .example {
    max-width: 390px;
    margin-top: 36px;
  }
  .bubble {
    background: linear-gradient(130deg, #985bf8, #6433ff);
    padding: 10px 17px;
    border-radius: 21px 21px 6px 21px;
    width: fit-content;
    margin: 0 0 14px auto;
    color: white;
  }
  .gallery {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
  }
  .gallery div {
    background: #292730;
    border-radius: 14px;
    overflow: hidden;
    box-shadow: 0 8px 20px #0003;
  }
  .gallery img {
    width: 100%;
    aspect-ratio: 1.18;
    object-fit: cover;
  }
  .gallery strong {
    display: block;
    font-size: 12px;
    padding: 11px;
    text-align: center;
  }
  footer {
    display: flex;
    gap: 20px;
    justify-content: center;
    margin-top: 22px;
  }
  footer a {
    font-size: 13px;
    color: var(--muted);
  }
  @media (max-width: 800px) {
    .entry {
      flex-direction: column;
      gap: 26px;
      padding: 32px 14px;
      background: radial-gradient(ellipse at 50% 0%, #30204a, transparent 60%), #101015;
    }
    .account,
    .intro {
      width: min(100%, 404px);
    }
    .brand {
      justify-content: center;
      font-size: 24px;
    }
    .brand img {
      width: 36px;
    }
    h1 {
      font-size: 21px;
      text-align: center;
      margin: 14px 0 0;
      line-height: 1.25;
      letter-spacing: -0.03em;
    }
    .intro p,
    .example {
      display: none;
    }
  }
</style>
