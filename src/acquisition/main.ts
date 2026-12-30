#!/usr/bin/env node

import { waitForWeather } from '../weather/rendering.js';
// Waiting here, before the other modules load, costs almost no processor time.
// Ending instead would make the timer start the whole program again every ten seconds.
if (process.argv.includes('--scheduled') && process.env.LKP_ACQUISITION_WORKER !== '1') await waitForWeather();
const { Command } = await import('commander');
const { terminateChildren, failureCode } = await import('./io.js');
const { registerContent } = await import('./cli.js');
const { startWorkerHeartbeat } = await import('./supervisor.js');
if(process.env.LKP_ACQUISITION_WORKER==='1')startWorkerHeartbeat();
const program=new Command().name('lkp-content').option('-c, --config <file>','channel config YAML');
registerContent(program);
for (const signal of ['SIGINT', 'SIGTERM'])
    process.on(signal, () => { terminateChildren(); process.exit(signal === 'SIGTERM' ? 143 : 130); });
program.parseAsync().catch(error => { console.error(`Content operation failed (${failureCode(error)}); consult content status/history. Provider responses and credentials are not logged.`); process.exitCode = 1; });
