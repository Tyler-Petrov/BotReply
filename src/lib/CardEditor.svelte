<script lang="ts">
  import { ArrowLeft, ArrowRight, Plus, Link, Upload, Trash2, X, Globe } from '@lucide/svelte';
  import { untrack } from 'svelte';
  import { upload } from './client';
  import { blankCard, type Flow } from './model';
  type Cards = Flow['cards'];
  let {
    cards,
    index,
    apply,
    busy
  }: { cards: Cards; index: number; apply: (value: Cards) => void; busy: boolean } = $props();
  let card = $state(untrack(() => $state.snapshot(cards[index] ?? blankCard())));
  let position = $state(untrack(() => index));
  let url = $state(false),
    working = $state(false),
    problem = $state('');
  let photo: HTMLInputElement;
  async function choose(file?: File) {
    if (!file) return;
    working = true;
    problem = '';
    try {
      card.imageUrl = await upload(file);
      url = false;
    } catch {
      problem = 'Couldn’t open this photo. Try a smaller JPG or PNG.';
    } finally {
      working = false;
    }
  }
  function save(e: SubmitEvent) {
    e.preventDefault();
    if (!card.imageUrl) {
      problem = 'Add a photo or paste its link.';
      return;
    }
    if (!card.title.trim() || card.buttons.some((b) => !b.title.trim())) {
      problem = 'Enter a title and button names.';
      return;
    }
    const list = cards.filter((_, i) => i !== index);
    list.splice(position, 0, card);
    apply(list);
  }
</script>

<form class="stack" onsubmit={save}>
  {#if card.imageUrl}<img class="editphoto" src={card.imageUrl} alt="Card preview" />{/if}
  <input
    hidden
    type="file"
    accept="image/png,image/jpeg,image/webp"
    {@attach (node) => {
      photo = node;
    }}
    onchange={() => choose(photo.files?.[0])}
  />
  <div class="flex gap-2">
    <button type="button" class="secondary flex-1" onclick={() => photo.click()} disabled={working}>
      <Upload />{working ? 'Uploading…' : 'Upload image'}
    </button>
    <button
      type="button"
      class="secondary flex-1"
      onclick={() => {
        url = !url;
      }}
    >
      <Link />Image URL
    </button>
  </div>
  {#if url}<label>
      Image URL<input
        type="url"
        pattern="https://.+"
        placeholder="https://…"
        value={card.imageUrl.startsWith('/') ? '' : card.imageUrl}
        oninput={(e) => (card.imageUrl = e.currentTarget.value)}
      />
    </label>{/if}
  <label>Title<input maxlength="80" required bind:value={card.title} placeholder="Add a title" /></label>
  <label>
    Subtitle <span>Optional</span><input
      maxlength="80"
      bind:value={card.subtitle}
      placeholder="Add a short description"
    />
  </label>
  {#each card.buttons as button, i (button)}
    <div class="buttonedit">
      <div class="flex items-center gap-2">
        <Globe />Open website<button
          type="button"
          aria-label="Remove button"
          class="icon ml-auto"
          onclick={() => card.buttons.splice(i, 1)}
        >
          <X />
        </button>
      </div>
      <label>Button name<input required maxlength="20" bind:value={button.title} /></label>
      <label>
        Website URL<input
          type="url"
          required
          pattern="https://.+"
          placeholder="https://…"
          maxlength="2048"
          bind:value={button.url}
        />
      </label>
    </div>
  {/each}
  {#if card.buttons.length < 3}<button
      class="dashed"
      type="button"
      onclick={() => card.buttons.push({ title: '', url: '' })}
    >
      <Plus />Add button
    </button>{/if}
  {#if cards[index]}
    <div class="flex items-center gap-2">
      <button
        class="secondary"
        aria-label="Move left"
        type="button"
        disabled={!position}
        onclick={() => position--}
      >
        <ArrowLeft />
      </button>
      Card {position + 1} of {cards.length}
      <button
        class="secondary"
        aria-label="Move right"
        type="button"
        disabled={position >= cards.length - 1}
        onclick={() => position++}
      >
        <ArrowRight />
      </button>
      <button
        type="button"
        class="danger ml-auto"
        disabled={busy}
        onclick={() => apply(cards.filter((_, i) => i !== index))}
      >
        <Trash2 />Remove
      </button>
    </div>
  {/if}
  {#if problem}<p role="alert">{problem}</p>{/if}
  <button class="primary savecard" disabled={busy || working}>
    {cards[index] ? 'Save card' : 'Add card'}
  </button>
</form>
