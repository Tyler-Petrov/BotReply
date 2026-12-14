<script lang="ts">
  import Access from '$lib/Access.svelte';
  import type { PageProps } from './$types';
  let { data }: PageProps = $props();
</script>

<Access publishableKey={data.clerkKey} signup />
