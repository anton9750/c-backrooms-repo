#!/usr/bin/env node
// regen-setup.js - rebuilds setup.js's FILES map directly from the files on
// disk (src/, shaders/, CMakeLists.txt), so setup.js always matches reality.
// Run this after hand-editing any generated file. Uses template literals
// (backticks) instead of single-line escaped strings so setup.js stays
// readable and diffable.
const fs = require('fs');
const path = require('path');

const FILE_LIST = [
  'src/main.cpp',
  'src/geom.h',
  'src/maze.h',
  'src/audio.h',
  'src/shader.h',
  'src/gl_core.h',
  'src/gl_core.cpp',
  'shaders/tile.vert',
  'shaders/tile.frag',
  'shaders/water.vert',
  'shaders/water.frag',
  'shaders/unlit.vert',
  'shaders/unlit.frag',
  'CMakeLists.txt',
];

function toTemplateLiteral(content) {
  // Escape backticks, backslashes, and ${ sequences so the content is safe
  // inside a JS template literal.
  return content
    .replace(/\\/g, '\\\\')
    .replace(/`/g, '\\`')
    .replace(/\$\{/g, '\\${');
}

const entries = FILE_LIST.map((relPath) => {
  const content = fs.readFileSync(relPath, 'utf8');
  return `  ${JSON.stringify(relPath)}: \`${toTemplateLiteral(content)}\``;
}).join(',\n\n');

const header = `#!/usr/bin/env node
/**
 * setup.js
 * Generates the full "Poolrooms" C++/OpenGL project folder structure
 * (CMakeLists.txt, src/, shaders/) in the current directory.
 *
 * This is a maze-of-rooms flooded pool facility: a randomized-DFS layout of
 * interconnected rooms (variable pool depth, some deliberately too shallow,
 * with slides), flickering ceiling light panels that cast real point light
 * falloff, footstep/static/ambient audio synthesized at runtime (no sound
 * assets), wall collision, and an objective: reach the warm light at the
 * far end of the facility.
 *
 * Regenerate this file after editing src/ or shaders/ by hand with:
 *   node regen-setup.js
 *
 * Usage:
 *   npm install
 *   node setup.js
 *   npm run build
 *   npm run start
 */
const fs = require('fs');
const path = require('path');

const FILES = {
${entries}
};

function ensureDir(filePath) {
  const dir = path.dirname(filePath);
  if (dir && dir !== '.') fs.mkdirSync(dir, { recursive: true });
}

console.log('Generating Poolrooms project structure...');
for (const [relPath, content] of Object.entries(FILES)) {
  ensureDir(relPath);
  fs.writeFileSync(relPath, content, 'utf8');
  console.log('  wrote ' + relPath);
}
console.log('');
console.log('Done! Project structure created:');
console.log('  CMakeLists.txt');
console.log('  src/   (main.cpp, maze.h, geom.h, audio.h, gl_core.h/.cpp, shader.h)');
console.log('  shaders/ (tile.*, water.*, unlit.*)');
console.log('');
console.log('Next steps:');
console.log('  npm run build   # configures + builds with CMake (fetches GLFW + GLM automatically)');
console.log('  npm run start   # runs the built executable');
`;

fs.writeFileSync('setup.js', header, 'utf8');
console.log('Wrote setup.js from ' + FILE_LIST.length + ' source files.');
