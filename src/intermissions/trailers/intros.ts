import type { Presenter } from '../../characters/types.js';
import { normalizeLanguage, stableId } from '../../util.js';

export type TrailerLanguage = 'de' | 'cs' | 'sk';
export interface TrailerVoice { presenter: Presenter; language: TrailerLanguage }

/** Every presenter keeps their own language. Nobody speaks English. */
const speaks = { knurpsi: 'de', sisi: 'de', schalinka: 'cs', haluschka: 'sk' } as const satisfies Record<Presenter, TrailerLanguage>;
const presenters = Object.keys(speaks) as Presenter[];

interface Introduction {
  presenter: Presenter;
  /** One sentence about the show in the presenter's language, under about 70 characters. */
  intro: string;
  /** Only where the catalogue title is in another language than the presenter's. */
  title?: string;
}

/**
 * Who introduces which show. Match the show to the presenter's personality and
 * keep the four about equally busy. Shows with German, Czech or Slovak sound
 * need a presenter of that language; English and wordless shows suit anyone.
 * Changing an entry changes the trailer ID and needs a new recording.
 */
const introductions: Record<string, Introduction> = {
  // Knurpsi: warm and practical, proud of learning how things work.
  'abc-baer': { presenter: 'knurpsi', intro: 'Mit dem Bären Buchstaben, Zahlen und Musik entdecken.' },
  'bobo-siebenschlaefer': { presenter: 'knurpsi', intro: 'Er entdeckt die Welt, bis ihm die Augen zufallen.' },
  kikaninchen: { presenter: 'knurpsi', intro: 'Spielen, singen und staunen mit dem blauen Kaninchen.' },
  'peppa-wutz': { presenter: 'knurpsi', intro: 'Mit Peppa und Schorsch in die nächste Matschepfütze!' },
  'sendung-mit-dem-elefanten': { presenter: 'knurpsi', intro: 'Kleine Geschichten, Lieder und Rätsel zum Mitmachen.' },
  sesamstrasse: { presenter: 'knurpsi', intro: 'Ernie, Bert und das Krümelmonster warten auf dich.' },
  'tolle-tiere': { presenter: 'knurpsi', intro: 'Welches Tier lernst du heute kennen?' },
  // Sisi: elegant and precise, a little theatrical, with dry reactions.
  bing: { presenter: 'sisi', intro: 'Bing und Flop meistern zusammen jeden kleinen Kummer.' },
  'miss-josi': { presenter: 'sisi', intro: 'Singt, spielt und sprecht mit!' },
  'puffin-rock': { presenter: 'sisi', intro: 'Zwei kleine Papageitaucher erkunden ihre wilde Insel.' },
  'sarah-and-duck': { presenter: 'sisi', intro: 'Zusammen mit ihrer Ente entdeckt Sarah die Welt.' },
  'servus-kasperl': { presenter: 'sisi', intro: 'Kasperl und seine Freunde stecken mitten im Abenteuer.' },
  'unser-sandmaennchen': { presenter: 'sisi', intro: 'Eine kleine Geschichte und eine Prise Traumsand.' },
  // Schalinka: lively, bold and cheeky.
  'der-kleine-maulwurf': { presenter: 'schalinka', title: 'Krtek', intro: 'Zvědavě se prohrabává z jednoho dobrodružství do druhého.' },
  'bob-a-bobek': { presenter: 'schalinka', intro: 'Dva králíci z klobouku a jedna lumpárna za druhou.' },
  'byl-jednou-jeden-zivot': { presenter: 'schalinka', title: 'Byl jednou jeden život', intro: 'Výprava za tajemstvím lidského těla.' },
  'maxipes-fik': { presenter: 'schalinka', intro: 'Obrovský pes a jeho kamarádka Ája mají hlavu plnou nápadů.' },
  pingu: { presenter: 'schalinka', intro: 'Malý tučňák má hlavu plnou lumpáren.' },
  rakosnicek: { presenter: 'schalinka', intro: 'Zelený skřítek z rybníka se stará o hvězdy na nebi.' },
  'tom-und-jerry': { presenter: 'schalinka', title: 'Tom a Jerry', intro: 'Kocour honí myš, jenže ta je vždycky chytřejší.' },
  // Haluschka: gentle and curious, with quiet observations.
  bluey: { presenter: 'haluschka', intro: 'Malá modrá fenka premení každý deň na hru.' },
  kipper: { presenter: 'haluschka', intro: 'Dobrosrdečný psík a jeho kamaráti si vždy nájdu zábavu.' },
  'ms-rachel': { presenter: 'haluschka', intro: 'Spievame, tlieskame a učíme sa prvé anglické slová.' },
  'pat-a-mat': { presenter: 'haluschka', intro: 'Dvaja kutili, jeden nápad a kopa zmätku.' },
  teletubbies: { presenter: 'haluschka', intro: 'Tinky Winky, Dipsy, Laa-Laa a Po sa chcú hrať.' },
  'timmy-time': { presenter: 'haluschka', intro: 'Malý baránok Timmy sa učí, čo je priateľstvo.' },
};

/** The presenter for a show, given the language of its sound. */
export function trailerVoice(showId: string, audioLanguage?: string): TrailerVoice | undefined {
  const code = audioLanguage === 'zxx' || audioLanguage === 'neutral' ? undefined : normalizeLanguage(audioLanguage) ?? null;
  const able = code === undefined || code === 'en' ? presenters : presenters.filter(id => speaks[id] === code);
  if (!able.length) return undefined;
  const chosen = introductions[showId]?.presenter;
  const presenter = chosen && able.includes(chosen) ? chosen : able[Number.parseInt(stableId(showId).slice(0, 4), 16) % able.length]!;
  return { presenter, language: speaks[presenter] };
}

const introduction = (showId: string, language: TrailerLanguage): Introduction | undefined => {
  const entry = introductions[showId];
  return entry && speaks[entry.presenter] === language ? entry : undefined;
};

export const trailerIntro = (showId: string, language: TrailerLanguage): string | undefined => introduction(showId, language)?.intro;

/** Catalogue titles may carry an alternative after a slash. Say and show only the first. */
export function trailerTitle(showId: string, title: string, language: TrailerLanguage): string {
  return introduction(showId, language)?.title ?? title.replace(/\s+/gu, ' ').split(' / ')[0]!.trim();
}

export const introducedShows = (): Array<{ showId: string } & TrailerVoice> =>
  Object.entries(introductions).map(([showId, { presenter }]) => ({ showId, presenter, language: speaks[presenter] }));
