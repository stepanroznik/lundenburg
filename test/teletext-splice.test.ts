import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { spliceTeletextSubtitles } from '../src/teletext-splice.js';

test('teletext follows physical ranges across cuts and clips crossing cues', () => {
  const captions = { language: 'de', cues: [
    { fromMs: 1200, toMs: 2200, text: 'before' },
    { fromMs: 2800, toMs: 5200, text: 'crosses' },
    { fromMs: 3200, toMs: 4000, text: 'removed' },
    { fromMs: 5300, toMs: 5800, text: 'after' },
  ] };
  assert.deepEqual(spliceTeletextSubtitles(captions, [{ fromMs: 1000, toMs: 3000 }, { fromMs: 5000, toMs: 6000 }]), {
    language: 'de', cues: [
      { fromMs: 1200, toMs: 2200, text: 'before' },
      { fromMs: 2800, toMs: 3000, text: 'crosses' },
      { fromMs: 3000, toMs: 3200, text: 'crosses' },
      { fromMs: 3300, toMs: 3800, text: 'after' },
    ],
  });
});

test('teletext handles nonzero resumed seek and unavailable captions', () => {
  assert.equal(spliceTeletextSubtitles(undefined, [{ fromMs: 8000, toMs: 9000 }]), undefined);
  assert.deepEqual(spliceTeletextSubtitles({ language: 'cs', cues: [{ fromMs: 7500, toMs: 8500, text: 'cue' }] },
    [{ fromMs: 8000, toMs: 9000 }]), { language: 'cs', cues: [{ fromMs: 8000, toMs: 8500, text: 'cue' }] });
});
