/** Draws teletext rows as a TV would (4:3), for a look without one. Letters are left to the browser. */
import { palette } from './encode.js';

export function pageSvg(rows: readonly string[], header = ''): string {
  const w = 24, h = 40 * .72, out: string[] = [];
  [header, ...rows].forEach((text, row) => {
    let fg = 7, bg = 0, graphics = false, hold = false, held = 0x20, double = false;
    Array.from({ length: 40 }, (_, column) => Array.from(text)[column] ?? ' ').forEach((character, column) => {
      const code = character.charCodeAt(0), x = column * w, y = row * h;
      let show = code >= 0xe000 ? code - 0xe000 : 0;
      if (code === 0x1c) bg = 0; else if (code === 0x1d) bg = fg; else if (code === 0x1e) hold = true;
      const control = code < 0x20;
      if (graphics && character === ' ') held = 0x20;
      if (show) held = show; else if (control && hold && graphics) show = held;
      if (bg) out.push(`<rect x="${x}" y="${y}" width="${w + .5}" height="${h * (double ? 2 : 1) + .5}" fill="${palette[bg]}"/>`);
      if (show) {
        const pattern = show & 31 | (show & 64) >> 1;
        for (let at = 0; at < 6; at++) if (pattern >> at & 1)
          out.push(`<rect x="${x + (at & 1) * w / 2}" y="${y + (at >> 1) * h / 3}" width="${w / 2 + .5}" height="${h / 3 + .5}" fill="${palette[fg]}"/>`);
      } else if (!control && character !== ' ') {
        const glyph = character.replace(/&/g, '&amp;').replace(/</g, '&lt;');
        out.push(`<text transform="translate(${x + w / 2} ${y + h * (double ? 1.6 : .8)}) scale(1 ${double ? 2 : 1})" text-anchor="middle" font-family="DejaVu Sans Mono" font-weight="bold" font-size="25" fill="${palette[fg]}">${glyph}</text>`);
      }
      if (code < 8) { fg = code; graphics = false; } else if (code > 0x10 && code < 0x18) { fg = code - 0x10; graphics = true; }
      else if (code === 0x0d) double = true; else if (code === 0x0c) double = false; else if (code === 0x1f) hold = false;
    });
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 720" width="960" height="720"><rect width="960" height="720"/>${out.join('')}</svg>`;
}
