import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {Character, type CharacterProps} from '../src/characters/Character.js';

const draw = (props: CharacterProps) => renderToStaticMarkup(createElement(Character, props));

test('Sisi keeps both irises inside the eye outlines and pupils inside the irises', () => {
  for (const look of [-12, -6, 0, 4, 7, 12]) {
    const svg = draw({id: 'sisi', frame: 0, look});
    const centres = (radius: number) => Array.from(
      svg.matchAll(/<ellipse cx="([^"]+)" cy="[^"]+" rx="([^"]+)"/g),
    ).filter(match => Number(match[2]) === radius).map(match => Number(match[1]));
    const whites = centres(20), irises = centres(14), pupils = centres(9);
    assert.deepEqual([whites.length, irises.length, pupils.length], [2, 2, 2]);
    for (const i of [0, 1]) {
      assert.ok(Math.abs(whites[i]! - irises[i]!) <= 3);
      assert.ok(Math.abs(irises[i]! - pupils[i]!) <= 3);
    }
  }
  assert.doesNotMatch(draw({id: 'sisi', frame: 132}), /#279bd8/);
});

test('speech keeps the mouth anchored through blinks and changes of expression', () => {
  for (const id of ['sisi', 'schalinka', 'haluschka'] as const) {
    const anchor = id === 'schalinka' ? 'translate(12 54)' : 'translate(0 54)';
    for (const mouth of ['rest', 'closed', 'open', 'round', 'wide', 'teeth'] as const) {
      for (const frame of [0, 132]) {
        const svg = draw({id, frame, mouth, emotion: frame ? 'thinking' : 'happy'});
        const lips = svg.split(`transform="${anchor}"`)[1];
        assert.ok(lips, `${id} lost the mouth anchor in ${mouth}`);
        assert.equal(lips.includes('#654443'), mouth !== 'rest' && mouth !== 'closed');
        assert.equal(lips.includes('#d99691'), ['open', 'round', 'wide'].includes(mouth));
      }
    }
  }
});
