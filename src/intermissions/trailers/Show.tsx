import { AbsoluteFill, Freeze, OffthreadVideo, interpolate, staticFile, useCurrentFrame } from 'remotion';
import { Character } from '../../characters/Character.js';
import type { MouthCue } from '../../weather/model.js';
import { SceneEnding } from '../video/Logo.js';
import type { TrailerSpec } from './plan.js';
import { trailerBadge, trailerFps, trailerTimeLabel } from './display.js';

export interface TrailerProps extends Record<string, unknown> {
  trailer: TrailerSpec;
  leadFrames: number;
  logoFrom: number;
  announcementFrame: number;
  cues: MouthCue[];
}

export function Trailer({ trailer, leadFrames, logoFrom, announcementFrame, cues }: TrailerProps) {
  const frame = useCurrentFrame();
  const speaking = (frame - leadFrames) / trailerFps;
  const mouth = cues.find(cue => cue.start <= speaking && speaking < cue.end)?.value ?? 'rest';
  const appear = interpolate(frame, [0, 9], [0, 1], { extrapolateRight: 'clamp' });
  const reveal = interpolate(frame, [announcementFrame - 4, announcementFrame + 8], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const finish = interpolate(frame, [logoFrom, logoFrom + 7], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const gesture = Math.sin(reveal * Math.PI);
  return <AbsoluteFill style={{ background: '#fffcf4', fontFamily: 'Fredoka, sans-serif' }}>
    {finish < 1 && <>
      <OffthreadVideo src={staticFile('footage.mp4')} muted style={{ width: '100%', height: '100%', objectFit: 'cover' }}/>
      <AbsoluteFill style={{ background: 'linear-gradient(90deg, #001f23aa, #06282b00 68%)' }}/>
      <AbsoluteFill style={{ opacity: appear, transform: `translateY(${(1 - appear) * 24}px)` }}>
        <div style={{ position: 'absolute', top: 94, left: 92, maxWidth: 1050, padding: '22px 44px 30px',
          borderRadius: '28px 48px 48px 28px', background: '#004f4f', borderLeft: '12px solid #fdbf11', color: '#fffcf4',
          fontSize: trailer.title.length > 42 ? 61 : 83, fontWeight: 620, lineHeight: 1.04, overflowWrap: 'anywhere' }}>
          {trailer.announcement && <div style={{ fontSize: 46, color: '#fdbf11', marginBottom: 6 }}>
            {trailerBadge(trailer.language, trailer.announcement.kind)}
          </div>}
          {trailer.title}
        </div>
        <svg viewBox="0 0 1920 1080" width="100%" height="100%">
          <path d="M1240 1080Q1295 953 1460 936q230-27 460 48v96z" fill="#004f4f"/>
          <path d="M1344 1080Q1414 1000 1552 990q197-11 368 63v27z" fill="#02aafd" opacity=".8"/>
          <ellipse cx="1533" cy="989" rx="113" ry="17" fill="#00282a" opacity=".47"/>
          <g transform="translate(1520 670) scale(1.055)">
            <Character id={trailer.presenter} frame={frame} mouth={mouth} grounded
              emotion="happy" look={-1 - 4 * gesture} tilt={Math.sin(frame / 31) * 2 - 3 * gesture}
              arm={78 - 13 * gesture} leftArm={-10 + 37 * gesture} bend={-2 * gesture}/>
          </g>
        </svg>
        <div style={{ position: 'absolute', left: 104, bottom: 106, padding: '16px 38px 21px', borderRadius: 38,
          background: '#fdbf11', color: '#004f4f', fontSize: 61, fontWeight: 650, opacity: reveal,
          transform: `translateY(${(1 - reveal) * 20}px)` }}>{trailerTimeLabel(trailer.language, trailer.time)}</div>
      </AbsoluteFill>
    </>}
    {finish > 0 && <AbsoluteFill style={{ opacity: finish, overflow: 'hidden' }}>
      <Freeze frame={logoFrom - 1}>
        <OffthreadVideo src={staticFile('footage.mp4')} muted
          style={{ width: '100%', height: '100%', objectFit: 'cover', filter: 'blur(16px)', transform: 'scale(1.05)' }}/>
      </Freeze>
      <AbsoluteFill><SceneEnding frame={frame - logoFrom}/></AbsoluteFill>
    </AbsoluteFill>}
  </AbsoluteFill>;
}
