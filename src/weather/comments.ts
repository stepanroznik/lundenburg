import type { Presenter, WeatherState } from './model.js';

/**
 * One personal line per character and weather state. Each names the weather
 * itself and has no tense, so it can stand in for the plain condition line of
 * any period. Storm and heat lines keep the safety advice.
 */
export const comments: Record<Presenter, Record<WeatherState, string>> = {
  knurpsi: {
    clear: 'Sonnenschein! Da trocknet mein Fell im Nu.', 'partly-cloudy': 'Mal Sonne, mal Wolken. Da ist für jeden etwas dabei.',
    cloudy: 'Lauter Wolken! Welche sieht aus wie ein Biber?', fog: 'Nebel! Da finde ich kaum meinen eigenen Damm.',
    drizzle: 'Nieselregen! Der kitzelt so schön auf der Nase.', rain: 'Regenwetter! Da freut sich jeder Biber.',
    showers: 'Regenschauer! Also Gummistiefel bereithalten.', 'heavy-rain': 'Ganz viel Regen! Mein Damm hält das aus.',
    thunderstorm: 'Gewitter! Da bleiben wir alle gemütlich im Haus.', snow: 'Schnee! Wer baut mit mir einen Schneebiber?',
    windy: 'Kräftiger Wind! Haltet eure Mützen fest.', hot: 'Große Hitze! Viel trinken und ab in den Schatten.',
    cold: 'Frost! Da ist mein dicker Pelz genau richtig.',
  },
  sisi: {
    clear: 'Sonnenschein! Perfekt für einen Spaziergang im Schlosspark.', 'partly-cloudy': 'Ein bisschen Sonne, ein paar Wolken. Wie charmant!',
    cloudy: 'Ein Himmel voller Wolken, weich wie Zuckerwatte.', fog: 'Nebel! Ganz Wien trägt einen Schleier.',
    drizzle: 'Feiner Nieselregen! Da glitzern meine Ohren.', rain: 'Regen! Wie gut, dass es in Wien so schöne Museen gibt.',
    showers: 'Regenschauer! Ein eleganter Schirm passt immer.', 'heavy-rain': 'Starker Regen! Da hüpfe ich lieber ins Kaffeehaus.',
    thunderstorm: 'Gewitter! Da machen wir es uns drinnen gemütlich.', snow: 'Schnee! Ganz Wien trägt ein weißes Kleid.',
    windy: 'Starker Wind! Da flattern meine langen Ohren.', hot: 'Große Hitze! Schatten suchen und Wasser trinken, bitte.',
    cold: 'Frost! Da hilft nur ein warmer Kakao.',
  },
  schalinka: {
    clear: 'Sluníčko! Ideální počasí na výpravu.', 'partly-cloudy': 'Chvíli sluníčko, chvíli mraky. Nuda to nebude!',
    cloudy: 'Samé mraky! Který z nich vypadá jako drak?', fog: 'Mlha! Hotové počasí pro detektivy.',
    drizzle: 'Mrholení! Takový déšť pro trpaslíky.', rain: 'Déšť! Kdo se mnou skočí do kaluže?',
    showers: 'Přeháňky! Pláštěnku radši s sebou.', 'heavy-rain': 'Pořádný liják! Drakům to ale nevadí.',
    thunderstorm: 'Bouřky! I draci při nich zůstávají doma.', snow: 'Sníh! Kdo se mnou půjde na koulovačku?',
    windy: 'Silný vítr! Ideální počasí na pouštění draků.', hot: 'Pořádné horko! Hodně pijte a schovejte se do stínu.',
    cold: 'Mráz! Čepici, rukavice, a jde se ven!',
  },
  haluschka: {
    clear: 'Slniečko! Na lúke je hneď veselšie.', 'partly-cloudy': 'Slniečko a obláčiky sa hrajú na schovávačku.',
    cloudy: 'Samé obláčiky! Vyzerajú ako moja vlna.', fog: 'Hmla! Držme sa pekne za ruky.',
    drizzle: 'Drobné kvapôčky! Kvetinky sa potešia.', rain: 'Dážď! Vezmite si dáždnik a čižmičky.',
    showers: 'Prehánky! Potom možno uvidíme dúhu.', 'heavy-rain': 'Poriadny lejak! Moja vlna by bola celá mokrá.',
    thunderstorm: 'Búrky! Vtedy sa pekne túlime doma.', snow: 'Sneh! Všade bielo ako moja vlna.',
    windy: 'Silný vietor! Držte si čiapky.', hot: 'Veľká horúčava! Pite veľa vody a hľadajte tieň.',
    cold: 'Mráz! Teplý šál sa vždy hodí.',
  },
};
