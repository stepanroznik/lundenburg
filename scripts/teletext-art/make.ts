/** Writes src/teletext-art.ts: npx tsx scripts/teletext-art/make.ts */
import fs from 'node:fs';
import { encode } from './encode.js';
import { friends, nameplate, night, portraits } from './pictures.js';

const rows = (text: string[]) => `[\n${text.map(row => `  '${Array.from(row, character => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`).join('')}',`).join('\n')}\n]`;
fs.writeFileSync(new URL('../../src/teletext-art.ts', import.meta.url), `// Made by scripts/teletext-art/make.ts from the drawings beside it. Don't edit it by hand.
// Each row holds control codes and mosaics, as rows of a teletext page (src/teletext.ts).
export const nameplate = ${rows(encode(nameplate()))};
export const nightNameplate = ${rows(encode(nameplate('W'.repeat(10))))};
export const night = ${rows(encode(night()))};
export const friends = ${rows(encode(friends()))};
export const portraits: Record<string, string[]> = {
${Object.entries(portraits).map(([id, draw]) => `${id}: ${rows(encode(draw()))},`).join('\n')}
};
`);
