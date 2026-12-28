import { AbsoluteFill, Audio, staticFile, useCurrentFrame } from 'remotion';
import type { Film } from '../model.js';
import { Ident, SceneEnding } from './Logo.js';
import { SilentScene } from './Silent.js';
import { VoicedScene } from './Voiced.js';

export interface SkitProps extends Record<string, unknown> { film: Film; }
export function Intermission({ film }: SkitProps) {
  const frame = useCurrentFrame();
  const logo = frame >= film.logoFrom;
  const at = Math.min(frame, film.logoFrom - 1);
  const scene = film.skit.kind === 'silent' ? <SilentScene film={film} frame={at}/> : <VoicedScene film={film} frame={at}/>;
  return <AbsoluteFill style={{ fontFamily: 'Fredoka, sans-serif', background: '#fffcf4' }}>
    {film.skit.kind === 'ident' ? <Ident frame={frame}/> :
      logo ? <SceneEnding frame={frame - film.logoFrom} {...(film.skit.fact ? { fact: film.skit.fact } : {})}>{scene}</SceneEnding> :
      <svg viewBox="0 0 1920 1080" width="100%" height="100%">
        {scene}
      </svg>}
    <Audio src={staticFile(`intermissions/audio/${film.skit.id}${film.preview?'.preview':''}.wav`)}/>
  </AbsoluteFill>;
}
