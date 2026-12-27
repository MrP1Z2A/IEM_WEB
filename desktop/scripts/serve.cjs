#!/usr/bin/env node
// Runs the offline stack without a window (for testing):
//   node scripts/serve.cjs [dataDir] [--school "Name" slug]
'use strict';
const path = require('path');
const { startStack } = require('../src/stack.cjs');
const { paths } = require('../src/paths.cjs');

const args = process.argv.slice(2);
const i = args.indexOf('--school');
const school = i >= 0 ? { name: args[i + 1], slug: args[i + 2] } : undefined;
const dataDir = args[0] && !args[0].startsWith('--') ? path.resolve(args[0]) : path.join(__dirname, '..', '.data');

startStack({ ...paths(path.join(__dirname, '..')), dataDir, school }).then((stack) => {
  const stop = () => stack.stop().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}).catch((e) => { console.error(e); process.exit(1); });
