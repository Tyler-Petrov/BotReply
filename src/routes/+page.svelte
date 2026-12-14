<script lang="ts">
  import '../style.css';
  import { untrack } from 'svelte';
  import {
    Workflow,
    Plus,
    ChevronRight,
    ArrowDown,
    ArrowUp,
    CloudCheck,
    Eye,
    Menu,
    Pencil,
    Pause,
    Send,
    GalleryHorizontalEnd,
    Zap,
    Inbox,
    ChartNoAxesColumn,
    Smartphone,
    Maximize2,
    Trash2,
    ExternalLink,
    ArrowRight,
    LogOut,
    Check,
    ImagePlus,
    SlidersHorizontal,
    MousePointerClick,
    TriangleAlert
  } from '@lucide/svelte';
  import { greetingTooLong, status, changed, modes, type Flow, type Automation } from '$lib/model';
  import { post } from '$lib/client';
  import Phone from '$lib/Phone.svelte';
  import Instagram from '$lib/Instagram.svelte';
  import Modal from '$lib/Modal.svelte';
  import Trigger from '$lib/Trigger.svelte';
  import CardEditor from '$lib/CardEditor.svelte';
  import TestInbox from '$lib/TestInbox.svelte';
  import Setup from '$lib/Setup.svelte';
  import type { PageProps, PageData } from './$types';
  let { data }: PageProps = $props();
  let model = $state<PageData>(untrack(() => data));
  let selected = $state(untrack(() => data.items[0]?.id ?? ''));
  let section = $state(untrack(() => (selected ? 'editor' : 'list')));
  let item = $derived(model.items.find((x) => x.id === selected));
  let flow = $derived(item?.draft);
  let setup = $derived(model.setup);
  let report = $derived(model.report);
  let modal = $state(''),
    problem = $state(''),
    busy = $state(false),
    saving = $state(false);
  let cardIndex = $state(0),
    rename = $state(''),
    menu = $state(false);
  let greeting = $state(untrack(() => data.items[0]?.draft.greeting ?? ''));
  let edited = $derived(section === 'editor' && !!flow && greeting !== flow.greeting);
  let preview = $derived(flow && { ...flow, greeting });
  let timeout: ReturnType<typeof setTimeout>;
  let pending: Promise<boolean> | undefined;
  const dialogs: Record<string, string> = {
    name: 'Rename automation',
    trigger: 'Edit trigger',
    card: 'Edit card',
    preview: 'DM preview',
    setup: 'Connect Instagram',
    publish: 'Set Live',
    remove: 'Remove automation?',
    version: 'Published reply',
    test: 'Publish for testing'
  };
  function show(name = '') {
    modal = name;
    problem = '';
    menu = false;
  }
  function open(a: Automation) {
    selected = a.id;
    greeting = a.draft.greeting;
    section = 'editor';
    show();
  }
  function nameFor(id: string) {
    return model.items.find((x) => x.id === id)?.published?.name ?? 'Previous automation';
  }
  async function update(action: string, fields: object = {}) {
    problem = '';
    try {
      model = await post<PageData>({ action, id: selected, revision: model.revision, ...fields });
      return true;
    } catch (e) {
      problem = (e as Error).message;
      return false;
    }
  }
  async function flush(): Promise<boolean> {
    clearTimeout(timeout);
    if (pending && !(await pending)) return false;
    if (!edited) return true;
    saving = true;
    const task = update('save', { draft: { ...flow, greeting } });
    pending = task;
    const ok = await task;
    if (pending === task) pending = undefined;
    saving = false;
    return ok;
  }
  function typing(value: string) {
    greeting = value;
    clearTimeout(timeout);
    timeout = setTimeout(flush, 650);
  }
  async function run(action: string, fields: object = {}) {
    if (busy) return false;
    busy = true;
    try {
      if (!(await flush())) return false;
      const ok = await update(action, fields);
      if (ok && action === 'create') {
        open(model.items.at(-1)!);
        show('trigger');
      } else if (ok && action === 'remove') {
        selected = '';
        section = 'list';
        show();
      } else if (ok && ['publish', 'simulate', 'pause', 'save'].includes(action)) show();
      return ok;
    } finally {
      busy = false;
    }
  }
  async function go(next: string, a?: Automation) {
    if (busy || !(await flush())) return;
    if (a) open(model.items.find((x) => x.id === a.id) ?? a);
    else {
      section = next;
      show();
      if (next === 'activity' || next === 'list') await run('read');
    }
  }
  function editCard(index: number) {
    cardIndex = index;
    show('card');
  }
  function save(draft: Flow) {
    return run('save', { draft: { ...draft, greeting } });
  }
  function beforeLeave(e: BeforeUnloadEvent) {
    if (edited) {
      e.preventDefault();
      e.returnValue = true;
    }
  }
  const nav = [
    { id: 'list', label: 'Automations', icon: Workflow },
    { id: 'inbox', label: 'Test inbox', icon: Inbox },
    { id: 'activity', label: 'Activity', icon: ChartNoAxesColumn }
  ];
</script>

<svelte:window
  onbeforeunload={beforeLeave}
  onkeydown={(e) => {
    if (e.key === 'Escape') menu = false;
  }}
/>
{#snippet badge(a: Automation)}
  <span class={['badge', { live: a.active && a.account && setup.ready }]}>
    <i></i>{status(a, setup.ready)}
  </span>
{/snippet}
{#snippet alerts()}
  {#if problem}<div role="alert">{problem}</div>{/if}
{/snippet}
<div class="shell">
  {#if menu}<button class="scrim" aria-label="Close navigation" onclick={() => (menu = false)}
    ></button>{/if}
  <aside class={{ shown: menu }}>
    <button class="brand" onclick={() => go('list')}>
      <img width="36" height="36" src="/favicon.svg" alt="" />Replylane
    </button>
    <nav>
      {#each nav as entry (entry.id)}
        <button
          class={{ active: section === entry.id || (section === 'editor' && entry.id === 'list') }}
          onclick={() => go(entry.id)}
        >
          <entry.icon />{entry.label}
        </button>
      {/each}
    </nav>
    <div class="recent">
      <div class="eyebrow">
        My automations<button
          class="icon"
          aria-label="New automation"
          title="New automation"
          disabled={busy}
          onclick={() => run('create')}
        >
          <Plus />
        </button>
      </div>
      {#each model.items as a (a.id)}
        <button
          class={{ picked: selected === a.id && section === 'editor' }}
          onclick={() => go('editor', a)}
        >
          <span class={['dot', { live: a.active && a.account && setup.ready }]}></span><span
            class="truncate"
          >
            {a.draft.name}
          </span>
        </button>
      {/each}
    </div>
    <div class="sidefoot">
      <button class="connection" onclick={() => show('setup')}>
        <span class="ig"><Instagram /></span><span class="truncate">
          <strong>{setup.username ? '@' + setup.username : 'Instagram'}</strong><small>
            {setup.ready ? 'Connected' : setup.username ? 'Finish setup' : 'Connect'}
          </small>
        </span><ChevronRight />
      </button>
      {#if setup.hosted}<form method="post" action="/signout">
          <button class="subtle"><LogOut />Sign out</button>
        </form>{/if}
    </div>
  </aside>
  <div class="main">
    <header class="toolbar">
      <button class="icon mobile" aria-label="Open navigation" onclick={() => (menu = true)}>
        <Menu />
      </button>
      {#if section === 'editor' && item && flow}
        <button
          class="titlebtn"
          onclick={() => {
            rename = flow!.name;
            show('name');
          }}
        >
          <h1 class="truncate">{flow.name}</h1>
          <Pencil />
        </button>
        {@render badge(item)}
        <div class="actions">
          {#if edited || saving}<button class="subtle" disabled={busy || saving} onclick={flush}>
              {saving ? 'Saving…' : 'Save'}
            </button>
          {:else}<span class="saved"><CloudCheck />{changed(item) ? 'Draft saved' : 'Saved'}</span>{/if}
          <button class="secondary" title="Preview" aria-label="Preview" onclick={() => show('preview')}>
            <Eye /><span>Preview</span>
          </button>
          {#if item.active}<button
              class="secondary"
              aria-label="Pause"
              disabled={busy}
              onclick={() => run('pause')}
            >
              <Pause /><span>Pause</span>
            </button>{/if}
          {#if !item.active || !item.account || changed(item) || edited}
            <button class="primary" onclick={() => show('publish')}>
              {item.active && item.account ? 'Update' : 'Set Live'}<ArrowRight />
            </button>
          {/if}
        </div>
      {:else}
        <h1>{nav.find((x) => x.id === section)?.label}</h1>
        {#if section === 'list'}<button
            class="primary ml-auto"
            disabled={busy}
            onclick={() => run('create')}
          >
            <Plus />New automation
          </button>{/if}
      {/if}
    </header>
    {#if !modal}{@render alerts()}{/if}
    {#if section === 'editor' && item && flow && preview}
      <div class="workspace">
        <main class="builder">
          <div class="steps">
            <section class="panel trigger">
              <span class="tile"><Zap /></span>
              <div class="min-w-0">
                <h2>{flow.trigger === 'default' ? 'Default reply' : 'Keyword reply'}</h2>
                <p>
                  {flow.trigger === 'default'
                    ? 'When no keyword matches an incoming DM'
                    : modes[flow.match] + ' “' + flow.keywords + '”'}
                </p>
              </div>
              <button class="secondary small ml-auto" onclick={() => show('trigger')}>
                <SlidersHorizontal />Edit
              </button>
            </section>
            <div class="connector"><ArrowDown /></div>
            <section class="panel message">
              <div class="sectiontitle">
                <span class="ig"><Instagram /></span>
                <h2>Instagram message</h2>
              </div>
              <label class="greeting">
                Greeting
                <textarea
                  rows="3"
                  maxlength="1000"
                  disabled={busy}
                  value={greeting}
                  oninput={(e) => typing(e.currentTarget.value)}
                  placeholder="Write a welcome message…"></textarea>
                {#if greetingTooLong(greeting)}<span role="alert">
                    Shorten the greeting. Instagram allows 1,000 bytes, and emoji use several bytes each.
                  </span>{/if}
              </label>
              <div class="sectiontitle galleryhead">
                <GalleryHorizontalEnd />
                <h3>Gallery</h3>
                <span class="count">{flow.cards.length} / 10</span>
                <button
                  class="accent ml-auto"
                  disabled={flow.cards.length >= 10}
                  onclick={() => editCard(flow!.cards.length)}
                >
                  <Plus />Add card
                </button>
              </div>
              <div class="cards">
                {#each flow.cards as card, i (card)}
                  <button class="card" onclick={() => editCard(i)} aria-label={'Edit ' + card.title}>
                    <div class="photo"><img src={card.imageUrl} alt="" /><span><Pencil /></span></div>
                    <div class="cardcopy">
                      <strong>{card.title}</strong>
                      <p>{card.subtitle || 'Add a subtitle'}</p>
                    </div>
                    {#each card.buttons as btn (btn)}<div class="cardlink">
                        {btn.title}<ExternalLink />
                      </div>{:else}<div class="cardlink"><Plus />Add button</div>{/each}
                  </button>
                {:else}
                  <button class="dashed col-span-full" onclick={() => editCard(0)}>
                    <ImagePlus />Add your first card
                  </button>
                {/each}
              </div>
            </section>
            {#if item.published}<button class="subtle mt-3" onclick={() => show('version')}>
                <Eye />View published reply
              </button>{/if}
          </div>
        </main>
        <section class="preview">
          <div class="previewtitle">
            <Smartphone />DM preview<button
              class="icon"
              aria-label="Expand preview"
              onclick={() => show('preview')}
            >
              <Maximize2 />
            </button>
          </div>
          {#key selected}<Phone
              flow={preview}
              username={setup.username}
              tryIt={() => go('inbox')}
            />{/key}
          <button class="subtle try" onclick={() => go('inbox')}>
            <Send />Try in test inbox<ChevronRight />
          </button>
        </section>
      </div>
    {:else if section === 'list'}
      <main class="page">
        <p>
          Matching keywords run first, in the order below. Your default reply handles everything else.
        </p>
        {#each model.items as a, i (a.id)}
          <section class="panel row">
            <button class="rowname" onclick={() => go('editor', a)}>
              <h3>{a.draft.name}</h3>
              <p>
                {a.draft.trigger === 'default'
                  ? 'Default reply'
                  : a.draft.keywords || 'Add keywords'}{changed(a) ? ' · Unpublished changes' : ''}
              </p>
            </button>
            {@render badge(a)}
            <div class="flex">
              <button
                class="icon"
                aria-label="Move up"
                disabled={busy || i === 0}
                onclick={() => run('up', { id: a.id })}
              >
                <ArrowUp />
              </button>
              <button
                class="icon"
                aria-label="Move down"
                disabled={busy || i === model.items.length - 1}
                onclick={() => run('down', { id: a.id })}
              >
                <ArrowDown />
              </button>
              {#if a.active}<button
                  class="icon"
                  aria-label="Pause"
                  disabled={busy}
                  onclick={() => run('pause', { id: a.id })}
                >
                  <Pause />
                </button>
              {:else}<button
                  class="icon"
                  aria-label="Remove"
                  onclick={() => {
                    selected = a.id;
                    greeting = a.draft.greeting;
                    show('remove');
                  }}
                >
                  <Trash2 />
                </button>{/if}
            </div>
          </section>
        {:else}<p>Create an automation to get started.</p>{/each}
      </main>
    {:else if section === 'inbox'}
      <main class="page">
        <TestInbox
          username={setup.username}
          hasVersion={model.items.some((x) => x.active && !x.account)}
          hasLive={model.items.some((x) => x.active && x.account)}
        />
      </main>
    {:else if section === 'activity'}
      <main class="page stack">
        <div class="stats">
          <section class="panel">
            <Send />Sent<strong>{report.totals.reduce((a, b) => a + b.sent, 0)}</strong>
          </section>
          <section class="panel">
            <TriangleAlert />Failed<strong>{report.totals.reduce((a, b) => a + b.failed, 0)}</strong>
          </section>
          <section class="panel">
            <MousePointerClick />Clicks<strong>{report.links.reduce((a, b) => a + b.clicks, 0)}</strong>
          </section>
        </div>
        <p>
          Only Instagram replies count here. Sent means Instagram returned a message ID for each part.
          Clicks include repeat visits and automated link previews.
        </p>
        <section class="panel stack">
          <h2>Recent replies</h2>
          {#each report.events as event, i (i)}<div>
              <b>{nameFor(event.id)} · {event.state}</b>
              <p>{new Date(event.at).toLocaleString()} · {event.detail}</p>
            </div>
          {:else}<p>When someone receives a reply, you’ll see the result here.</p>{/each}
        </section>
        {#if report.links.length}<section class="panel stack">
            <h2>Website clicks</h2>
            {#each report.links as link, i (i)}<div>
                <b>{link.label} · {link.clicks}</b>
                <p>{link.url}</p>
              </div>{/each}
          </section>{/if}
        <button class="secondary self-start" onclick={() => show('setup')}>
          Check Instagram connection
        </button>
      </main>
    {/if}
  </div>
</div>
{#if modal}
  <Modal
    title={modal === 'card' && !flow?.cards[cardIndex] ? 'Add card' : dialogs[modal]}
    close={() => show()}
    compact={modal === 'preview' || modal === 'version'}
  >
    {#if modal === 'setup'}
      <Setup {setup} {busy} {run} />
    {:else if item && flow && preview}
      {#if modal === 'trigger'}<Trigger {flow} apply={save} {busy} />
      {:else if modal === 'name'}
        <form
          class="stack"
          onsubmit={(e) => {
            e.preventDefault();
            save({ ...flow!, name: rename });
          }}
        >
          <label>Automation name<input required maxlength="80" bind:value={rename} /></label><button
            class="primary"
            disabled={busy}
          >
            Save name
          </button>
        </form>
      {:else if modal === 'card'}
        <CardEditor
          cards={flow.cards}
          index={cardIndex}
          {busy}
          apply={(cards) => save({ ...flow!, cards })}
        />
      {:else if modal === 'preview' || modal === 'version'}
        <Phone
          flow={modal === 'version' && item.published ? item.published : preview}
          username={setup.username}
          interactive
          tryIt={() => go('inbox')}
        />
        <button class="secondary" onclick={() => go('inbox')}><Send />Try in test inbox</button>
      {:else if modal === 'remove'}
        <p>Remove “{flow.name}” and its saved versions? This can’t be undone.</p>
        <button class="primary" disabled={busy} onclick={() => run('remove')}>Remove automation</button>
      {:else if modal === 'publish'}
        {#if setup.ready}
          <p>
            Turn on “{flow.name}” for @{setup.username}? This will automatically reply to real messages {flow.daily
              ? 'once per person every 24 hours'
              : 'every time the rule matches'}.
          </p>
          <button class="primary" disabled={busy} onclick={() => run('publish')}>
            <Check />Confirm Set Live
          </button>
        {:else}
          <p>
            Connect your Instagram account to send real replies. Your draft is safe to try in the test
            inbox.
          </p>
          {#if setup.hosted}<button class="primary" onclick={() => show('setup')}>
              Connect Instagram
            </button>{/if}
          <button class="secondary" onclick={() => go('inbox')}>Open test inbox</button>
          {#if !item.account}<details>
              <summary>Test a published version</summary>
              <p>
                Freeze this draft for the test inbox. Later edits stay separate until you publish again.
                This will never send a real DM.
              </p>
              <button class="secondary" disabled={busy} onclick={() => run('simulate')}>
                Publish for testing
              </button>
            </details>{/if}
        {/if}
      {/if}
    {/if}
    {@render alerts()}
  </Modal>
{/if}
