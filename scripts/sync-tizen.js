#!/usr/bin/env node
/**
 * Sync Vite dist into the classic Tizen Web paths the extension RDS packages:
 *   index.html, js/main.js, css/style.css
 */
import { cpSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const jsDir = join(root, 'js');
const cssDir = join(root, 'css');

if (!existsSync(join(dist, 'assets', 'app.js'))) {
  console.error('dist/assets/app.js missing — run vite build first');
  process.exit(1);
}

mkdirSync(jsDir, { recursive: true });
mkdirSync(cssDir, { recursive: true });

cpSync(join(dist, 'assets', 'app.js'), join(jsDir, 'main.js'));
if (existsSync(join(dist, 'assets', 'app.css'))) {
  cpSync(join(dist, 'assets', 'app.css'), join(cssDir, 'style.css'));
} else {
  writeFileSync(join(cssDir, 'style.css'), '/* empty */\n');
}

const html = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
    <meta name="description" content="HomeTV - Xtream Codes player" />
    <title>HomeTV</title>
    <link rel="stylesheet" href="css/style.css" />
  </head>
  <body>
    <div id="root"></div>
    <!-- Supplied by the TV: defines window.webapis, which AVPlay needs. Missing in a browser. -->
    <script src="$WEBAPIS/webapis/webapis.js"></script>
    <script src="js/main.js"></script>
  </body>
</html>
`;

writeFileSync(join(root, 'index.html'), html);

// Also keep www/ for reference / manual installs
const www = join(root, 'www');
mkdirSync(join(www, 'assets'), { recursive: true });
cpSync(join(jsDir, 'main.js'), join(www, 'assets', 'app.js'));
cpSync(join(cssDir, 'style.css'), join(www, 'assets', 'app.css'));
writeFileSync(
  join(www, 'index.html'),
  html.replace('css/style.css', './assets/app.css').replace('js/main.js', './assets/app.js')
);

console.log('Synced build → index.html, js/main.js, css/style.css (Tizen RDS paths)');
