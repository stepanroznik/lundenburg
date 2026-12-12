import type { TrailerLanguage } from './plan.js';

export const trailerFps = 30;

export function trailerTimeLabel(language: TrailerLanguage, time: string): string {
  const day = { de: 'Heute', cs: 'Dnes', sk: 'Dnes', en: 'Today' }[language];
  if (language !== 'en') return `${day} ${time}`;
  const hour = Number(time.slice(0, 2));
  return `${day} ${hour % 12 || 12}:${time.slice(3)} ${hour < 12 ? 'am' : 'pm'}`;
}
