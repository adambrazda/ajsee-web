import fs from 'node:fs/promises';
import { HISTORY_BASELINE } from '../../shared/sitemap-history.js';
import { readBaseline } from './read-baseline.js';

// Netlify interprets every exported name as a build lifecycle event.
export const onPreBuild = () => readBaseline();
export const onEnd = () => fs.rm(HISTORY_BASELINE,{force:true});
