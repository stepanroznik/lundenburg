import path from 'node:path';
import { writeFoley, type Score } from '../intermissions/foley.js';
import type { Note } from '../intermissions/ident-music.js';

const line = (instrument: Note['instrument'], midis: number[], at: number, gap: number, level: number): Note[] =>
  midis.map((midi, i) => ({ instrument, midi, at: at + i * gap, level, pan: -.35 + .7 * i / Math.max(1, midis.length - 1) }));
/** The show's tune, in the key and on the kalimba of the channel ident. */
const tune: Score = { foley: [], notes: [
  ...line('bass', [48, 41, 43, 48], .05, .48, .3), ...line('kalimba', [67, 72, 76, 74, 77, 81, 79, 83], .05, .24, .26),
  ...line('marimba', [60, 65, 67], .05, .48, .14), ...line('kalimba', [72, 76, 79, 84], 1.97, .012, .2), ...line('celesta', [84, 88], 2.1, .14, .1),
] };
const scores: Record<string, [number, Score]> = {
  sting: [3, tune],
  outro: [3, { foley: [], notes: [...line('kalimba', [79, 76, 72, 74, 71, 67], .05, .22, .24), ...line('bass', [41, 43, 48], .05, .66, .28), ...line('kalimba', [60, 67, 72, 76], 1.4, .03, .22), ...line('celesta', [84, 79, 84], 1.6, .2, .09)] }],
  'weather-period': [1.5, { foley: [], notes: line('marimba', [67, 74], 0, .11, .24) }],
  'weather-handover': [1.5, { foley: [], notes: line('kalimba', [67, 71, 74, 79], 0, .1, .24) }],
  'weather-rain': [3.5, { foley: [{ sound: 'rain', at: 0, length: 3.3, level: .3 }], notes: [] }],
  'weather-thunder': [3.5, { foley: [{ sound: 'thunder', at: .2, level: .5 }, { sound: 'rain', at: 0, length: 3.3, level: .2 }], notes: [] }],
  'weather-wind': [3.5, { foley: [{ sound: 'wind', at: 0, length: 3.3, level: .35 }], notes: [] }],
  'weather-snow': [3.5, { foley: [], notes: line('celesta', [91, 86, 88, 83], .1, .42, .12) }],
  'weather-sun': [3.5, { foley: [{ sound: 'birds', at: 0, length: 3.2, level: .16 }], notes: [] }],
};
export function writeWeatherSounds(root: string): void { for (const [name, [seconds, score]] of Object.entries(scores)) writeFoley(name, seconds, score, path.join(root, `${name}.wav`)); }
