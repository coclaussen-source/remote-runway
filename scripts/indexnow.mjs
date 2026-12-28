// IndexNow tells Bing (and DuckDuckGo, Yandex and others that share it) which pages changed, so
// new jobs get picked up in hours instead of weeks. Free, no account. The key file at the site
// root proves we own the domain.
//
// Usage: node scripts/indexnow.mjs <old sitemap.xml> <new sitemap.xml> <payload out.json>
// Writes the request body for the URLs that were added or removed since the last deploy.

import { readFile, writeFile } from 'node:fs/promises';

const KEY = 'ce6c4489222b4462f19d2cff48496e61';
const HOST = 'remotefreeway.com';
const urls = (xml) => new Set([...String(xml).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].replace(/&amp;/g, '&')));

const [oldFile, newFile, outFile] = process.argv.slice(2);
const before = urls(await readFile(oldFile, 'utf8').catch(() => ''));
const after = urls(await readFile(newFile, 'utf8'));
// First run (no old sitemap): send everything. After that: only what changed, plus the list pages.
const changed = before.size
  ? [...after].filter((u) => !before.has(u)).concat([...before].filter((u) => !after.has(u)), [...after].filter((u) => !/\/jobs\//.test(u)))
  : [...after];
const urlList = [...new Set(changed)].filter((u) => u.startsWith('https://' + HOST + '/')).slice(0, 10000);
await writeFile(outFile, JSON.stringify({ host: HOST, key: KEY, keyLocation: `https://${HOST}/${KEY}.txt`, urlList }));
console.log(JSON.stringify({ before: before.size, after: after.size, sending: urlList.length }));
