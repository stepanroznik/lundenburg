import { AbsoluteFill, Audio, staticFile, useCurrentFrame } from 'remotion';
import type { Film } from '../model.js';
import { EndCard, Logo, wipeFrames } from './Logo.js';
import { SilentScene } from './Silent.js';
import { VoicedScene } from './Voiced.js';

export interface SkitProps extends Record<string, unknown> { film: Film; }
export function Intermission({ film }: SkitProps) {
  const frame = useCurrentFrame();
  const ident = film.skit.kind === 'ident', ending = frame - film.logoFrom;
  // The scene freezes on its last frame while the rainbow opens over it.
  const sceneFrame = Math.min(frame, film.logoFrom - 1);
  return <AbsoluteFill style={{ fontFamily: 'Fredoka, sans-serif', background: '#fffcf4' }}>
    {ident ? <Logo frame={frame} starts={film.cues.map(c=>c.from)}/> : <>
      {ending < wipeFrames && <svg viewBox="0 0 1920 1080" width="100%" height="100%">
        {film.skit.kind === 'silent' ? <SilentScene film={film} frame={sceneFrame}/> : <VoicedScene film={film} frame={sceneFrame}/>}
      </svg>}
      {ending >= 0 && <AbsoluteFill><EndCard frame={ending} {...(film.skit.fact ? { fact: film.skit.fact } : {})}/></AbsoluteFill>}
    </>}
    <Audio src={staticFile(`intermissions/audio/${film.skit.id}${film.preview?'.preview':''}.wav`)}/>
  </AbsoluteFill>;
}
