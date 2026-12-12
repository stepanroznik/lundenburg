import fs from 'node:fs';
import path from 'node:path';
import { DateTime } from 'luxon';
import type { LkpDatabase } from './database.js';
import { publicSchedule } from './listing.js';
import type { AppConfig, ScheduleEntry } from './types.js';
import { presenters } from './weather/characters.js';
import type { Forecast, ProgrammeMetadata } from './weather/model.js';

export interface TeletextPage { number: number; rows: string[] }

const title = (text: string) => '\x03' + text;
const line = (time: string, text: string) => `\x06${time} \x07${text}`;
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

export function teletextPages(entries: ScheduleEntry[], nowMs: number, config: AppConfig, forecast?: Forecast): TeletextPage[] {
  const at = (ms: number) => DateTime.fromMillis(ms, { zone: config.channel.timezone, locale: 'de' });
  const now = at(nowMs);
  const hhmm = (ms: number) => at(ms).toFormat('HH:mm');
  const publicEntries = publicSchedule(entries);
  const current = publicEntries.find(e => e.startsAtMs <= nowMs && e.endsAtMs > nowMs);
  const next = publicEntries.find(e => e.startsAtMs > nowMs);
  const joke = jokes[Math.floor(now.startOf('day').toSeconds() / 86_400) % jokes.length]!;
  const pages: TeletextPage[] = [
    { number: 100, rows: [title('LUNDENBURG KIDS PREMIUM'), '', '101  Jetzt und gleich', '200  Programm für sieben Tage',
      '300  Wetterfreunde', '400  Witz des Tages', '401  Unsere Figuren', '402  Über den Sender', '888  Untertitel'] },
    { number: 101, rows: [title('JETZT UND GLEICH'), '', title('Jetzt'),
      ...(current ? [line(hhmm(current.startsAtMs), current.showTitle), current.episodeTitle] : ['Derzeit keine Programmdaten.']),
      '', title('Gleich'),
      ...(next ? [line(hhmm(next.startsAtMs), next.showTitle), next.episodeTitle] : ['Noch kein weiteres Programm.']), '', '100  Inhalt     200  Programm'] },
    { number: 300, rows: [title('DIE WETTERFREUNDE'), '',
      ...(forecast ? [
        `Vorhersage vom ${at(Date.parse(forecast.fetchedAt)).toFormat('dd.MM. HH:mm')}`,
        '',
        ...presenters.flatMap(presenter => {
          const facts = forecast.cities?.[presenter.id];
          const fact = facts?.find(f => f.period === 'current');
          const tomorrow = facts?.find(f => f.period === 'tomorrow');
          if (!Number.isFinite(fact?.temperatureC) || !Number.isFinite(tomorrow?.maxTemperatureC)) return [];
          return [presenter.city, `Heute ${Math.round(fact!.temperatureC)} °C    Morgen bis ${Math.round(tomorrow!.maxTemperatureC)} °C`, ''];
        }),
      ] : ['Derzeit keine aktuelle Vorhersage.']), '100  Inhalt'] },
    { number: 400, rows: [title('WITZ DES TAGES'), '', ...joke.flatMap(text => {
      const first = text.match(/^.{1,38}(?:\s|$)/)?.[0] ?? text;
      return first.length < text.length ? [first.trim(), text.slice(first.length)] : [first];
    }), '', '100  Inhalt     401  Unsere Figuren'] },
    { number: 401, rows: [title('UNSERE FIGUREN'), '', ...presenters.flatMap(p => [p.name, '  ' + p.city]), '',
      'Jeschischek', '  Der Weihnachtsigel', '', '100  Inhalt'] },
    { number: 402, rows: [title('ÜBER DEN SENDER'), '', 'Lundenburg Kids Premium für Kinder.',
      'Lundenburg Nacht am Abend.', '', 'Untertitel gibt es auf Seite 888,', 'wenn Text zum Programm vorliegt.',
      'Weitere Sprachen im DVB-Untertitelmenü.', '', '100  Inhalt'] },
  ];
  const index = [title('PROGRAMMÜBERSICHT'), 'Ortszeit Europe/Prague', ''];
  for (let day = 0; day < 7; day++) {
    const date = now.startOf('day').plus({ days: day });
    const from = date.toMillis(), to = date.plus({ days: 1 }).toMillis();
    const label = date.toFormat('ccc, dd.MM.');
    const firstPage = 210 + day * 10;
    index.push(line(String(firstPage), label));
    const guide = compactGuide(publicEntries.filter(e => e.startsAtMs < to && e.endsAtMs > from));
    const rows = guide.map(e => line(hhmm(Math.max(from, e.startsAtMs)), e.showTitle));
    const perPage = 19;
    const count = Math.max(1, Math.min(10, Math.ceil(rows.length / perPage)));
    for (let part = 0; part < count; part++) {
      const more = part + 1 < count;
      pages.push({ number: firstPage + part, rows: [
        title(`${label}  PROGRAMM  ${part + 1}/${count}`), '',
        ...(rows.length ? rows.slice(part * perPage, (part + 1) * perPage) : ['Noch kein Programm veröffentlicht.']),
        ...(part === 9 && rows.length > 10 * perPage ? ['Weitere Sendungen im DVB-EPG.'] : []),
        more ? `200  Übersicht     ${firstPage + part + 1}  Weiter` : '200  Übersicht',
      ] });
    }
  }
  return [pages[0]!, pages[1]!, { number: 200, rows: [...index, '', '100  Inhalt'] }, ...pages.slice(2)];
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
