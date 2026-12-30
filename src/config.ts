import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import type { AppConfig, OutputMode } from './types.js';
import { defaultComingUpConfig, validateComingUpConfig } from './coming-up.js';
import { loadChildrenConfig } from './children-policy.js';
import { loadStationConfig } from './channels.js';

const sourceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function requiredObject(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Configuration section '${name}' must be an object`);
  return value as Record<string, unknown>;
}

function stringValue(o: Record<string, unknown>, key: string): string {
  if (typeof o[key] !== 'string' || !o[key]) throw new Error(`Configuration '${key}' must be a non-empty string`);
  return o[key] as string;
}

function numberValue(o: Record<string, unknown>, key: string): number {
  if (typeof o[key] !== 'number' || !Number.isFinite(o[key])) throw new Error(`Configuration '${key}' must be a number`);
  return o[key] as number;
}

function resolveFromProject(projectRoot: string, value: string): string {
  return path.isAbsolute(value) ? value : path.resolve(projectRoot, value);
}

export function loadConfig(explicitPath?: string): AppConfig {
  const projectRoot = sourceRoot.endsWith(`${path.sep}dist`) ? path.dirname(sourceRoot) : sourceRoot;
  const configPath = path.resolve(explicitPath ?? process.env.LKP_CONFIG ?? path.join(projectRoot, 'config/lkp.yaml'));
  const raw = parse(fs.readFileSync(configPath, 'utf8')) as Record<string, unknown>;
  const channel = requiredObject(raw.channel, 'channel');
  const media = requiredObject(raw.media, 'media');
  const storage = requiredObject(raw.storage, 'storage');
  const schedule = requiredObject(raw.schedule, 'schedule');
  const video = requiredObject(raw.video, 'video');
  const logo = requiredObject(raw.logo, 'logo');
  const epg = requiredObject(raw.epg, 'epg');
  const broadcast = requiredObject(raw.broadcast, 'broadcast');
  const internet = requiredObject(raw.internet, 'internet');
  const teletext = raw.teletext === undefined ? undefined : requiredObject(raw.teletext, 'teletext');
  if (teletext && typeof teletext.enabled !== 'boolean') throw new Error('teletext.enabled must be boolean');
  const mediaRoot = process.env.LKP_MEDIA_ROOT ?? stringValue(media, 'root');
  const resolvedMediaRoot = path.resolve(mediaRoot);
  const generatedRoot = process.env.LKP_GENERATED_MEDIA_ROOT ??
    (typeof media.generatedRoot === 'string' && media.generatedRoot ? media.generatedRoot : path.join(resolvedMediaRoot, '.generated'));
  const database = process.env.LKP_DATABASE ?? stringValue(storage, 'database');

  const result: AppConfig = {
    configPath,
    projectRoot,
    channel: {
      name: stringValue(channel, 'name'), provider: stringValue(channel, 'provider'), timezone: stringValue(channel, 'timezone'),
      serviceId: numberValue(channel, 'serviceId'), transportStreamId: numberValue(channel, 'transportStreamId'),
      originalNetworkId: numberValue(channel, 'originalNetworkId'),
    },
    media: {
      root: resolvedMediaRoot, generatedRoot: path.resolve(generatedRoot),
      ...(typeof media.mountPoint === 'string' && media.mountPoint ? { mountPoint: path.resolve(media.mountPoint) } : {}),
      ffprobe: stringValue(media, 'ffprobe'),
      supportedExtensions: (media.supportedExtensions as unknown[]).map(String).map((x) => x.toLowerCase()),
      subtitleLanguages: (media.subtitleLanguages as unknown[]).map(String),
    },
    storage: {
      database: resolveFromProject(projectRoot, database),
      runtimeDirectory: resolveFromProject(projectRoot, stringValue(storage, 'runtimeDirectory')),
    },
    schedule: {
      horizonDays: numberValue(schedule, 'horizonDays'), extendWhenBelowDays: numberValue(schedule, 'extendWhenBelowDays'),
      epgDays: numberValue(schedule, 'epgDays'), seed: stringValue(schedule, 'seed'),
    },
    video: {
      width: numberValue(video, 'width'), height: numberValue(video, 'height'), fps: numberValue(video, 'fps'),
      bitrate: stringValue(video, 'bitrate'), codec: stringValue(video, 'codec'), preset: stringValue(video, 'preset'),
      decoderThreads: video.decoderThreads === undefined ? 2 : numberValue(video, 'decoderThreads'),
      filterThreads: video.filterThreads === undefined ? 1 : numberValue(video, 'filterThreads'),
      encoderThreads: numberValue(video, 'encoderThreads'), cpuAffinity: stringValue(video, 'cpuAffinity'),
      ...(video.nice === undefined ? {} : { nice: numberValue(video, 'nice') }),
      audioBitrate: stringValue(video, 'audioBitrate'),
      muxRate: numberValue(video, 'muxRate'),
    },
    logo: {
      path: resolveFromProject(projectRoot, stringValue(logo, 'path')), width: numberValue(logo, 'width'),
      left: numberValue(logo, 'left'), top: numberValue(logo, 'top'), opacity: numberValue(logo, 'opacity'),
      transitionDurationMs: numberValue(logo, 'transitionDurationMs'),
    },
    epg: {
      output: resolveFromProject(projectRoot, process.env.LKP_EPG_OUTPUT ?? stringValue(epg, 'output')), language: stringValue(epg, 'language'),
      refreshSeconds: numberValue(epg, 'refreshSeconds'),
    },
    ...(teletext ? { teletext: { enabled: teletext.enabled as boolean } } : {}),
    broadcast: {
      mode: stringValue(broadcast, 'mode') as OutputMode,
      frequencyHz: numberValue(broadcast, 'frequencyHz'), gainDb: Number(process.env.LKP_GAIN_DB ?? numberValue(broadcast, 'gainDb')),
      amplitude: numberValue(broadcast, 'amplitude'), fifo: resolveFromProject(projectRoot, stringValue(broadcast, 'fifo')),
      transmitter: resolveFromProject(projectRoot, stringValue(broadcast, 'transmitter')),
      ...(broadcast.cpuAffinity === undefined ? {} : { cpuAffinity: stringValue(broadcast, 'cpuAffinity') }),
    },
    internet: {
      bind: stringValue(internet, 'bind'), port: numberValue(internet, 'port'),
      hlsDirectory: resolveFromProject(projectRoot, stringValue(internet, 'hlsDirectory')),
      segmentSeconds: numberValue(internet, 'segmentSeconds'), playlistSegments: numberValue(internet, 'playlistSegments'),
      audioBitrate: stringValue(internet, 'audioBitrate'),
    },
  };
  const children = loadChildrenConfig(projectRoot);
  if (children) result.children = children;
  const station = loadStationConfig(projectRoot);
  if (station) result.station = station;
  const comingUp = raw.comingUp === undefined ? {} : requiredObject(raw.comingUp, 'comingUp');
  if (comingUp.enabled !== undefined && typeof comingUp.enabled !== 'boolean') throw new Error('comingUp.enabled must be boolean');
  result.comingUp = {
    enabled: comingUp.enabled as boolean | undefined ?? defaultComingUpConfig.enabled,
    minProgrammeMinutes: comingUp.minProgrammeMinutes === undefined ? defaultComingUpConfig.minProgrammeMinutes : numberValue(comingUp, 'minProgrammeMinutes'),
    leadSeconds: comingUp.leadSeconds === undefined ? defaultComingUpConfig.leadSeconds : numberValue(comingUp, 'leadSeconds'),
    durationSeconds: comingUp.durationSeconds === undefined ? defaultComingUpConfig.durationSeconds : numberValue(comingUp, 'durationSeconds'),
  };
  validateComingUpConfig(result.comingUp);
  if (schedule.spokenLanguageTargets !== undefined) {
    const targets = requiredObject(schedule.spokenLanguageTargets, 'schedule.spokenLanguageTargets');
    const values = { de: numberValue(targets, 'de'), en: numberValue(targets, 'en'), cs: numberValue(targets, 'cs') };
    if (Object.values(values).some(n => n <= 0) || Math.abs(Object.values(values).reduce((a,b)=>a+b,0)-1) > .001) throw new Error('Spoken language targets must be positive and sum to one');
    result.schedule.spokenLanguageTargets = values;
  }
  if (raw.intermissions !== undefined) {
    const section=requiredObject(raw.intermissions,'intermissions');
    const weights=requiredObject(section.weights,'intermissions.weights');
    if(typeof section.enabled!=='boolean')throw new Error('intermissions.enabled must be boolean');
    result.intermissions={enabled:section.enabled,manifest:resolveFromProject(projectRoot,stringValue(section,'manifest')),boundaryRate:numberValue(section,'boundaryRate'),weights:{ident:numberValue(weights,'ident'),silent:numberValue(weights,'silent'),voiced:numberValue(weights,'voiced')}};
    if(result.intermissions.boundaryRate<0||result.intermissions.boundaryRate>1||Object.values(result.intermissions.weights).some(n=>n<0)||Object.values(result.intermissions.weights).reduce((a,b)=>a+b,0)<=0)throw new Error('Invalid intermission probability/weights');
  }
  if (raw.advertising !== undefined) {
    const section = requiredObject(raw.advertising, 'advertising');
    const target = requiredObject(section.targetSeconds, 'advertising.targetSeconds');
    if (typeof section.enabled !== 'boolean') throw new Error('advertising.enabled must be boolean');
    result.advertising = {
      enabled: section.enabled,
      root: resolveFromProject(projectRoot, stringValue(section, 'root')),
      programmeInterval: numberValue(section, 'programmeInterval'), minEditorialMinutes: numberValue(section, 'minEditorialMinutes'),
      targetSeconds: { min: numberValue(target, 'min'), max: numberValue(target, 'max') },
      searchWindowMinutes: numberValue(section, 'searchWindowMinutes'), minimumBreakpointScore: numberValue(section, 'minimumBreakpointScore'),
      bumperManifest: resolveFromProject(projectRoot, stringValue(section, 'bumperManifest')),
    };
    if (!Number.isInteger(result.advertising.programmeInterval) || result.advertising.programmeInterval < 1) throw new Error('advertising.programmeInterval must be a positive integer');
  }
  if (result.broadcast.gainDb < 0 || result.broadcast.gainDb > 30) throw new Error('broadcast.gainDb must be between 0 and 30');
  const generatedRelative = path.relative(result.media.root, result.media.generatedRoot);
  if (generatedRelative.startsWith('..') || path.isAbsolute(generatedRelative)) throw new Error('media.generatedRoot must be inside media.root');
  if (result.media.mountPoint) {
    const mediaRelative = path.relative(result.media.mountPoint, result.media.root);
    if (mediaRelative.startsWith('..') || path.isAbsolute(mediaRelative)) throw new Error('media.root must be inside media.mountPoint');
  }
  if (!['dvb', 'internet', 'both'].includes(result.broadcast.mode)) throw new Error('broadcast.mode must be dvb, internet, or both');
  if (!Number.isInteger(result.internet.port) || result.internet.port < 1 || result.internet.port > 65_535) throw new Error('internet.port must be a valid TCP port');
  if (result.internet.bind !== '127.0.0.1' && result.internet.bind !== '::1') throw new Error('internet.bind must remain loopback-only; public HTTPS is provided by Tailscale Funnel');
  if (!(result.internet.segmentSeconds >= 1 && result.internet.segmentSeconds <= 10)) throw new Error('internet.segmentSeconds must be between 1 and 10');
  if (!Number.isInteger(result.internet.playlistSegments) || result.internet.playlistSegments < 3 || result.internet.playlistSegments > 30) throw new Error('internet.playlistSegments must be between 3 and 30');
  if (!Number.isInteger(result.video.encoderThreads) || result.video.encoderThreads < 1) throw new Error('video.encoderThreads must be a positive integer');
  if (!/^[0-9,-]+$/.test(result.video.cpuAffinity)) throw new Error('video.cpuAffinity must be a CPU list such as 0,1');
  if (result.video.nice !== undefined && !(Number.isInteger(result.video.nice) && result.video.nice >= 0 && result.video.nice <= 19)) throw new Error('video.nice must be between 0 and 19');
  if (result.broadcast.cpuAffinity !== undefined && !/^[0-9,-]+$/.test(result.broadcast.cpuAffinity)) throw new Error('broadcast.cpuAffinity must be a CPU list such as 2,3');
  for (const key of ['decoderThreads', 'filterThreads'] as const) {
    if (!Number.isInteger(result.video[key]) || result.video[key] < 1) throw new Error(`video.${key} must be a positive integer`);
  }
  if (!Number.isInteger(result.logo.width) || result.logo.width < 1) throw new Error('logo.width must be a positive integer');
  if (result.logo.transitionDurationMs <= 0) throw new Error('Logo transition requires positive duration');
  if (result.logo.opacity < 0 || result.logo.opacity > 1) throw new Error('logo.opacity must be between 0 and 1');
  return result;
}
