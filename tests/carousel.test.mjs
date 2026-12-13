import test from 'node:test';
import assert from 'node:assert/strict';
import { carousel } from '../src/lib/server/carousel.ts';

const button = {title:'See details', url:'https://example.com/item'};
const card = { title:'Tulips', imageUrl:'https://example.com/tulips.jpg', buttons:[button] };
test('creates the Instagram generic template with cards in order', () => {
  const out = carousel('123', [card, {...card, title:'Roses', subtitle:'Fresh', buttons:[]}]);
  assert.deepEqual(out, {recipient:{id:'123'},message:{attachment:{type:'template',payload:{template_type:'generic',elements:[
    {title:'Tulips', image_url:card.imageUrl, buttons:[{...button, type:'web_url'}]},
    {title:'Roses', subtitle:'Fresh', image_url:card.imageUrl}
  ]}}}});
});
test('allows 10 cards with 3 buttons each', () => {
  const cards = Array(10).fill({...card,buttons:Array(3).fill(button)});
  assert.equal(carousel('123',cards).message.attachment.payload.elements.length,10);
});
test('rejects invalid sizes and links', () => {
  for (const cards of [[],Array(11).fill(card),[{...card,buttons:Array(4).fill(button)}],
    [{...card,title:' '}],[{...card,subtitle:'a'.repeat(81)}],[{...card,imageUrl:'data:text/plain,Hello'}],
    [{...card,buttons:[{...button,url:'javascript:void(0)'}]}]]) {
    assert.throws(()=>carousel('123',cards));
  }
});
