import assert from 'node:assert/strict';
import { test } from 'node:test';
import { masterDurationMs, remeasureClips, type MediaProbe } from '../src/intermissions/publish.js';
import type { RotationClip } from '../src/intermissions/rotation.js';

const master = (seconds: string, width = 1920): MediaProbe => ({ format: { duration: seconds }, streams: [
  { codec_type: 'video', codec_name: 'h264', width, height: 1080, r_frame_rate: '30/1' },
  { codec_type: 'audio', codec_name: 'aac', channels: 2, sample_rate: '48000' },
] });
const clip = (id: string, durationMs: number): RotationClip =>
  ({ id, title: id, kind: 'voiced', mediaPath: `/films/${id}.mp4`, durationMs, languages: ['cs'], synopsis: '' });

test('carried-over publications take their length from the current master, not stored metadata', () => {
  // Reproduces 2026-11-29: the master was re-rendered to 20.8 s but the
  // publication still said 15.3 s, so playout cut the film off.
  const files: Record<string, MediaProbe> = { '/films/stale.mp4': master('20.843'), '/films/fresh.mp4': master('16.085') };
  const result = remeasureClips([clip('stale', 15317), clip('fresh', 16085)], file => files[file]!);
  assert.deepEqual(result.map(c => [c.id, c.durationMs]), [['stale', 20843], ['fresh', 16085]]);
});

test('a carried-over master outside the rotation profile is rejected', () => {
  assert.throws(() => masterDurationMs('/films/bad.mp4', () => master('20', 1280)), /Invalid final media profile/);
  assert.throws(() => masterDurationMs('/films/bad.mp4', () => master('N/A')), /Invalid final media profile/);
});
