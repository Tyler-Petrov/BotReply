// https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/messaging-api/generic-template/
export type Card = {
  title: string;
  subtitle?: string;
  imageUrl: string;
  buttons: { title: string; url: string }[];
};

function label(value: string, limit: number) {
  const text = value.trim();
  if (!text || Array.from(text).length > limit) throw new Error(`Enter 1–${limit} characters`);
  return text;
}

function link(value: string) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Use an HTTPS link without credentials');
  return url.href;
}

export function carousel(recipientId: string, cards: Card[]) {
  if (!recipientId.trim()) throw new Error('Missing Instagram recipient ID');
  if (cards.length < 1 || cards.length > 10) throw new Error('Use 1–10 cards');
  const elements = cards.map((card) => {
    if (card.buttons.length > 3) throw new Error('Use up to 3 buttons per card');
    return {
      title: label(card.title, 80),
      ...(card.subtitle?.trim() && { subtitle: label(card.subtitle, 80) }),
      image_url: link(card.imageUrl),
      ...(card.buttons.length && { buttons: card.buttons.map((button) => ({
        type: 'web_url' as const,
        title: label(button.title, 20),
        url: link(button.url)
      })) })
    };
  });
  return {
    recipient: { id: recipientId },
    message: { attachment: { type: 'template', payload: { template_type: 'generic', elements } } }
  };
}
