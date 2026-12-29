import type { TrailerLanguage } from './plan.js';

export const trailerFps = 30;

export function trailerTimeLabel(language: TrailerLanguage, time: string): string {
  const day = { de: 'Heute', cs: 'Dnes', sk: 'Dnes' }[language];
  return `${day} ${time}`;
}

export function trailerBadge(language: TrailerLanguage, kind: 'new-show' | 'new-season'): string {
  if (kind === 'new-show') return { de: 'Neu', cs: 'Novinka', sk: 'Novinka' }[language];
  return { de: 'Neue Folgen', cs: 'Nové díly', sk: 'Nové časti' }[language];
}
