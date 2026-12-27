import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ChannelIcon } from '../src/characters/Mark.js';
import { markStart, ribbonStrands } from '../src/characters/ribbon.js';

test('the on-air logo file is generated from the same ribbon as the films', () => {
  assert.equal(fs.readFileSync('assets/logo/lkp-logo.svg', 'utf8'), `${renderToStaticMarkup(React.createElement(ChannelIcon))}\n`,
    'run npm run branding:logo after changing the ribbon');
});

test('the ribbon can be drawn on, always with five stripes and finite geometry', () => {
  assert.equal(ribbonStrands(markStart, markStart).length, 0);
  assert.equal(ribbonStrands().length, 3);
  for (let p = 0; p <= 1; p += .05) for (const strand of ribbonStrands(0, p)) {
    assert.equal(strand.stripes.length, 5);
    assert.ok(!/NaN|Infinity/.test(strand.edge + strand.stripes.map(s => s.d).join('')));
  }
});
