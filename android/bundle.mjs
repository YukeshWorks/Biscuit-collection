// Puts the interface into one HTML file: node bundle.mjs <out.html>
import { readFileSync, writeFileSync } from 'node:fs';
const read = (f) => readFileSync(new URL(`./app/assets/${f}`, import.meta.url), 'utf8');
const files = { 'style.css': 'style', 'nacl-fast.min.js': 'script', 'blake2b.js': 'script', 'ideas.js': 'script', 'app.js': 'script' };
let html = read('index.html');
for (const [file, tag] of Object.entries(files)) {
  const mark = `<!-- ${file} -->`;
  if (!html.includes(mark)) throw new Error(`missing ${mark}`);
  html = html.replace(mark, () => `<${tag}>\n${read(file).replace(/<\/script/gi, '<\\/script')}\n</${tag}>`);
}
writeFileSync(process.argv[2], html);
