import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectFlow, sample, newFlow } from '../src/lib/model.ts';

const rules = (match, keywords = 'hi, lilies') => [
  { id: 'k', draft: { ...newFlow(), match, keywords } },
  sample()
];
test('Instagram keyword modes ignore case and match comma-separated alternatives', () => {
  for (const [match, yes, no] of [
    ['contains', 'Within', 'hey'],
    ['word', 'Hi!', 'this'],
    ['word', 'Lilies?', 'liliesé'],
    ['exactly', 'HI', 'hi!'],
    ['starts', 'HI THERE', 'say hi'],
    ['excludes', 'hey', 'white lilies']
  ]) {
    assert.equal(selectFlow(rules(match), yes, false, true).id, 'k');
    assert.equal(selectFlow(rules(match), no, false, true).id, 'florist');
  }
});
test('the first eligible keyword wins before the fallback, including for stories', () => {
  const list = [sample(), rules('contains')[0], { ...rules('contains', 'hi')[0], id: 'next' }];
  assert.equal(selectFlow(list, 'hi', false, true).id, 'k');
  assert.equal(selectFlow(list, 'hi', true, true), undefined);
  list[2].draft.skipStory = false;
  assert.equal(selectFlow(list, 'hi', true, true).id, 'next');
  assert.equal(selectFlow(list, 'hi', false), undefined);
});
test('repeated fragments do not create word boundaries', () => {
  for (const text of ['catcat', 'bobcatcat', 'catcatfish'])
    assert.equal(selectFlow(rules('word', 'cat'), text, false, true).id, 'florist');
  assert.equal(selectFlow(rules('word', 'cat'), 'catcat cat!', false, true).id, 'k');
});
