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
  closeUp: 2.8, nod1: 3.3, nod2: 3.95, lean: 4.4, notice: 5.05, accept: 5.5,
  blanket: 5.9, enter: 5.9, arrive: 6.9, spread: 7, spreadEnd: 7.9, twinkle: 8,
  toCushion: 8.15, pullBack: 8.6, sit: 8.75, sleep: 9.4, end: 11,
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
export function christmasMapBeats(film: Film) {
  const cue = (mark: ChristmasMapMark) => (film.cues[christmasMapCue(film, mark)]?.from ?? 0) / film.fps;
  const star = film.cues[christmasMapCue(film, 'star')]!;
  // The star swings round in the pause after "správný směr", before Schalinka's reply.
  return { taps: [1.65, 2.35, 3.05].map(t => cue('taps') + t),
    treats: cue('taps') + 4.96, starTurns: (star.from + star.frames) / film.fps + .6 };
}
