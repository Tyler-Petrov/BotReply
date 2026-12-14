<script lang="ts">
  import {
    ChevronLeft,
    ChevronRight,
    Phone,
    Video,
    Camera,
    Mic,
    Image as Photo,
    Sticker,
    Heart,
    Signal,
    Wifi,
    BatteryFull
  } from '@lucide/svelte';
  import { keywords, type Flow } from './model';
  let {
    flow,
    text = '',
    username = '',
    interactive = false,
    tryIt
  }: {
    flow: Flow;
    text?: string;
    username?: string;
    interactive?: boolean;
    tryIt?: () => void;
  } = $props();
  let track: HTMLDivElement;
  let current = $state(0);
  function visit(i: number) {
    const child = track.children[i] as HTMLElement;
    if (child)
      track.scrollTo({
        left: child.offsetLeft,
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
      });
  }
  function position() {
    const step = (track.children[1] as HTMLElement)?.offsetLeft;
    current = step ? Math.round(track.scrollLeft / step) : 0;
  }
</script>

<div class={['phone', { interactive }]}>
  <div class="statusbar"><b>9:41</b><i></i><span><Signal /><Wifi /><BatteryFull /></span></div>
  <div class="profile">
    <ChevronLeft /><img alt="" src="/florist/1.jpg" /><strong>{username || 'petal.studio'}</strong><Phone
    /><Video />
  </div>
  <div class="chat">
    <div class="line-time">Today 9:41 AM</div>
    <div class="question">
      {text ||
        (flow.trigger === 'keyword' && flow.match !== 'excludes' && keywords(flow)[0]) ||
        'Can I see your bouquets?'}
    </div>
    {#if flow.greeting.trim()}<div class="answer">{flow.greeting}</div>{/if}
    {#if flow.cards.length}
      <div
        class="rail"
        {@attach (node) => {
          track = node;
        }}
        onscroll={position}
      >
        {#each flow.cards as card (card)}
          <div class="bubble">
            <img alt={card.title} src={card.imageUrl} draggable="false" />
            <div class="copy">
              <b>{card.title}</b>{#if card.subtitle}<p>{card.subtitle}</p>{/if}
            </div>
            {#each card.buttons as b (b)}<a
                href={b.url}
                target="_blank"
                rel="external noopener noreferrer"
              >
                {b.title}
              </a>{/each}
          </div>
        {/each}
      </div>
      {#if flow.cards.length > 1}
        <div class="dots">
          <button
            class="icon"
            aria-label="Previous card"
            disabled={!current}
            onclick={() => visit(current - 1)}
          >
            <ChevronLeft />
          </button>
          {#each flow.cards as card, i (card)}<button
              aria-label={'Show card ' + (i + 1)}
              class={{ on: i === current }}
              onclick={() => visit(i)}
            ></button>{/each}
          <button
            class="icon"
            aria-label="Next card"
            disabled={current >= flow.cards.length - 1}
            onclick={() => visit(current + 1)}
          >
            <ChevronRight />
          </button>
        </div>
      {/if}
    {:else if !flow.greeting.trim()}<p class="empty">Your reply will appear here.</p>{/if}
  </div>
  <button class="composer" disabled={!tryIt} onclick={tryIt}>
    <span><Camera /></span>Message…<Mic /><Photo /><Sticker /><Heart />
  </button>
  <div class="home"></div>
</div>

<style>
  .phone {
    width: min(100%, 323px);
    position: relative;
    border: 5px solid #303037;
    box-shadow:
      0 0 0 1px #484751,
      0 22px 60px #0006,
      inset 0 0 0 2px #050507;
    overflow: hidden;
    background: #0b0b0e;
    color: #fcfcff;
    border-radius: 41px;
    display: flex;
    flex-direction: column;
    height: clamp(520px, calc(100dvh - 234px), 656px);
    font-size: 13px;
    line-height: 1.4;
    padding: 0 2px;
    isolation: isolate;
  }
  .statusbar,
  .statusbar span,
  .profile,
  .composer,
  .dots {
    display: flex;
    align-items: center;
  }
  .statusbar {
    padding: 11px 20px 9px 25px;
    justify-content: space-between;
    font-size: 12px;
  }
  .statusbar i {
    position: absolute;
    left: 50%;
    transform: translateX(-50%);
    background: #000;
    width: 83px;
    height: 21px;
    border-radius: 20px;
  }
  .statusbar span {
    gap: 4px;
  }
  .statusbar :global(svg) {
    width: 14px;
    height: 14px;
    stroke-width: 2.5;
  }
  .statusbar :global(svg:last-child) {
    width: 19px;
    height: 19px;
  }
  .profile {
    padding: 6px 15px 10px 9px;
    gap: 11px;
    border-bottom: 1px solid #252529;
  }
  .profile img {
    width: 30px;
    height: 30px;
    object-fit: cover;
    border-radius: 50%;
  }
  .profile strong {
    font-size: 14px;
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .profile :global(svg) {
    width: 20px;
    height: 20px;
  }
  .chat {
    flex: 1;
    overflow: auto;
    scrollbar-width: thin;
    scrollbar-color: #353539 transparent;
    padding-bottom: 6px;
  }
  .line-time {
    text-align: center;
    font-size: 10px;
    color: #98989f;
    margin: 16px auto 12px;
  }
  .question,
  .answer,
  .bubble {
    border-radius: 18px;
    background: #252528;
    overflow-wrap: anywhere;
  }
  .question,
  .answer {
    padding: 9px 13px;
    max-width: 81%;
    width: fit-content;
    white-space: pre-wrap;
  }
  .question {
    background: linear-gradient(115deg, #8343fc, #6339f6);
    margin: 0 12px 14px auto;
  }
  .answer {
    margin: 0 0 6px 12px;
  }
  .rail {
    display: flex;
    gap: 8px;
    position: relative;
    overflow-x: auto;
    scroll-snap-type: x mandatory;
    scrollbar-width: none;
    margin-left: 12px;
  }
  .rail::after {
    content: '';
    flex: 0 0 calc(20% - 16px);
  }
  .bubble {
    flex: 0 0 80%;
    scroll-snap-align: start;
    overflow: hidden;
    border-radius: 15px;
    padding-bottom: 8px;
    align-self: flex-start;
  }
  .bubble img {
    width: 100%;
    aspect-ratio: 1.91;
    object-fit: cover;
  }
  .copy {
    padding: 10px 12px;
  }
  .copy p {
    font-size: 12px;
    color: #c6c5cb;
    line-height: 1.35;
    margin: 3px 0 0;
  }
  .bubble a {
    display: block;
    margin: 2px 8px 0;
    border-radius: 8px;
    color: white;
    text-align: center;
    padding: 7px 2px;
    background: #3c3c41;
    font-weight: 600;
    font-size: 12px;
  }
  .bubble a:hover {
    background: #505057;
  }
  .dots {
    justify-content: center;
    gap: 6px;
    padding: 5px 0;
  }
  .dots button:not(.icon) {
    height: 6px;
    width: 6px;
    min-width: 0;
    border-radius: 100%;
    background: #47474d;
    padding: 0;
    min-height: 0;
  }
  .dots button.on {
    background: #b99bf7;
  }
  .dots .icon {
    width: 24px;
    min-height: 24px;
    height: 24px;
  }
  .composer {
    margin: 6px 10px 0;
    gap: 10px;
    padding: 5px 10px 5px 5px;
    border-radius: 22px;
    background: #202024;
    color: #a6a6ae;
    font-weight: 400;
    font-size: 12px;
    opacity: 1;
  }
  .composer span {
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    background: #7441fc;
    border-radius: 50%;
  }
  .composer :global(svg) {
    color: white;
    width: 17px;
    height: 17px;
  }
  .composer > :global(svg:first-of-type) {
    margin-left: auto;
  }
  .home {
    align-self: center;
    width: 100px;
    height: 4px;
    margin: 12px 0 7px;
    background: white;
    border-radius: 5px;
  }
  .interactive {
    height: min(650px, calc(100dvh - 180px));
  }
  @media (max-height: 800px) {
    .line-time {
      margin: 7px 0;
    }
    .bubble img {
      max-height: 101px;
    }
    .question {
      margin-bottom: 8px;
    }
    .copy {
      padding: 7px 10px;
    }
    .answer {
      font-size: 12px;
    }
  }
</style>
