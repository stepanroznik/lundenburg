import type { TrailerLanguage } from './plan.js';

interface ShowCopy {
  title: RegExp;
  /** Name to show and speak instead of the catalogue title. */
  name?: string;
  /** One sentence about the show, kept to about 50 characters so it fits a ten-second slot. */
  about: Partial<Record<TrailerLanguage, string>>;
}

const shows: readonly ShowCopy[] = [
  { title: /^teletubbies/i, about: { en: 'Four friends play, giggle and say hello!' } },
  { title: /^sesamstra/i, about: { de: 'Elmo und seine Freunde wollen alles wissen.' } },
  { title: /mit dem elefanten/i, about: { de: 'Lachen und staunen mit dem kleinen Elefanten.' } },
  { title: /^tom (und|and) jerry/i, about: { de: 'Der Kater jagt, doch die Maus ist schlauer!' } },
  { title: /^bob a bobek/i, about: { cs: 'Dva králíci z klobouku a spousta legrace.' } },
  { title: /maulwurf/i, about: { de: 'Neugierig buddelt er sich ins nächste Abenteuer.' } },
  { title: /^bobo siebenschl/i, about: { de: 'Mit Bobo wird jeder Tag zum kleinen Abenteuer.' } },
  { title: /^servus kasperl/i, about: { de: 'Tri tra trallala, der Kasperl ist wieder da!' } },
  { title: /^miss josi/i, name: 'Miss Josi', about: { de: 'Singen, spielen und neue Wörter lernen.' } },
  { title: /^tolle tiere/i, about: { de: 'Komm mit und entdecke erstaunliche Tiere!' } },
  { title: /^rákosníček/i, about: { cs: 'Skřítek z Brčálníku má zase plné ruce práce.' } },
  { title: /sandmännchen/i, about: { de: 'Eine Geschichte und ein bisschen Traumsand.' } },
  { title: /^ms\.? rachel/i, name: 'Ms Rachel', about: { en: 'Sing, play and learn new words together!' } },
  { title: /^bluey/i, about: { en: 'A little pup turns every day into a game!' } },
  { title: /das leben|jednou jeden život/i, about: {
    de: 'Eine spannende Reise durch unseren Körper.', cs: 'Napínavá cesta po lidském těle.' } },
];

export const showCopy = (title: string): ShowCopy | undefined => shows.find(show => show.title.test(title));
