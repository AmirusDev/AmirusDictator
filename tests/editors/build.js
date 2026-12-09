'use strict';
// Bundles each page under engines/ together with the editor it sets up, into a folder that a test server can
// serve: <name>.html, <name>.js and, where the editor brings a style sheet, <name>.css.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ENGINES = path.join(__dirname, 'engines');

async function build() {
  let esbuild;
  try { esbuild = require('esbuild'); } catch (err) {
    throw new Error('The editors are not installed. Run them with: npm run test:editors', { cause: err });
  }
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'amirus-editors-'));
  const names = fs.readdirSync(ENGINES).filter(file => file.endsWith('.js') && file !== 'page.js').map(file => file.slice(0, -3));
  await esbuild.build({
    entryPoints: names.map(name => path.join(ENGINES, name + '.js')),
    outdir: out,
    bundle: true,
    format: 'iife',
    define: { global: 'window', 'process.env.NODE_ENV': '"production"' },   // what React and Draft.js expect to find
    logLevel: 'error',
  });
  for (const name of names) {
    const styles = fs.existsSync(path.join(out, name + '.css')) ? `<link rel="stylesheet" href="${name}.css">` : '';
    fs.writeFileSync(path.join(out, name + '.html'), `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"><link rel="icon" href="data:,">
<title>${name}</title>
${styles}
<style>
  body { font: 16px/1.5 system-ui, sans-serif; margin: 24px; max-width: 640px; }
  #editor { min-height: 140px; border: 1px solid #999; padding: 8px; }
  .ProseMirror, .public-DraftEditor-content { min-height: 120px; white-space: pre-wrap; outline: none; }
  trix-editor { display: block; min-height: 120px; }
</style>
</head>
<body>
<div id="editor"></div>
<script src="${name}.js"></script>
</body>
</html>
`);
  }
  return out;
}

module.exports = { build };
