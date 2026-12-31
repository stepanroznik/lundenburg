import type { Film } from './model.js';

// Contacts follow the locked, cached performances (word alignment reviewed).
// Keep Foley and the illustrated action on the same timeline.
export const parcelStarts = [1.6, 3.7, 5.8, 7.9] as const;

/** "Ein Geschenk zu viel": one shared beat sheet for the drawing and its Foley (seconds). */
export const presentsBeats = {
  step: .5, reach: .4, lift: .35, windUp: .2, flick: .1, flight: .5,
  /** Each gift lands on his spines this long after its start. */
  landAfter: 2.05,
  buckle: 10,
  tries: [11.1, 12.8] as const,
  lookUp: 14.5, lean: 14.95, catch: 15.6, setDown: 16.05, placed: 16.55,
  crouch: 16.75, launch: 17.1, gone: 17.65,
  dive: 18.35, grab: 19.3, rise: 19.42, away: 20.5,
} as const;

/** "Weihnachten am Kamin": three set-ups and a pull-back; the drawing and the Foley share these seconds. */
export const fireplaceBeats = {
  yawn: 1.6, pushIn: 2.5, blink: 3.2, droop: 4.2, jerk: 5.4, lean: 6.4, pushedIn: 7.6,
  notice: 8.3, accept: 9.2, pullBack: 9.1, pulledBack: 11.3,
  enter: 10.4, arrive: 12.3, spread: 12.5, spreadEnd: 13.9, twinkle: 14.1,
  wideOut: 14.2, sleepKnurpsi: 14.2, toChair: 14.5, sleepSisi: 14.9, hop: 15.3, sleepSchalinka: 15.5,
  seated: 15.85, ownBlanket: 16.1, sleepJez: 17.1, wide: 18.4, end: 20.5,
} as const;

/** Map chapters start at these lines; looked up by text so script edits cannot shift the art. */
export const christmasMapMarks = {
  czech: 'Tady je Česko.',
  slovakia: 'A k nám na Slovensko',
  christkind: 'Und bei uns in Österreich',
  germany: 'In vielen Familien in Deutschland',
  finland: 'Ve Finsku',
  poland: 'A v Polsku',
  tio: 'A teď Katalánsko',
  feeding: 'Děti mu před Vánoci',
  taps: 'O Vánocích zpívají',
  surprise: 'Počkej. Vykaká?',
  ending: 'Jede Familie feiert',
  star: 'A já už musím na cestu',
  wardrobe: 'Ta ukazuje do skříně',
} as const;
export type ChristmasMapMark = keyof typeof christmasMapMarks;
export function christmasMapCue(film: Film, mark: ChristmasMapMark) {
  const index = film.cues.findIndex(c => c.text.startsWith(christmasMapMarks[mark]));
  if (index < 0) throw new Error(`Christmas map line missing: ${christmasMapMarks[mark]}`);
  return index;
}
export type MapSlide = 'europe' | 'czech' | 'slovakia' | 'christkind' | 'germany' | 'finland' | 'poland' | 'tio' | 'tio-feed' | 'tio-blanket' | 'tio-treats' | 'ending';
/** The projector room: when each slide clunks in, and the beats of the taps, the treats and the navigation star. */
export function christmasMapBeats(film: Film) {
  const at = (mark: ChristmasMapMark) => film.cues[christmasMapCue(film, mark)]!;
  const start = (mark: ChristmasMapMark) => at(mark).from / film.fps;
  const end = (mark: ChristmasMapMark) => (at(mark).from + at(mark).frames) / film.fps;
  const intro = film.cues[1]!, introStart = intro.from / film.fps, introLength = intro.frames / film.fps;
  const taps = [1.65, 2.35, 3.05].map(t => start('taps') + t), treats = start('taps') + 4.96;
  const feeding = start('feeding'), feedLength = end('feeding') - feeding;
  // "Koukej na moji kouzelnou mapu!" begins about two thirds into his second line.
  const slides: { at: number; slide: MapSlide }[] = [
    { at: introStart + introLength * .64, slide: 'europe' },
    { at: start('czech') - .2, slide: 'czech' }, { at: start('slovakia') + .3, slide: 'slovakia' },
    { at: start('christkind') + .3, slide: 'christkind' }, { at: start('germany') + .3, slide: 'germany' },
    { at: start('finland') - .2, slide: 'finland' }, { at: start('poland') - .2, slide: 'poland' },
    { at: start('tio') - .2, slide: 'tio' }, { at: feeding - .2, slide: 'tio-feed' },
    { at: feeding + feedLength * .48, slide: 'tio-blanket' }, { at: treats, slide: 'tio-treats' },
    { at: start('ending') + .3, slide: 'ending' },
  ];
  const projectorOff = start('star') + .3;
  // The star swings round in the pause after "správný směr", before Schalinka's reply.
  return { slides, projectorOn: slides[0]!.at, projectorOff, taps, treats, starTurns: end('star') + .6 };
}
