// Pulls remote jobs from public job-board APIs and writes data/jobs.json.
// Runs in GitHub Actions every 6 hours, so the boards get a handful of
// requests a day instead of one per visitor.
//
// Sources and their terms (we follow both):
//   Remote OK - link back to the job on Remote OK and name Remote OK as the source
//   Jobicy    - credit Jobicy with a direct link; apply buttons go to the Jobicy job URL
//
// Usage: node scripts/fetch-jobs.mjs [--fallback https://<site>/data/jobs.json]

import { writeFile, mkdir } from 'node:fs/promises';
import { fromRemoteOK, fromJobicy, dedupe } from '../lib/normalize.mjs';

const UA = 'RemoteRunway/1.0 (+https://github.com/coclaussen-source/remote-runway)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(url) {
  const res = await fetch(url, { headers: { 'user-agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.json();
}

async function remoteOK() {
  const data = await getJson('https://remoteok.com/api');
  return data.slice(1).map(fromRemoteOK).filter(Boolean); // first element is the legal notice
}

async function jobicy(pages = 3) {
  const out = [];
  let cursor = '';
  for (let i = 0; i < pages; i++) {
    const data = await getJson('https://jobicy.com/api/jobs?count=100' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
    out.push(...(data.jobs || []).map(fromJobicy).filter(Boolean));
    if (!data.hasMore || !data.nextCursor) break;
    cursor = data.nextCursor;
    await sleep(1500);
  }
  return out;
}

async function main() {
  const fallbackIdx = process.argv.indexOf('--fallback');
  const fallbackUrl = fallbackIdx > -1 ? process.argv[fallbackIdx + 1] : '';
  const sources = { 'Remote OK': remoteOK, Jobicy: jobicy };
  const all = [];
  const report = {};
  for (const [name, fn] of Object.entries(sources)) {
    try {
      const jobs = await fn();
      all.push(...jobs);
      report[name] = jobs.length;
    } catch (err) {
      report[name] = 'failed: ' + err.message;
    }
  }
  let jobs = dedupe(all).sort((a, b) => String(b.postedAt).localeCompare(String(a.postedAt)));

  if (!jobs.length && fallbackUrl) {
    // Every source failed: keep serving the last good list instead of an empty site.
    try {
      const prev = await getJson(fallbackUrl);
      jobs = prev.jobs || [];
      report.fallback = `reused ${jobs.length} jobs from ${fallbackUrl}`;
    } catch (err) {
      report.fallback = 'failed: ' + err.message;
    }
  }

  await mkdir(new URL('../data/', import.meta.url), { recursive: true });
  await writeFile(new URL('../data/jobs.json', import.meta.url), JSON.stringify({
    updatedAt: new Date().toISOString(),
    sources: [
      { name: 'Remote OK', url: 'https://remoteok.com' },
      { name: 'Jobicy', url: 'https://jobicy.com' }
    ],
    count: jobs.length,
    jobs
  }));
  console.log(JSON.stringify({ total: jobs.length, ...report }, null, 2));
  if (!jobs.length) console.warn('WARNING: no jobs fetched; the site will show its sample jobs until the next run.');
}

main();
