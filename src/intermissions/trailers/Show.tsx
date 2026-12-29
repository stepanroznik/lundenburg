import { AbsoluteFill, OffthreadVideo, interpolate, staticFile, useCurrentFrame } from 'remotion';
import { Character } from '../../characters/Character.js';
import type { MouthCue } from '../../weather/model.js';
import { Logo } from '../video/Logo.js';
import type { TrailerSpec } from './plan.js';
import { trailerBadge, trailerFps, trailerTimeLabel } from './display.js';

export interface TrailerProps extends Record<string, unknown> {
  trailer: TrailerSpec;
  leadFrames: number;
  logoFrom: number;
  announcementFrame: number;
  cues: MouthCue[];
}

const cream = '#fffdf7', teal = '#004f4f', yellow = '#fdbf11';

export function Trailer({ trailer, leadFrames, logoFrom, announcementFrame, cues }: TrailerProps) {
  const frame = useCurrentFrame();
  // A subtitle after a dash is spoken, but would crowd the picture on screen.
  const title = trailer.title.split(' – ')[0]!;
  const speaking = (frame - leadFrames) / trailerFps;
  const mouth = cues.find(cue => cue.start <= speaking && speaking < cue.end)?.value ?? 'rest';
  const ramp = (from: number, length: number) => interpolate(frame, [from, from + length], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const appear = ramp(0, 9), reveal = ramp(announcementFrame - 4, 12), finish = ramp(logoFrom, 7);
  const gesture = Math.sin(reveal * Math.PI);
  return <AbsoluteFill style={{ background: cream, fontFamily: 'Fredoka, sans-serif' }}>
    {finish < 1 && <AbsoluteFill style={{ opacity: appear }}>
      <div style={{ position: 'absolute', top: 62, left: 84, maxWidth: 1180, padding: '16px 40px 22px', borderRadius: 40,
        background: teal, color: '#fffcf4', fontSize: title.length > 24 ? 60 : 78, fontWeight: 620, lineHeight: 1.05 }}>
        {trailer.announcement && <span style={{ color: yellow, marginRight: 24 }}>{trailerBadge(trailer.language, trailer.announcement.kind)}</span>}
        {title}
      </div>
      {/* The show plays on its own screen, so it never competes with the presenter. */}
      <div style={{ position: 'absolute', left: 84, top: 212, width: 1168, height: 657, boxSizing: 'content-box',
        border: `14px solid ${teal}`, borderRadius: 48, overflow: 'hidden', background: teal }}>
        <OffthreadVideo src={staticFile('footage.mp4')} muted style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}/>
      </div>
      <svg viewBox="0 0 1920 1080" width="100%" height="100%" style={{ position: 'absolute' }}>
        <path d="M1130 1080Q1230 945 1470 930q270-22 450 62v88z" fill={teal}/>
        <path d="M1250 1080Q1350 1000 1530 988q230-10 390 72v20z" fill="#02aafd" opacity=".8"/>
        <ellipse cx="1590" cy="1000" rx="190" ry="24" fill="#00282a" opacity=".4"/>
        <g transform="translate(1590 441) scale(1.85)">
          <Character id={trailer.presenter} frame={frame} mouth={mouth} grounded
            emotion="happy" look={-1 - 4 * gesture} tilt={Math.sin(frame / 31) * 2 - 3 * gesture}
            arm={78 - 13 * gesture} leftArm={-10 + 37 * gesture} bend={-2 * gesture}/>
        </g>
      </svg>
      <div style={{ position: 'absolute', left: 84, bottom: 40, padding: '14px 40px 20px', borderRadius: 44, background: yellow, color: teal,
        fontSize: 74, fontWeight: 650, opacity: reveal, transform: `translateY(${(1 - reveal) * 20}px)` }}>{trailerTimeLabel(trailer.language, trailer.time)}</div>
    </AbsoluteFill>}
    {finish > 0 && <AbsoluteFill style={{ opacity: finish }}><Logo frame={frame - logoFrom} entrance/></AbsoluteFill>}
  </AbsoluteFill>;
}
