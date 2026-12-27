// Writes the on-air LKP logo from the same ribbon geometry the films use.
// Run after changing src/characters/ribbon.ts or Mark.tsx: npm run branding:logo
import fs from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ChannelIcon } from '../src/characters/Mark.js';

fs.writeFileSync('assets/logo/lkp-logo.svg', `${renderToStaticMarkup(<ChannelIcon/>)}\n`);
