import fs from 'node:fs';
import { loadConfig } from '../src/config.js';
import { prepareLogo } from '../src/logo.js';

const config = loadConfig();
const art = prepareLogo(config);
const last = Math.ceil(config.video.fps * config.logo.transitionDurationMs / 1000);
for (const variant of [art, art.repaired]) {
  const pattern = variant?.sequence;
  if (!pattern || !variant) throw new Error('Expected the 01 corner and the repaired-picture variant');
  const frame = (i: number) => pattern.replace('%03d', String(i).padStart(3, '0'));
  const start = fs.readFileSync(frame(0));
  for (let i = 1; i <= last; i++) {
    if (!fs.statSync(frame(i)).size) throw new Error('Missing frame ' + i);
  }
  if (!start.equals(fs.readFileSync(frame(last))) || start.equals(fs.readFileSync(frame(Math.floor(last / 2))))) {
    throw new Error('Corner must unwrap and return exactly to rest');
  }
  console.log(variant.path, last + 1, 'frames verified');
}
