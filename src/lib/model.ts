import type { Card } from './server/carousel.ts';

export const modes = {
  contains: 'Message contains',
  exactly: 'Message is',
  word: 'Contains a whole word',
  starts: 'Message begins with',
  excludes: 'Doesn’t contain'
};
export type Flow = {
  name: string;
  trigger: 'default' | 'keyword';
  keywords: string;
  match: keyof typeof modes;
  daily: boolean;
  skipStory: boolean;
  greeting: string;
  cards: Card[];
};
export type Automation = {
  id: string;
  draft: Flow;
  published?: Flow;
  active: boolean;
  account?: string;
};
export const blankCard = (): Card => ({ title: '', subtitle: '', imageUrl: '', buttons: [] });
export function newFlow(): Flow {
  return {
    name: 'Untitled automation',
    trigger: 'keyword',
    match: 'contains',
    keywords: '',
    daily: true,
    skipStory: true,
    greeting: '',
    cards: []
  };
}
export function keywords(flow: Flow) {
  return flow.keywords
    .split(',')
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
}
export function selectFlow(automations: Automation[], text: string, story: boolean, drafts = false) {
  const available = automations.flatMap(({ id, draft, published, active }) => {
    const flow = drafts ? draft : active && published;
    return flow && !(story && flow.skipStory) ? [{ id, flow }] : [];
  });
  const message = text.toLowerCase();
  return (
    available.find(({ flow }) => {
      if (flow.trigger !== 'keyword' || !message) return false;
      const words = keywords(flow);
      if (!words.length) return false;
      if (flow.match === 'excludes') return words.every((word) => !message.includes(word));
      return words.some((word) => {
        if (flow.match === 'exactly') return message === word;
        if (flow.match === 'starts') return message.startsWith(word);
        if (flow.match === 'word') {
          for (let i = message.indexOf(word); i !== -1; i = message.indexOf(word, i + 1)) {
            if (
              !/[\p{L}\p{N}_]$/u.test(message.slice(0, i)) &&
              !/^[\p{L}\p{N}_]/u.test(message.slice(i + word.length))
            )
              return true;
          }
          return false;
        }
        return message.includes(word);
      });
    }) ?? available.find(({ flow }) => flow.trigger === 'default')
  );
}
export function status(item: Automation, ready: boolean) {
  return !item.published
    ? 'Draft'
    : !item.active
      ? 'Paused'
      : !item.account
        ? 'Test only'
        : ready
          ? 'Live'
          : 'Offline';
}
export const changed = (item: Automation) =>
  !!item.published && JSON.stringify(item.published) !== JSON.stringify(item.draft);
export function sample() {
  const draft: Flow = {
    ...newFlow(),
    name: 'Bouquet showcase',
    trigger: 'default',
    greeting: 'Hi there! 🌷 Here are a few of our favorite bouquets. Tap one to see more!',
    cards: ['Pink Lemonade · $45', 'Wild Garden · $60', 'Blush Tulips · $55'].map((title, i) => ({
      title,
      subtitle: [
        'A bright mix of pink roses and yellow blooms.',
        'Seasonal blooms and fresh greenery.',
        'Pink tulips in a ceramic vase.'
      ][i],
      imageUrl: '/florist/' + i + '.jpg',
      buttons: [
        {
          title: 'View bouquet',
          url: 'https://example.com/bouquets/' + ['pink-lemonade', 'wild-garden', 'blush-tulips'][i]
        }
      ]
    }))
  };
  return { id: 'florist', draft, active: false };
}

export function greetingTooLong(text: string) {
  return new TextEncoder().encode(text.trim()).length > 1000;
}
