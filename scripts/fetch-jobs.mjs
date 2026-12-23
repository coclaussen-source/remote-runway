// Pulls remote jobs straight from companies' own hiring pages and writes data/jobs.json.
// Runs in GitHub Actions every 6 hours, so each company gets a few requests a day
// instead of one per visitor.
//
// Sources: the public job-board feeds of Greenhouse, Lever and Ashby, the hiring
// systems companies use to post their jobs. No middleman job boards: every "Apply"
// link is the company's own job page and application form.
// The list of companies is in scripts/companies.json.
//
// Usage: node scripts/fetch-jobs.mjs [--fallback https://<site>/data/jobs.json]

import { writeFile, mkdir, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { fromGreenhouse, fromLever, fromAshby, dedupe } from '../lib/normalize.mjs';

const UA = 'RemoteFreeway/1.0 (+https://github.com/coclaussen-source/remote-runway)';
const PER_COMPANY = 30; // newest remote jobs kept per company, so a few giants can't bury everyone else
const MAX_AGE_DAYS = 60;
const MAX_JOBS = 1100; // enough to say "1,000+ jobs" with room to spare
const DIRECT = new Set(['Greenhouse', 'Lever', 'Ashby']);

async function getJson(url) {
  const res = await fetch(url, { headers: { 'user-agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const PLATFORMS = {
  greenhouse: {
    url: (b) => `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(b)}/jobs?content=true`,
    jobs: (d) => d.jobs || [],
    norm: fromGreenhouse
  },
  lever: {
    url: (b) => `https://api.lever.co/v0/postings/${encodeURIComponent(b)}?mode=json`,
    jobs: (d) => (Array.isArray(d) ? d : []),
    norm: fromLever
  },
  ashby: {
    url: (b) => `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(b)}?includeCompensation=true`,
    jobs: (d) => d.jobs || [],
    norm: fromAshby
  }
};

export function newestPerCompany(jobs, limit = PER_COMPANY) {
  return [...jobs].sort((a, b) => String(b.postedAt).localeCompare(String(a.postedAt))).slice(0, limit);
}

async function fetchBoard(platform, board, company) {
  const p = PLATFORMS[platform];
  const data = await getJson(p.url(board));
  const cutoff = Date.now() - MAX_AGE_DAYS * 86400000;
  const jobs = p.jobs(data)
    .map((j) => p.norm(j, board, company))
    .filter((j) => j && j.url && (!j.postedAt || Date.parse(j.postedAt) >= cutoff));
  return newestPerCompany(jobs);
}

async function pool(tasks, size) {
  const results = [];
  let i = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (i < tasks.length) { const t = tasks[i++]; results.push(await t()); }
  }));
  return results;
}

async function main() {
  const fallbackIdx = process.argv.indexOf('--fallback');
  const fallbackUrl = fallbackIdx > -1 ? process.argv[fallbackIdx + 1] : '';
  const companies = JSON.parse(await readFile(new URL('./companies.json', import.meta.url), 'utf8'));

  const tasks = [];
  for (const platform of Object.keys(PLATFORMS)) {
    for (const [board, name] of Object.entries(companies[platform] || {})) {
      tasks.push(async () => {
        try { return { platform, board, jobs: await fetchBoard(platform, board, name) }; }
        catch (err) { return { platform, board, error: err.message, jobs: [] }; }
      });
    }
  }
  const results = await pool(tasks, 8);

  const report = { companies: tasks.length, withRemoteJobs: 0, noRemoteJobs: [], failed: [] };
  const all = [];
  for (const r of results) {
    if (r.error) report.failed.push(`${r.platform}/${r.board}: ${r.error}`);
    else if (!r.jobs.length) report.noRemoteJobs.push(`${r.platform}/${r.board}`);
    else report.withRemoteJobs++;
    all.push(...r.jobs);
  }
  let jobs = dedupe(all).sort((a, b) => String(b.postedAt).localeCompare(String(a.postedAt))).slice(0, MAX_JOBS);

  if (!jobs.length && fallbackUrl) {
    // Every company failed: keep serving the last good list instead of an empty site.
    // Only reuse jobs that link straight to the company.
    try {
      const prev = await getJson(fallbackUrl);
      jobs = (prev.jobs || []).filter((j) => DIRECT.has(j.source));
      report.fallback = `reused ${jobs.length} jobs from ${fallbackUrl}`;
    } catch (err) {
      report.fallback = 'failed: ' + err.message;
    }
  }

  await mkdir(new URL('../data/', import.meta.url), { recursive: true });
  await writeFile(new URL('../data/jobs.json', import.meta.url), JSON.stringify({
    updatedAt: new Date().toISOString(),
    sources: [{ name: 'Company hiring pages (Greenhouse, Lever, Ashby)', url: '' }],
    count: jobs.length,
    jobs
  }));
  console.log(JSON.stringify({ total: jobs.length, ...report }, null, 2));
  if (!jobs.length) console.warn('WARNING: no jobs fetched; the site will show its sample jobs until the next run.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
