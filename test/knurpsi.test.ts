import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {Character} from '../src/characters/Character.js';
import type {Mouth} from '../src/characters/types.js';
import {Character as WeatherCharacter} from '../src/weather/video/Character.js';

const poses: Mouth[] = ['rest', 'closed', 'open', 'wide', 'round', 'teeth'];
const draw = (mouth: Mouth) => renderToStaticMarkup(createElement(Character, {
  id: 'knurpsi', frame: 0, mouth, grounded: true,
}));

function incisors(markup: string) {
  const paths = markup.match(/<path [^>]*fill="#fff7df"[^>]*>/g);
  assert.equal(paths?.length, 1, 'one joined pair of upper incisors');
  return paths[0];
}

test('Knurpsi moves the jaw around the same incisors in all six speech poses', () => {
  const pair = incisors(draw('rest'));
  const posesSeen = new Set<string>();
  for (const mouth of poses) {
    const markup = draw(mouth);
    assert.equal(incisors(markup), pair, mouth);
    const opening = markup.match(/<path d="([^"]+)" fill="#654443"/)?.[1];
    if (mouth === 'rest' || mouth === 'closed') assert.equal(opening, undefined);
    else assert.match(opening ?? '', /^M-15 46.* 15 46$/, mouth);
    posesSeen.add(markup);
  }
  assert.equal(posesSeen.size, poses.length);
});

test('Knurpsi keeps the same teeth when blinking, turning and presenting the weather', () => {
  const pair = incisors(draw('rest'));
  for (const mouth of poses) {
    const acting = createElement(Character, {
      id: 'knurpsi', frame: 133, mouth, emotion: 'unimpressed', tilt: 12, bend: -8, walk: true,
    });
    const presenting = createElement(WeatherCharacter, {
      id: 'knurpsi', frame: 42, mouth, state: 'rain', pointing: true,
    });
    assert.equal(incisors(renderToStaticMarkup(acting)), pair);
    assert.equal(incisors(renderToStaticMarkup(presenting)), pair);
  }
});
