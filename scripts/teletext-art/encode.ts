/**
 * Turns a picture in the eight teletext colours into Level 1 rows. Colours can
 * only change with a control code, which takes a character cell itself, so each
 * row is a search for the codes and mosaics that come closest to the picture.
 */
export type Picture = { width: number; height: number; pixels: Uint8Array };
export const palette = ['#000000', '#ff0000', '#00ff00', '#ffff00', '#0000ff', '#ff00ff', '#00ffff', '#ffffff'] as const;
const luma = [0, .3, .59, .89, .11, .41, .7, 1];
const distance = (a: number, b: number) => {
  if (a === b) return 0;
  const shared = [1, 2, 4].filter(bit => (a & bit) !== (b & bit)).length;
  // A stray dot on black is worse than a missing one.
  return .45 + shared * .15 + Math.abs(luma[a]! - luma[b]!) * .6 + (a === 0 ? .35 : 0);
};
const table = Array.from({ length: 64 }, (_, at) => distance(at >> 3, at & 7));
const mosaic = (pattern: number) => String.fromCharCode(0xe000 + 0x20 + (pattern & 31) + (pattern & 32 ? 64 : 0));

interface State { fg: number; bg: number; held: number; hold: boolean; cost: number; text: string }

/** Encodes one character row, from the given column on. Starts as the TV does: white text on black. */
export function encodeRow(picture: Picture, row: number, cells: number): string {
  let states = new Map<string, State>([['', { fg: -1, bg: 0, held: 0, hold: false, cost: 0, text: '' }]]);
  // Another colour would only stand in for one that is missing, as a stray dot.
  const used = new Set(picture.pixels.subarray(row * 3 * picture.width, (row * 3 + 3) * picture.width));
  for (let cell = 0; cell < cells; cell++) {
    const wanted = Array.from({ length: 6 }, (_, at) => picture.pixels[(row * 3 + (at >> 1)) * picture.width + cell * 2 + (at & 1)]!);
    const cost = (pattern: number, fg: number, bg: number) => wanted.reduce((sum, colour, at) => sum + table[colour * 8 + (pattern >> at & 1 ? fg : bg)]!, 0);
    const next = new Map<string, State>();
    const add = (state: State) => {
      const key = `${state.fg},${state.bg},${state.held},${state.hold}`, old = next.get(key);
      if (!old || state.cost < old.cost) next.set(key, state);
    };
    for (const state of states.values()) {
      const { fg, bg, held, hold, text } = state;
      // What a control code's own cell shows: the last mosaic when held, else the background.
      const shown = (background: number, holding: boolean) => state.cost + cost(holding ? held : 0, Math.max(0, fg), background) + .02;
      for (let colour = 1; colour < 8; colour++) if (colour !== fg && used.has(colour)) add({ ...state, fg: colour, cost: shown(bg, hold), text: text + String.fromCharCode(0x10 + colour) });
      if (fg >= 0) {
        let pattern = 0;
        wanted.forEach((colour, at) => { if (table[colour * 8 + fg]! < table[colour * 8 + bg]!) pattern |= 1 << at; });
        add({ ...state, held: pattern, cost: state.cost + cost(pattern, fg, bg), text: text + mosaic(pattern) });
        if (bg !== fg) add({ ...state, bg: fg, cost: shown(fg, hold), text: text + '\x1d' });
        if (bg !== 0) add({ ...state, bg: 0, cost: shown(0, hold), text: text + '\x1c' });
        if (!hold) add({ ...state, hold: true, cost: shown(bg, true), text: text + '\x1e' });
      }
    }
    // The cheapest few hundred are plenty; the rest never catch up.
    states = new Map([...next].sort((a, b) => a[1].cost - b[1].cost).slice(0, 700));
  }
  if (!states.size) return ' '.repeat(cells);
  return [...states.values()].reduce((best, state) => state.cost < best.cost ? state : best).text;
}

export const encode = (picture: Picture): string[] =>
  Array.from({ length: picture.height / 3 }, (_, row) => encodeRow(picture, row, picture.width / 2));
