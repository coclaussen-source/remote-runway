// Pulls remote jobs straight from companies' own hiring pages and writes data/jobs.json.
// Runs in GitHub Actions every 6 hours, so each company gets a few requests a day
// instead of one per visitor.
//
// Sources: the public job feeds of Greenhouse, Lever, Ashby, SmartRecruiters, Workable, BambooHR,
// Teamtailor and Breezy, the hiring
// systems companies use to post their jobs. No middleman job boards: every "Apply"
// link is the company's own job page and application form.
// The list of companies is in scripts/companies.json.
//
// Usage: node scripts/fetch-jobs.mjs [--fallback https://<site>/data/jobs.json]

import { writeFile, mkdir, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { fromGreenhouse, fromLever, fromAshby, fromSmartRecruiters, fromWorkable, fromBambooHR, fromTeamtailor, fromBreezy, dedupe, PLACEHOLDER, salaryFromText, typeFromText } from '../lib/normalize.mjs';

const UA = 'RemoteFreeway/1.0 (+https://github.com/coclaussen-source/remote-runway)';
const PER_COMPANY = 30; // newest remote jobs kept per company, so a few giants can't bury everyone else
const MAX_AGE_DAYS = 60;
const MAX_JOBS = 1100; // enough to say "1,000+ jobs" with room to spare
const SHORT_DESC = 3500; // characters of each description kept in data/jobs.json
const DIRECT = new Set(['Greenhouse', 'Lever', 'Ashby', 'SmartRecruiters', 'Workable', 'BambooHR', 'Teamtailor', 'Breezy']);

async function getJson(url, init = {}) {
  const res = await fetch(url, { ...init, headers: { 'user-agent': UA, accept: 'application/json', ...(init.headers || {}) }, signal: AbortSignal.timeout(30000) });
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

const fresh = (j) => j && j.url && !PLACEHOLDER.test(j.title) && (!j.postedAt || Date.parse(j.postedAt) >= Date.now() - MAX_AGE_DAYS * 86400000);

// SmartRecruiters and Workable list jobs without descriptions, so we page through the list,
// keep the newest remote ones, then fetch details only for those.
async function detailsFor(items, getDetail) {
  const out = [];
  await pool(items.map((it) => async () => { let d = null; try { d = await getDetail(it); } catch (_) { /* keep the job without a description */ } out.push([it, d]); }), 4);
  return out;
}

async function fetchSmartRecruiters(board, company) {
  const base = `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(board)}/postings`;
  const items = [];
  for (let offset = 0, page = 0; page < 60; page++, offset += 100) {
    const d = await getJson(`${base}?limit=100&offset=${offset}`);
    const c = d.content || [];
    items.push(...c);
    if (!c.length || offset + 100 >= (d.totalFound || 0)) break;
  }
  const remote = items.filter((p) => p.location && p.location.remote === true && p.location.hybrid !== true)
    .sort((a, b) => String(b.releasedDate).localeCompare(String(a.releasedDate))).slice(0, PER_COMPANY);
  const pairs = await detailsFor(remote, (p) => getJson(`${base}/${encodeURIComponent(p.id)}`));
  return newestPerCompany(pairs.map(([p, d]) => fromSmartRecruiters(p, d, board, company)).filter(fresh));
}

async function fetchWorkable(board, company) {
  const base = `https://apply.workable.com/api/v3/accounts/${encodeURIComponent(board)}/jobs`;
  const items = [];
  let token;
  for (let page = 0; page < 30; page++) {
    const body = { query: '', location: [], department: [], worktype: [], remote: [] };
    if (token) body.token = token;
    const d = await getJson(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    items.push(...(d.results || []));
    token = d.nextPage;
    if (!token || !(d.results || []).length) break;
  }
  const remote = items.filter((j) => j.remote === true || String(j.workplace || '').toLowerCase() === 'remote')
    .sort((a, b) => String(b.published).localeCompare(String(a.published))).slice(0, PER_COMPANY);
  const pairs = await detailsFor(remote, (j) => getJson(`https://apply.workable.com/api/v2/accounts/${encodeURIComponent(board)}/jobs/${encodeURIComponent(j.shortcode)}`));
  return newestPerCompany(pairs.map(([j, d]) => fromWorkable(j, d, board, company)).filter(fresh));
}

async function getText(url) {
  const res = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

async function fetchBambooHR(board, company) {
  const base = `https://${encodeURIComponent(board)}.bamboohr.com/careers`;
  const list = (await getJson(`${base}/list`)).result || [];
  const remote = list.filter((j) => String(j.locationType) === '1').slice(0, PER_COMPANY);
  const pairs = await detailsFor(remote, async (j) => ((await getJson(`${base}/${encodeURIComponent(j.id)}/detail`)).result || {}).jobOpening);
  return newestPerCompany(pairs.map(([j, d]) => fromBambooHR(j, d, board, company)).filter(fresh));
}

async function fetchTeamtailor(board, company) {
  const xml = await getText(`https://${encodeURIComponent(board)}.teamtailor.com/jobs.rss`);
  const items = xml.split('<item>').slice(1).map((x) => x.split('</item>')[0]);
  return newestPerCompany(items.map((x) => fromTeamtailor(x, board, company)).filter(fresh));
}

// Breezy job pages carry Google job markup; that's where the description and date live.
function jobLd(html) {
  for (const m of String(html).matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { const d = JSON.parse(m[1]); const all = [].concat(d['@graph'] || d); const jp = all.find((x) => x && x['@type'] === 'JobPosting'); if (jp) return jp; } catch (_) { /* not JSON */ }
  }
  return null;
}

async function fetchBreezy(board, company) {
  const list = await getJson(`https://${encodeURIComponent(board)}.breezy.hr/json`);
  const remote = (Array.isArray(list) ? list : []).filter((j) => [j.location, ...(j.locations || [])].some((l) => l && l.is_remote))
    .sort((a, b) => String(b.published_date).localeCompare(String(a.published_date))).slice(0, PER_COMPANY);
  const pairs = await detailsFor(remote, async (j) => (j.url ? jobLd(await getText(j.url)) : null));
  return newestPerCompany(pairs.map(([j, ld]) => fromBreezy(j, ld, board, company)).filter(fresh));
}

const CUSTOM = { smartrecruiters: fetchSmartRecruiters, workable: fetchWorkable, bamboohr: fetchBambooHR, teamtailor: fetchTeamtailor, breezy: fetchBreezy };

async function fetchBoard(platform, board, company) {
  if (CUSTOM[platform]) return CUSTOM[platform](board, company);
  const p = PLATFORMS[platform];
  const data = await getJson(p.url(board));
  return newestPerCompany(p.jobs(data).map((j) => p.norm(j, board, company)).filter(fresh));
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
  for (const platform of [...Object.keys(PLATFORMS), ...Object.keys(CUSTOM)]) {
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
  // Many boards leave pay and job type blank even when the description states them.
  for (const j of all) {
    if (!j.salaryMin) { const p = salaryFromText(j.description); if (p) Object.assign(j, { salaryMin: p.min, salaryMax: p.max, currency: p.currency }); }
    if (!j.type) j.type = typeFromText(j.title, j.description);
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

  const meta = {
    updatedAt: new Date().toISOString(),
    sources: [{ name: 'Company hiring pages (Greenhouse, Lever, Ashby, SmartRecruiters, Workable, BambooHR, Teamtailor, Breezy)', url: '' }],
    count: jobs.length
  };
  // The app downloads data/jobs.json on every visit, so it keeps a short description (enough for
  // match scores). The job pages (scripts/build-pages.mjs) get the full text from .build/, which
  // is not published.
  await mkdir(new URL('../data/', import.meta.url), { recursive: true });
  await mkdir(new URL('../.build/', import.meta.url), { recursive: true });
  await writeFile(new URL('../data/jobs.json', import.meta.url), JSON.stringify({ ...meta, jobs: jobs.map((j) => ({ ...j, description: String(j.description || '').slice(0, SHORT_DESC) })) }));
  await writeFile(new URL('../.build/jobs-full.json', import.meta.url), JSON.stringify({ ...meta, jobs }));
  const bySource = {};
  for (const j of jobs) bySource[j.source] = (bySource[j.source] || 0) + 1;
  console.log(JSON.stringify({ total: jobs.length, bySource, ...report }, null, 2));
  if (!jobs.length) console.warn('WARNING: no jobs fetched; the site will show its sample jobs until the next run.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
