import fs from 'node:fs';

const uid = process.getuid?.() ?? 1000;
/** Control groups of the two services that render a weather edition. */
const services = [
  '/sys/fs/cgroup/system.slice/lkp-weather.service',
  `/sys/fs/cgroup/user.slice/user-${uid}.slice/user@${uid}.service/app.slice/lkp-weather-afternoon.service`,
];

/**
 * True while a weather edition is being made. It has a fixed slot and shares one
 * core with all other background work, so jobs that can wait should wait.
 * The kernel answers directly, so this is cheap enough for frequent checks.
 */
export function weatherRendering(groups: string[] = services): boolean {
  return groups.some(group => {
    try { return /^populated 1$/m.test(fs.readFileSync(`${group}/cgroup.events`, 'utf8')); }
    catch { return false; } // systemd removes the group when the service ends.
  });
}
