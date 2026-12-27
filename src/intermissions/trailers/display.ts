import type { TrailerLanguage } from './plan.js';

export const trailerFps = 30;

export function trailerTimeLabel(language: TrailerLanguage, time: string): string {
  const day = { de: 'Heute', cs: 'Dnes', sk: 'Dnes', en: 'Today' }[language];
  if (language !== 'en') return `${day} ${time}`;
  const hour = Number(time.slice(0, 2));
  return `${day} ${hour % 12 || 12}:${time.slice(3)} ${hour < 12 ? 'am' : 'pm'}`;
}

export function trailerBadge(language: TrailerLanguage, kind: 'new-show' | 'new-season'): string {
  if (kind === 'new-show') return { de: 'Neu', cs: 'Novinka', sk: 'Novinka', en: 'New' }[language];
  return { de: 'Neue Folgen', cs: 'Nové díly', sk: 'Nové časti', en: 'New episodes' }[language];
}
