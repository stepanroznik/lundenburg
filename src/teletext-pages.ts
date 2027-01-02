import fs from 'node:fs';
import path from 'node:path';
import { DateTime } from 'luxon';
import type { LkpDatabase } from './database.js';
import { publicSchedule } from './listing.js';
import type { AppConfig, ScheduleEntry } from './types.js';
import { friends, nameplate, night, nightNameplate, portraits } from './teletext-art.js';
import { presenters } from './weather/characters.js';
import type { Forecast, ProgrammeMetadata } from './weather/model.js';

/** The station's name stands at the top of each page. */
export interface TeletextPage { number: number; station: string; rows: string[] }

/** Level 1 colours. A coloured word costs one cell for its control code. */
const red = '\x01', green = '\x02', yellow = '\x03', cyan = '\x06', white = '\x07';
const width = 40;
/** White text on a bar over the whole row. */
const bar = (text: string, colour = '\x04') => `${colour}\x1d${white}${text}`.slice(0, width);
const title = (text: string) => yellow + text;
const line = (time: string, text: string) => `${cyan}${time} ${white}${text}`;
/** A thin rule in the colours of the logo's rainbow. */
const rainbow = ['\x11', '\x13', '\x12', '\x16', '\x15'].map(colour => colour + '\ue02c'.repeat(7)).join('');
const friendNames = ` ${red}Knurpsi    ${white}Sisi  ${green}Schalinka${yellow}Haluschka`;
const at = (text: string, column: number) => text.padEnd(column).slice(0, column);
const nightRule = '\x16' + '\ue02c'.repeat(39);
/** Text to the right of a picture, whose last colours it puts back to white on black. */
const beside = (picture: string[], texts: Record<number, string>, column: number) => picture.map((row, index) =>
  at(row, column) + '\x1c' + (texts[index] ?? ''));
const jokes = [
  ['Was macht ein Keks unter einem Baum?', 'Krümel.'],
  ['Warum geht der Pilz gern auf Partys?', 'Weil er ein Champignon ist.'],
  ['Was ist orange und wandert?', 'Eine Wanderine.'],
  ['Was sagt die Schnecke auf der Schildkröte?', 'Hui, ist das schnell!'],
];

function compactGuide(entries: ScheduleEntry[]): ScheduleEntry[] {
  const result: ScheduleEntry[] = [];
  for (const entry of entries) {
    const last = result.at(-1);
    if (last?.showId === entry.showId && last.endsAtMs === entry.startsAtMs &&
        last.presentation?.profile === entry.presentation?.profile && entry.showId !== 'lkp-weather') {
      last.endsAtMs = entry.endsAtMs;
    } else result.push({ ...entry });
  }
  return result;
}

/** The cast pages from 411 on. Texts stand beside a picture, so their lines have at most 13 letters. */
const cast = [
  { id: 'knurpsi', name: 'Knurpsi', kind: 'Der Biber', home: 'Lundenburg', bar: '\x01', about: ['Er baut gern', 'und nimmt', 'alles ganz', 'genau.'] },
  { id: 'sisi', name: 'Sisi', kind: 'Das Kaninchen', home: 'Wien', bar: '\x05', about: ['Sie ist stolz', 'und elegant.', 'Ihre Krone', 'sitzt immer.'] },
  { id: 'schalinka', name: 'Schalinka', kind: 'Das Krokodil', home: 'Brno', bar: '\x04', about: ['Frech, flink', 'und stolz:', 'der Drache', 'von Brno!'] },
  { id: 'haluschka', name: 'Haluschka', kind: 'Das Schaf', home: 'Bratislava', bar: '\x04', about: ['Sie ist sanft', 'und neugierig', 'und sieht', 'einfach mehr.'] },
  { id: 'jeschischek', name: 'Jeschischek', kind: 'Der Igel', home: 'Weihnachten', bar: '\x01', about: ['Er bringt die', 'Geschenke,', 'manchmal', 'etwas tapsig.'] },
];
const subtitleMenu = [`${yellow}881${white}${'Tschechisch'.padEnd(15)}${yellow}882${white}Deutsch`, `${yellow}883${white}${'Englisch'.padEnd(15)}${yellow}884${white}Slowakisch`,
  `${yellow}888${white}Erste verfügbare Sprache`];

function wrap(text: string, length: number): string[] {
  return text.split(' ').reduce<string[]>((rows, word) => {
    if (rows.length && rows.at(-1)!.length + word.length < length) rows[rows.length - 1] += ' ' + word; else rows.push(word);
    return rows;
  }, []);
}

export function teletextPages(entries: ScheduleEntry[], nowMs: number, config: AppConfig, forecast?: Forecast): TeletextPage[] {
  const time = (ms: number) => DateTime.fromMillis(ms, { zone: config.channel.timezone, locale: 'de' });
  const now = time(nowMs);
  const hhmm = (ms: number) => time(ms).toFormat('HH:mm');
  const publicEntries = publicSchedule(entries, nowMs);
  const current = publicEntries.find(e => e.startsAtMs <= nowMs && e.endsAtMs > nowMs);
  const next = publicEntries.find(e => e.startsAtMs > nowMs);
  const joke = jokes[Math.floor(now.startOf('day').toSeconds() / 86_400) % jokes.length]!;
  // Idents and gaps belong to a station too, so this looks at every entry, not only the listed ones.
  const atNight = entries.reduce<ScheduleEntry | undefined>((last, entry) => entry.startsAtMs <= nowMs && entry.startsAtMs >= (last?.startsAtMs ?? 0) ? entry : last, undefined)
    ?.presentation?.profile === 'ln';
  const station = atNight ? 'LUNDENBURG NACHT' : 'LUNDENBURG KIDS PREMIUM';
  const onAir = `${cyan}Jetzt  ${white}${current ? `${hhmm(current.startsAtMs)} ${current.showTitle}` : 'Derzeit keine Programmdaten.'}`.slice(0, width);
  const pages: Array<Omit<TeletextPage, 'station'>> = [
    { number: 100, rows: [...(atNight
      ? [...nightNameplate, `${yellow}               N A C H T`, ...night, nightRule, onAir,
        `${cyan}Gleich ${white}${next ? `${hhmm(next.startsAtMs)} ${next.showTitle}` : ''}`.slice(0, width)]
      : [...nameplate, `${white}         K I D S   P R E M I U M`, ...friends, friendNames, rainbow, onAir]),
      ...[['101', 'Jetzt & gleich', '200', 'Programm'], ['300', 'Wetterfreunde', '400', 'Witz des Tages'], ['401', 'Unsere Figuren', '402', 'Über den Sender']]
        .map(([a, left, b, right]) => `${yellow}${a}${white}${left!.padEnd(15)}${yellow}${b}${white}${right}`),
      bar('Untertitel'), ...subtitleMenu] },
    { number: 101, rows: [bar('JETZT UND GLEICH'), '', title('Jetzt'),
      ...(current ? [line(hhmm(current.startsAtMs), current.showTitle), current.episodeTitle] : ['Derzeit keine Programmdaten.']),
      '', title('Gleich'),
      ...(next ? [line(hhmm(next.startsAtMs), next.showTitle), next.episodeTitle] : ['Noch kein weiteres Programm.']), '', ...friends, rainbow, '', '100  Inhalt     200  Programm'] },
    { number: 300, rows: [bar('DIE WETTERFREUNDE'), '',
      ...(forecast ? [`Vorhersage vom ${time(Date.parse(forecast.fetchedAt)).toFormat('dd.MM. HH:mm')}`, ''] : []),
      ...friends, friendNames, rainbow, '',
      ...(forecast ? [`${cyan}${''.padEnd(13)}Heute      Morgen bis`, ...presenters.flatMap(presenter => {
        const facts = forecast.cities?.[presenter.id];
        const fact = facts?.find(f => f.period === 'current');
        const tomorrow = facts?.find(f => f.period === 'tomorrow');
        if (!Number.isFinite(fact?.temperatureC) || !Number.isFinite(tomorrow?.maxTemperatureC)) return [];
        return [`${yellow}${presenter.city.padEnd(12)}${white}${`${Math.round(fact!.temperatureC)} °C`.padEnd(11)}${Math.round(tomorrow!.maxTemperatureC)} °C`];
      })] : ['Derzeit keine aktuelle Vorhersage.']), '', '100  Inhalt'] },
    { number: 400, rows: [bar('WITZ DES TAGES', '\x05'), '', ...beside(portraits.schalinka!, Object.fromEntries([
      ...wrap(joke[0]!, 13).map((text, row) => [row + 2, yellow + text]),
      ...wrap(joke[1]!, 13).map((text, row) => [row + 11, white + text])]), 25), '', '100  Inhalt     401  Unsere Figuren'] },
    { number: 401, rows: [bar('UNSERE FIGUREN'), '', ...friends, friendNames, rainbow, '',
      ...cast.map((figure, index) => `${yellow}${411 + index}${white}${figure.name.padEnd(13)}${cyan}${figure.kind}`), '', '100  Inhalt     402  Über den Sender'] },
    ...cast.map((figure, index) => ({ number: 411 + index, rows: [bar(figure.name.toUpperCase(), figure.bar), '',
      ...beside(portraits[figure.id]!, { 1: yellow + figure.kind, 2: white + figure.home, ...Object.fromEntries(figure.about.map((text, row) => [row + 5, white + text])) }, 25), '',
      `401  Alle Figuren  ${411 + (index + 1) % cast.length}  ${cast[(index + 1) % cast.length]!.name}`] })),
    { number: 402, rows: [...nameplate, rainbow, '', 'Lundenburg Kids Premium für Kinder.',
      'Lundenburg Nacht am Abend.', '', bar('Untertitel'), 'Wenn Text zum Programm vorliegt:', ...subtitleMenu,
      'Auch im DVB-Untertitelmenü.', '', '100  Inhalt     401  Unsere Figuren'] },
  ];
  const days: Record<number, string> = {};
  for (let day = 0; day < 7; day++) {
    const date = now.startOf('day').plus({ days: day });
    const from = date.toMillis(), to = date.plus({ days: 1 }).toMillis();
    const label = date.toFormat('ccc, dd.MM.');
    const firstPage = 210 + day * 10;
    days[3 + day * 2] = `${cyan}${firstPage}${white}${date.toFormat('ccc dd.MM.')}`;
    const guide = compactGuide(publicEntries.filter(e => e.startsAtMs < to && e.endsAtMs > from));
    const rows = guide.map(e => line(hhmm(Math.max(from, e.startsAtMs)), e.showTitle));
    const perPage = 19;
    const count = Math.max(1, Math.min(10, Math.ceil(rows.length / perPage)));
    for (let part = 0; part < count; part++) {
      const more = part + 1 < count;
      pages.push({ number: firstPage + part, rows: [
        bar(`${label}  PROGRAMM  ${part + 1}/${count}`), '',
        ...(rows.length ? rows.slice(part * perPage, (part + 1) * perPage) : ['Noch kein Programm veröffentlicht.']),
        ...(part === 9 && rows.length > 10 * perPage ? ['Weitere Sendungen im DVB-EPG.'] : []),
        more ? `200  Übersicht     ${firstPage + part + 1}  Weiter` : '200  Übersicht',
      ] });
    }
  }
  return ([pages[0]!, pages[1]!, { number: 200, rows: [bar('PROGRAMMÜBERSICHT'), 'Ortszeit Europe/Prague',
    ...beside(portraits.knurpsi!, days, 25), '', '100  Inhalt'] }, ...pages.slice(2)]).map(page => ({ ...page, station }));
}

function currentForecast(entries: ScheduleEntry[], at: number): Forecast | undefined {
  for (const entry of entries.filter(e => e.showId === 'lkp-weather').reverse()) {
    if (entry.startsAtMs > at) continue;
    try {
      const directory = path.dirname(entry.mediaPath);
      const meta = JSON.parse(fs.readFileSync(path.join(directory, 'programme.json'), 'utf8')) as ProgrammeMetadata;
      if (meta.preview || !(at < Date.parse(meta.validUntil) && at >= Date.parse(meta.validFrom))) continue;
      const forecast = JSON.parse(fs.readFileSync(path.join(directory, 'normalized-forecast.json'), 'utf8')) as Forecast;
      if (forecast.stale || forecast.provider !== 'open-meteo' || !Number.isFinite(Date.parse(forecast.fetchedAt))) continue;
      return forecast;
    } catch { /* Expired and missing weather is shown as unavailable. */ }
  }
}

export function refreshTeletextPages(db: LkpDatabase, config: AppConfig, now: number): TeletextPage[] {
  const entries = db.listSchedule(now - 86_400_000, now + 8 * 86_400_000);
  return teletextPages(entries, now, config, currentForecast(entries, now));
}
