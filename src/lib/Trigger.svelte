<script lang="ts">
  import { untrack } from 'svelte';
  import { modes, type Flow } from './model';
  let {
    flow,
    apply,
    busy,
    stories = true
  }: { flow: Flow; apply: (draft: Flow) => void; busy: boolean; stories?: boolean } = $props();
  const draft = $state(untrack(() => $state.snapshot(flow)));
</script>

<form
  class="stack"
  onsubmit={(event) => {
    event.preventDefault();
    apply(draft);
  }}
>
  <label>
    When should this reply go out?
    <select bind:value={draft.trigger}>
      <option value="default">Default reply</option><option value="keyword">
        When a keyword matches
      </option>
    </select>
  </label>
  {#if draft.trigger === 'keyword'}
    <label>
      Match rule<select bind:value={draft.match}>
        {#each Object.entries(modes) as [value, label] (value)}<option {value}>{label}</option>{/each}
      </select>
    </label>
    <label>
      Keywords<input
        required
        bind:value={draft.keywords}
        maxlength="1000"
        placeholder="bouquet, roses, flowers"
      />
    </label>
    <p>
      Separate words or phrases with commas. Capitalization doesn’t matter. The first matching automation
      wins.
    </p>
  {:else}<p>Replies to incoming messages that don’t match a keyword.</p>{/if}
  <label>
    How often per person?
    <select bind:value={draft.daily}>
      <option value={true}>Once every 24 hours</option><option value={false}>Every time</option>
    </select>
  </label>
  {#if stories}<label class="check">
      <input type="checkbox" bind:checked={draft.skipStory} />Skip replies to Instagram stories
    </label>{/if}
  <button class="primary" disabled={busy}>Save trigger</button>
</form>
