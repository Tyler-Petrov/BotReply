<script lang="ts">
  import { RotateCcw, Send } from '@lucide/svelte';
  import { post } from './client';
  import type { Flow } from './model';
  import Phone from './Phone.svelte';
  let {
    username,
    hasVersion,
    hasLive,
    channel = 'Instagram'
  }: { username?: string; hasVersion: boolean; hasLive: boolean; channel?: string } = $props();
  let message = $state('Can I see your bouquets?'),
    sender = $state('Alex'),
    story = $state(false),
    scope = $state('drafts'),
    busy = $state(false);
  let response = $state<{ flow?: Flow; reason?: string; text: string }>();
  async function test(reset = false) {
    busy = true;
    try {
      if (reset) {
        await post({ action: 'reset' });
        response = { text: '', reason: 'Repeat limits cleared for both test people.' };
      } else
        response = {
          ...(await post<{ reason?: string; flow?: Flow }>({
            action: 'test',
            text: message,
            person: sender,
            story: channel === 'Instagram' && story,
            drafts: scope === 'drafts',
            live: scope === 'instagram'
          })),
          text: message
        };
    } catch (e) {
      response = { text: '', reason: (e as Error).message };
    } finally {
      busy = false;
    }
  }
</script>

<div class="testgrid">
  <form
    class="panel stack"
    onsubmit={(e) => {
      e.preventDefault();
      test();
    }}
  >
    <h2>Try an incoming DM</h2>
    <p>This runs your rules here only. Nobody on {channel} receives a message.</p>
    <label>
      Message from<select bind:value={sender}><option>Alex</option><option>Sam</option></select>
    </label>
    <label>Message<textarea required maxlength="1000" bind:value={message}></textarea></label>
    <details>
      <summary>Test options</summary>
      <label>
        Automations<select bind:value={scope}>
          <option value="drafts">All saved drafts</option>
          <option value="test" disabled={!hasVersion}>Published for testing</option>
          {#if hasLive}<option value="instagram">Published to {channel}</option>{/if}
        </select>
      </label>
      {#if channel === 'Instagram'}<label class="check">
          <input type="checkbox" bind:checked={story} />Reply to a story
        </label>{/if}
      <button type="button" class="subtle" onclick={() => test(true)}>
        <RotateCcw />Reset test history
      </button>
    </details>
    <button class="primary" disabled={busy}><Send />Send test message</button>
    {#if response}<div role="status" class="note">
        {response.flow ? 'Simulated reply · ' + response.flow.name : response.reason}
      </div>{/if}
  </form>
  {#if response?.flow}{#key response}<Phone
        {username}
        flow={response.flow}
        text={response.text}
      />{/key}{/if}
</div>
