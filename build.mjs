import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { catalog, combo, featuredIds } from './dist/catalog.js';

const text = path => readFile(path, 'utf8');
const hosting = JSON.parse(await text('.openai/hosting.json'));
if (!hosting.r2) throw new Error('Missing order storage binding');

const assets = {};
for (const [url, name, mime] of [
  ['/', 'index.html', 'text/html; charset=utf-8'],
  ['/staff', 'staff.html', 'text/html; charset=utf-8'],
  ['/style.css', 'style.css', 'text/css; charset=utf-8'],
  ['/app.js', 'app.js', 'text/javascript; charset=utf-8'],
  ['/staff.js', 'staff.js', 'text/javascript; charset=utf-8'],
  ['/staff/content', 'staff-content.html', 'text/html; charset=utf-8'],
  ['/staff/content.js', 'staff-content.js', 'text/javascript; charset=utf-8'],
  ['/catalog.js', 'catalog.js', 'text/javascript; charset=utf-8']
]) {
  assets[url] = [mime, await text('dist/' + name)];
}
const catalogVersion = createHash('sha256').update(assets['/catalog.js'][1]).digest('hex').slice(0, 12);
assets['/app.js'][1] = assets['/app.js'][1].replace('./catalog.js', './catalog.js?v=' + catalogVersion);
const appVersion = createHash('sha256').update(assets['/app.js'][1]).digest('hex').slice(0, 12);
assets['/'][1] = assets['/'][1].replace('src="/app.js"', `src="/app.js?v=${appVersion}"`);
const styleVersion = createHash('sha256').update(assets['/style.css'][1]).digest('hex').slice(0, 12);
assets['/'][1] = assets['/'][1].replace('href="/style.css"', `href="/style.css?v=${styleVersion}"`);
assets['/staff/content'][1] = assets['/staff/content'][1].replace('href="/style.css"', 'href="/style.css?v=' + styleVersion + '"');
const editorVersion = createHash('sha256').update(assets['/staff/content.js'][1]).digest('hex').slice(0, 12);
assets['/staff/content'][1] = assets['/staff/content'][1].replace('src="/staff/content.js"', 'src="/staff/content.js?v=' + editorVersion + '"');
async function addPhoto(file, mime) {
  const contents = await readFile('dist/assets/' + file);
  assets['/assets/' + file] = [mime, contents.toString('base64')];
  return createHash('sha256').update(contents).digest('hex');
}
for (const name of ['logo', 'smash', 'taco', 'wafflehd']) {
  await addPhoto(name + '.jpg', 'image/jpeg');
}
const names = new Set();
const hashes = new Set();
const orderableItems = [...catalog, combo];
for (const item of orderableItems) {
  if (names.has(item.image)) throw new Error('Repeated image for ' + item.name);
  names.add(item.image);
  const hash = await addPhoto(item.image + '.webp', 'image/webp');
  if (hashes.has(hash)) throw new Error('Repeated photo contents for ' + item.name);
  hashes.add(hash);
}
const code = 'const catalog = ' + JSON.stringify(orderableItems) + ';\nconst assets = ' + JSON.stringify(assets) + ';\n' + 'const offerId = ' + JSON.stringify(combo.id) + ';\n' + 'const featuredIds = ' + JSON.stringify(featuredIds) + ';\n' + await text('content-worker.mjs') + '\n' + await text('worker.mjs');
await mkdir('dist/server', {recursive:true});
await writeFile('dist/server/index.js', code);
console.log('Verified ' + hashes.size + ' distinct menu and offer photos.');
