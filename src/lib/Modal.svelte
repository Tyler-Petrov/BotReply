<script lang="ts">
  import { fade } from 'svelte/transition';
  import { X } from '@lucide/svelte';
  import type { Snippet } from 'svelte';
  let {
    title,
    close,
    children,
    compact = false
  }: { title: string; close: () => void; children: Snippet; compact?: boolean } = $props();
  function open(node: HTMLDialogElement) {
    node.showModal();
  }
</script>

<dialog
  {@attach open}
  class={{ compact }}
  out:fade={{
    duration:
      typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
        ? 0
        : 150
  }}
  aria-label={title}
  oncancel={(e) => {
    e.preventDefault();
    close();
  }}
>
  <header>
    <h2>{title}</h2>
    <button class="icon" aria-label="Close" onclick={close}><X /></button>
  </header>
  <div class="stack">{@render children()}</div>
</dialog>
