import fs from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { JunctionSvg } from '../src/branding/Junction.js';

fs.writeFileSync('assets/logo/lkp-logo.svg', renderToStaticMarkup(createElement(JunctionSvg)) + '\n');
