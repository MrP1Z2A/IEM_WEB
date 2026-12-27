'use strict';
// Where the app's own files are, in development and in the installed app.
const path = require('path');

function paths(appRoot) {
  const target = `${process.platform}-${process.arch}`;
  const exe = process.platform === 'win32' ? 'postgrest.exe' : 'postgrest';
  return {
    webDir: path.join(appRoot, 'web'),
    dbDir: path.join(appRoot, 'db'),
    postgrestBin: path.join(appRoot, 'bin', target, exe).replace('app.asar', 'app.asar.unpacked'),
  };
}

module.exports = { paths };
