import { useLayoutEffect, useRef } from 'react';
import { cancelRender, continueRender, delayRender } from 'remotion';
import { createIdent } from '../../branding/flow/ident.js';
import { premiumSvg } from '../../branding/flow/master.js';

const artwork = premiumSvg.slice(premiumSvg.indexOf('>') + 1, premiumSvg.lastIndexOf('</svg>'));

// The short tails must read from frame one. The morning and advertising
// entrances bring in the entire signature together, leaving the actor visible.
export function Logo({ frame = 999, entrance = false, fact, background = true }: {
  frame?: number; entrance?: boolean; fact?: string; background?: boolean;
}) {
  const offset = entrance ? 70 * Math.max(0, 1 - frame / 17) ** 3 : 0;
  return <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width="100%" height="100%"
    style={{ fontFamily: 'Fredoka, sans-serif' }}>
    {background && <rect width="1920" height="1080" fill="#fffdf7"/>}
    <g transform={`translate(960 ${540 + offset}) scale(.228) translate(-3580 -1132)`}
      dangerouslySetInnerHTML={{ __html: artwork }}/>
    {fact && <text x="960" y="947" textAnchor="middle" fontSize="40" fill="#004f4f">{fact}</text>}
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
