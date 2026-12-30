import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { cancelRender, continueRender, delayRender } from 'remotion';
import { createIdent } from '../../branding/flow/ident.js';
import { premiumSvg } from '../../branding/flow/master.js';

const paper = '#fffdf7';
const artwork = premiumSvg.slice(premiumSvg.indexOf('>') + 1, premiumSvg.lastIndexOf('</svg>'));

/** Signature size on full-screen cards: about 73% of the picture width. */
const cardScale = .19;

// The short tails must read from frame one. The morning and advertising
// entrances bring in the entire signature together, leaving the actor visible.
export function Logo({ frame = 999, entrance = false, fact, background = true, scale = cardScale }: {
  frame?: number; entrance?: boolean; fact?: string; background?: boolean; scale?: number;
}) {
  const offset = entrance ? 70 * Math.max(0, 1 - frame / 17) ** 3 : 0;
  return <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width="100%" height="100%"
    style={{ fontFamily: 'Fredoka, sans-serif' }}>
    {background && <rect width="1920" height="1080" fill={paper}/>}
    <g transform={`translate(960 ${540 + offset}) scale(${scale}) translate(-3580 -1132)`}
      dangerouslySetInnerHTML={{ __html: artwork }}/>
    {fact && <text x="960" y="947" textAnchor="middle" fontSize="40" fill="#004f4f">{fact}</text>}
  </svg>;
}

/**
 * Ending over the film's own last picture. The scene softens within eight
 * frames while the signature stands complete from the first one, on a cream
 * outline that keeps every letter readable over any scene.
 */
export function SceneEnding({ frame, fact, children }: { frame: number; fact?: string; children?: ReactNode }) {
  const p = Math.min(1, (frame + 1) / 8), soft = p * p * (3 - 2 * p);
  return <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width="100%" height="100%"
    style={{ fontFamily: 'Fredoka, sans-serif' }}>
    <defs>
      <filter id="ending-soft" x="-60" y="-60" width="2040" height="1200" filterUnits="userSpaceOnUse">
        <feGaussianBlur stdDeviation={16 * soft}/>
      </filter>
      <filter id="ending-outline" x="0" y="0" width="1920" height="1080" filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
        <feGaussianBlur in="SourceAlpha" stdDeviation="11"/>
        <feComponentTransfer result="shape"><feFuncA type="linear" slope="22" intercept="-1.6"/></feComponentTransfer>
        <feFlood floodColor={paper}/><feComposite in2="shape" operator="in" result="outline"/>
        <feGaussianBlur in="shape" stdDeviation="9"/><feOffset dy="9" result="cast"/>
        <feFlood floodColor="#003a3a" floodOpacity=".2"/><feComposite in2="cast" operator="in" result="shadow"/>
        <feMerge><feMergeNode in="shadow"/><feMergeNode in="outline"/><feMergeNode in="SourceGraphic"/></feMerge>
      </filter>
    </defs>
    {/* Slightly enlarged, so the blur never pulls in the empty picture edge. */}
    {children && <g filter="url(#ending-soft)" transform={`translate(960 540) scale(${1 + .05 * soft}) translate(-960 -540)`}>{children}</g>}
    <rect width="1920" height="1080" fill={paper} opacity={.12 * soft}/>
    <g filter="url(#ending-outline)"><g transform={`translate(960 540) scale(${cardScale}) translate(-3580 -1132)`}>
      {/* Premium is cut out of the ribbon. Back it, so the letters stay cream. */}
      <rect x="2700" y="1000" width="4100" height="1200" fill={paper} clipPath="url(#weave)"/>
      <g dangerouslySetInnerHTML={{ __html: artwork }}/>
    </g></g>
    {fact && <text x="960" y="947" textAnchor="middle" fontSize="40" fill="#004f4f" stroke={paper} strokeWidth="14"
      strokeLinejoin="round" paintOrder="stroke">{fact}</text>}
  </svg>;
}

// Remotion may seek in any order. Never let a browser clock drive the pen.
export function Ident({ frame }: { frame: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<ReturnType<typeof createIdent> | null>(null);
  useLayoutEffect(() => {
    const handle = delayRender('Decode the 6F signature');
    const renderer = scene.current ??= createIdent(canvas.current!, 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(premiumSvg));
    let active = true;
    renderer.ready.then(() => {
      if (active) renderer.seek(frame / 30);
      continueRender(handle);
    }).catch(cancelRender);
    return () => { active = false; };
  }, [frame]);
  return <canvas width={1920} height={1080} ref={canvas}/>;
}
