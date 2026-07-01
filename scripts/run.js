// scripts/run.js - locates the CMake-built binary and runs it.
const { spawnSync, } = require('child_process');
const fs = require('fs');
const path = require('path');

const candidates = [
  path.join('build', 'Release', 'poolrooms.exe'),
  path.join('build', 'Debug', 'poolrooms.exe'),
  path.join('build', 'poolrooms.exe'),
  path.join('build', 'poolrooms'),
];

const exe = candidates.find(p => fs.existsSync(p));
if (!exe) {
  console.error('Could not find the built executable. Run "npm run build" first.');
  process.exit(1);
}

console.log('Launching ' + exe + ' ...');
const result = spawnSync(path.resolve(exe), [], { stdio: 'inherit', cwd: path.dirname(exe) });
process.exit(result.status || 0);
