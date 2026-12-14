<script lang="ts">
  import '../../style.css';
  import type { PageProps } from './$types';
  let { form }: PageProps = $props();
</script>

<main class="signin">
  <form method="post" class="stack">
    <div class="brand"><img src="/favicon.svg" alt="" width="40" />Replylane</div>
    <h1>Welcome back</h1>
    <label>
      Owner password<input name="password" type="password" required autocomplete="current-password" />
    </label>
    {#if form?.invalid}<p role="alert">That password didn’t match. Try again.</p>{/if}
    <button class="primary">Sign in</button>
    <details>
      <summary>Where’s my password?</summary>
      <p>
        Open the private owner password saved during installation on your computer. Copy it into the box
        above.
      </p>
    </details>
    <a href="https://github.com/Tyler-Petrov/replylane">Get your own copy of Replylane ↗</a>
  </form>
</main>
