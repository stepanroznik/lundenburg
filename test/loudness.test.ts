import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { cachedLoudness, prepareLoudness } from '../src/loudness.js';
import { config } from './helpers.js';

test('normalizes quiet and loud assets offline, verifies the encoded track and invalidates replaced sources', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-loudness-'));
  const app = config(root);
  fs.mkdirSync(app.media.root);
  try {
    for (const [name, volume] of [['quiet', 0.15], ['loud', 6]] as const) {
      const file = path.join(app.media.root, `${name}.wav`);
      execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=620:sample_rate=48000:duration=2',
        '-af', `volume=${volume}`, file]);
      const stats = await prepareLoudness(file, app, { reserveBytes: 0 });
      assert.equal(stats.kind, 'normalized');
      assert.ok(Math.abs(stats.output!.integratedLufs! + 23) <= 1);
      assert.ok(stats.output!.truePeakDb! <= -1);
      assert.ok(Math.abs(stats.input!.integratedLufs! + 23) > 5);
      assert.equal(cachedLoudness(file, app)?.record.kind, 'normalized');
      assert.ok(cachedLoudness(file, app)?.audio && fs.existsSync(cachedLoudness(file, app)!.audio!));
      fs.utimesSync(file, new Date(0), new Date(0));
      assert.equal(cachedLoudness(file, app), undefined);
    }
    const silent = path.join(app.media.root, 'silence.wav');
    execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '1', silent]);
    assert.equal((await prepareLoudness(silent, app, { reserveBytes: 0 })).kind, 'silent');
    assert.equal(cachedLoudness(silent, app)?.audio, undefined);
    const transient = path.join(app.media.root, 'transient.wav');
    execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i',
      "aevalsrc=exprs='0.024*sin(2*PI*440*t)+0.88*between(mod(t,2),1.25,1.25015)':s=48000:d=6", transient]);
    const limited = await prepareLoudness(transient, app, { reserveBytes: 0 });
    assert.equal(limited.kind, 'normalized');
    assert.ok(limited.input!.truePeakDb! + (-23 - limited.input!.integratedLufs!) > -2);
    assert.ok(Math.abs(limited.output!.integratedLufs! + 23) <= 1);
    assert.ok(limited.output!.truePeakDb! <= -1);
  } finally { fs.rmSync(root, { force: true, recursive: true }); }
});
