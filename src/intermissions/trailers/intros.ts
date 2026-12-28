import type { TrailerLanguage } from './plan.js';

/**
 * One spoken sentence that tells children what a show is about. It sits
 * between the title and the time, so keep it under about 70 characters.
 * Changing a sentence changes the trailer ID and needs a new recording.
 */
const intros: Record<string, Partial<Record<TrailerLanguage, string>>> = {
  'abc-baer': { de: 'Mit dem Bären Buchstaben, Zahlen und Musik entdecken.' },
  bing: { de: 'Bing und Flop meistern zusammen jeden kleinen Kummer.' },
  bluey: { de: 'Für die kleine blaue Hündin wird jeder Tag zum Spiel.' },
  'bob-a-bobek': { cs: 'Dva králíci z klobouku a jedna lumpárna za druhou.' },
  'bobo-siebenschlaefer': { de: 'Er entdeckt die Welt, bis ihm die Augen zufallen.' },
  'byl-jednou-jeden-zivot': { cs: 'Výprava za tajemstvím lidského těla.', de: 'Eine Reise durch den menschlichen Körper.' },
  'der-kleine-maulwurf': { de: 'Neugierig gräbt er sich von Abenteuer zu Abenteuer.' },
  kikaninchen: { de: 'Spielen, singen und staunen mit dem blauen Kaninchen.' },
  kipper: { de: 'Der sanfte Hund und seine Freunde finden überall Spaß.' },
  'maxipes-fik': { cs: 'Obrovský pes a jeho kamarádka Ája mají hlavu plnou nápadů.' },
  'miss-josi': { de: 'Singt, spielt und sprecht mit!' },
  'ms-rachel': { de: 'Singen, klatschen und erste englische Wörter lernen.' },
  'pat-a-mat': { de: 'Zwei Bastler, eine Idee und jede Menge Chaos.' },
  'peppa-wutz': { de: 'Mit Peppa und Schorsch in die nächste Matschepfütze!' },
  pingu: { de: 'Der kleine Pinguin hat nur Unsinn im Kopf.' },
  'puffin-rock': { de: 'Zwei kleine Papageitaucher erkunden ihre wilde Insel.' },
  rakosnicek: { cs: 'Zelený skřítek z rybníka se stará o hvězdy na nebi.' },
  'sarah-and-duck': { de: 'Zusammen mit ihrer Ente entdeckt Sarah die Welt.' },
  'sendung-mit-dem-elefanten': { de: 'Kleine Geschichten, Lieder und Rätsel zum Mitmachen.' },
  'servus-kasperl': { de: 'Kasperl und seine Freunde stecken mitten im Abenteuer.' },
  sesamstrasse: { de: 'Ernie, Bert und das Krümelmonster warten auf dich.' },
  teletubbies: { de: 'Tinky Winky, Dipsy, Laa-Laa und Po wollen spielen.' },
  'timmy-time': { de: 'Das kleine Schaf Timmy lernt, was Freundschaft ist.' },
  'tolle-tiere': { de: 'Welches Tier lernst du heute kennen?' },
  'tom-und-jerry': { de: 'Der Kater jagt die Maus, doch sie ist immer schlauer.' },
  'unser-sandmaennchen': { de: 'Eine kleine Geschichte und eine Prise Traumsand.' },
};

const titles: Record<string, Partial<Record<TrailerLanguage, string>>> = {
  'byl-jednou-jeden-zivot': { cs: 'Byl jednou jeden život' },
};

export const trailerIntro = (showId: string, language: TrailerLanguage): string | undefined => intros[showId]?.[language];

/** Catalogue titles may carry an alternative after a slash. Say and show only the first. */
export function trailerTitle(showId: string, title: string, language: TrailerLanguage): string {
  return titles[showId]?.[language] ?? title.replace(/\s+/gu, ' ').split(' / ')[0]!.trim();
}

export const introducedShows = (): Array<{ showId: string; language: TrailerLanguage }> =>
  Object.entries(intros).flatMap(([showId, lines]) => (Object.keys(lines) as TrailerLanguage[]).map(language => ({ showId, language })));
