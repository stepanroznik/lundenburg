import fs from 'node:fs';
import path from 'node:path';
import { loadWeatherConfig, type WeatherConfig } from '../../weather/config.js';
import type { SpeechAsset } from '../../weather/model.js';
import { cacheHash, speechParameters, speechRoot, type SpeechAtom } from '../../weather/speech.js';
import type { TrailerSpec } from './plan.js';

const csHours = ['nula', 'jednu', 'dvě', 'tři', 'čtyři', 'pět', 'šest', 'sedm', 'osm', 'devět', 'deset', 'jedenáct', 'dvanáct', 'třináct',
  'čtrnáct', 'patnáct', 'šestnáct', 'sedmnáct', 'osmnáct', 'devatenáct', 'dvacet', 'dvacet jedna', 'dvacet dva', 'dvacet tři'];
const csUnits = ['', 'jedna', 'dva', ...csHours.slice(3, 20)];
const csTens = ['', '', 'dvacet', 'třicet', 'čtyřicet', 'padesát'];
const skHours = ['nultej', 'prvej', 'druhej', 'tretej', 'štvrtej', 'piatej', 'šiestej', 'siedmej', 'ôsmej', 'deviatej', 'desiatej', 'jedenástej',
  'dvanástej', 'trinástej', 'štrnástej', 'pätnástej', 'šestnástej', 'sedemnástej', 'osemnástej', 'devätnástej', 'dvadsiatej',
  'dvadsiatej prvej', 'dvadsiatej druhej', 'dvadsiatej tretej'];
const skUnits = ['', 'jeden', 'dva', 'tri', 'štyri', 'päť', 'šesť', 'sedem', 'osem', 'deväť', 'desať', 'jedenásť', 'dvanásť', 'trinásť',
  'štrnásť', 'pätnásť', 'šestnásť', 'sedemnásť', 'osemnásť', 'devätnásť'];
const skTens = ['', '', 'dvadsať', 'tridsať', 'štyridsať', 'päťdesiat'];

const minutes = (value: number, units: string[], tens: string[], space: string): string =>
  value < 10 ? `nula ${units[value]}` : value < 20 ? units[value]! : [tens[Math.floor(value / 10)], units[value % 10]].filter(Boolean).join(space);

/** The time sentence as the presenter says it. Digits are misread in Czech and Slovak, so those are written out. */
export function spokenTime(trailer: Pick<TrailerSpec, 'language' | 'time' | 'line' | 'timeAt'>): string {
  const hour = Number(trailer.time.slice(0, 2)), minute = Number(trailer.time.slice(3));
  if (trailer.language === 'cs') {
    const preposition = /^Dnes (ve?) /.exec(trailer.line.slice(trailer.timeAt))![1]!;
    const unit = hour === 1 ? 'hodinu' : hour >= 2 && hour <= 4 ? 'hodiny' : 'hodin';
    return `Dnes ${preposition} ${csHours[hour]} ${minute ? minutes(minute, csUnits, csTens, ' ') : unit}.`;
  }
  if (trailer.language === 'sk') return `Dnes o ${skHours[hour]} ${minute ? minutes(minute, skUnits, skTens, '') : 'hodine'}.`;
  return trailer.line.slice(trailer.timeAt);
}

/**
 * The show's sentence and the time are recorded separately. A changed schedule
 * then needs only a new time, which every trailer of that presenter can share.
 */
export function trailerSpeechAtoms(trailer: TrailerSpec): [lead: SpeechAtom, time: SpeechAtom] {
  const atom = (text: string): SpeechAtom => ({ id: trailer.id, presenter: trailer.presenter, language: trailer.language, text, purpose: 'reaction', period: 'current' });
  return [atom(trailer.line.slice(0, trailer.timeAt - 1)), atom(spokenTime(trailer))];
}

export function trailerHasSpeech(trailer: TrailerSpec, config: WeatherConfig = loadWeatherConfig()): boolean {
  return trailerSpeechAtoms(trailer).every(atom => {
    const key = cacheHash(speechParameters(atom, config));
    return fs.existsSync(path.join(speechRoot, key, 'asset.json')) && fs.existsSync(path.join(speechRoot, key, 'speech.wav'));
  });
}

const pause = .24;
export interface SpokenPart { audio: string; from: number; to: number }
export interface TrailerSpeech { parts: [SpokenPart, SpokenPart]; duration: number; timeStart: number; cues: SpeechAsset['cues'] }

/** Put the two recordings behind each other with a natural pause, without their leading and trailing silence. */
export function joinTrailerSpeech(lead: SpeechAsset, time: SpeechAsset): TrailerSpeech {
  const spoken = ({ audio, duration, cues }: SpeechAsset): SpokenPart => {
    const active = cues.filter(cue => cue.end > cue.start && cue.value !== 'rest');
    if (!audio || !active.length) throw new Error('Trailer narration has no audio or aligned speech');
    return { audio, from: Math.max(0, active[0]!.start - .055), to: Math.min(duration, active.at(-1)!.end + .11) };
  };
  const parts: [SpokenPart, SpokenPart] = [spoken(lead), spoken(time)];
  const timeStart = parts[0].to - parts[0].from + pause;
  const shift = (cues: SpeechAsset['cues'], { from, to }: SpokenPart, offset: number) => cues.filter(cue => cue.end > from && cue.start < to)
    .map(cue => ({ ...cue, start: Math.max(from, cue.start) - from + offset, end: Math.min(to, cue.end) - from + offset }));
  return { parts, timeStart, duration: timeStart + parts[1].to - parts[1].from,
    cues: [...shift(lead.cues, parts[0], 0), ...shift(time.cues, parts[1], timeStart)] };
}
