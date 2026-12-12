import fs from 'node:fs';
import path from 'node:path';
import { loadWeatherConfig, type WeatherConfig } from '../../weather/config.js';
import { cacheHash, speechParameters, speechRoot, type SpeechAtom } from '../../weather/speech.js';
import type { TrailerSpec } from './plan.js';

export const trailerSpeechAtom = (trailer: TrailerSpec): SpeechAtom => ({
  id: trailer.id, presenter: trailer.presenter, language: trailer.language,
  text: trailer.line, purpose: 'reaction', period: 'current',
});

export function trailerHasSpeech(trailer: TrailerSpec, config: WeatherConfig = loadWeatherConfig()): boolean {
  const key = cacheHash(speechParameters(trailerSpeechAtom(trailer), config));
  return fs.existsSync(path.join(speechRoot, key, 'asset.json')) && fs.existsSync(path.join(speechRoot, key, 'speech.wav'));
}
