// Builds the pages search engines can index: one per job, plus category, location and company
// pages, a hub that links them all, a 404 page and the sitemap. Runs in GitHub Actions after
// fetch-jobs.mjs, every 6 hours, so filled jobs drop off and new ones appear.
//
// Usage: node scripts/build-pages.mjs <site folder>   (the folder that gets published, e.g. _site)

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { FAMILY_PAGES, familiesOf } from '../lib/families.js';
import { jobPath, companyPath } from '../lib/slug.js';
import { eligibility } from '../lib/match.js';

export const SITE = 'https://remotefreeway.com';
const LIST_LIMIT = 200; // jobs listed on one category/location page
const COMBO_MIN = 5;
const LISTING_DAYS = 60; // matches MAX_AGE_DAYS in fetch-jobs.mjs // a "category in location" page needs at least this many jobs

export const REGION_PAGES = {
  us: { slug: 'usa', name: 'the USA', short: 'USA' },
  canada: { slug: 'canada', name: 'Canada', short: 'Canada' },
  uk: { slug: 'uk', name: 'the UK', short: 'UK' },
  europe: { slug: 'europe', name: 'Europe', short: 'Europe' },
  latam: { slug: 'latin-america', name: 'Latin America', short: 'Latin America' },
  asia: { slug: 'asia-pacific', name: 'Asia-Pacific', short: 'Asia-Pacific' }
};

// ---------- small helpers ----------
export const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const day = (iso) => { const t = Date.parse(iso); return Number.isNaN(t) ? '' : new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }); };
const newestFirst = (a, b) => String(b.postedAt || '').localeCompare(String(a.postedAt || ''));
const plural = (n, one, many = one + 's') => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
const listNames = (names) => (names.length < 3 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

// Job text arrives as plain text with "• " bullets. Turn it into simple, safe HTML.
export function textToHtml(text) {
  const out = [];
  for (const block of String(text || '').split(/\n{2,}/)) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!lines.length) continue;
    let para = [];
    let list = [];
    const flushPara = () => { if (para.length) out.push(`<p>${para.map(esc).join('<br>')}</p>`); para = []; };
    const flushList = () => { if (list.length) out.push(`<ul>${list.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>`); list = []; };
    for (const l of lines) {
      if (/^[•\-*]\s+/.test(l)) { flushPara(); list.push(l.replace(/^[•\-*]\s+/, '')); }
      else { flushList(); para.push(l); }
    }
    flushPara();
    flushList();
  }
  return out.join('\n');
}

// ---------- countries, for Google's "who can apply" field on remote jobs ----------
const US_STATES = 'AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC';
const COUNTRIES = [
  ['USA', new RegExp(`\\b(us|usa|u\\.s\\.|united states|america)\\b|,\\s*(${US_STATES})\\b`, 'i')],
  ['Canada', /\bcanada\b/i], ['United Kingdom', /\b(uk|united kingdom|england|scotland|wales|london)\b/i],
  ['Ireland', /\bireland\b/i], ['Germany', /\bgermany\b/i], ['France', /\bfrance\b/i], ['Spain', /\bspain\b/i],
  ['Portugal', /\bportugal\b/i], ['Netherlands', /\bnetherlands\b/i], ['Belgium', /\bbelgium\b/i], ['Italy', /\bitaly\b/i],
  ['Poland', /\bpoland\b/i], ['Romania', /\bromania\b/i], ['Czechia', /\bczech/i], ['Austria', /\baustria\b/i],
  ['Switzerland', /\bswitzerland\b/i], ['Sweden', /\bsweden\b/i], ['Denmark', /\bdenmark\b/i], ['Finland', /\bfinland\b/i],
  ['Norway', /\bnorway\b/i], ['Greece', /\bgreece\b/i], ['Hungary', /\bhungary\b/i], ['Bulgaria', /\bbulgaria\b/i],
  ['Croatia', /\bcroatia\b/i], ['Serbia', /\bserbia\b/i], ['Ukraine', /\bukraine\b/i], ['Estonia', /\bestonia\b/i],
  ['Mexico', /\bmexico\b/i], ['Brazil', /\bbrazil\b/i], ['Argentina', /\bargentina\b/i], ['Colombia', /\bcolombia\b/i],
  ['Chile', /\bchile\b/i], ['Peru', /\bperu\b/i], ['Costa Rica', /\bcosta rica\b/i], ['Uruguay', /\buruguay\b/i],
  ['India', /\bindia\b/i], ['Philippines', /\bphilippines\b/i], ['Singapore', /\bsingapore\b/i], ['Japan', /\bjapan\b/i],
  ['South Korea', /\bkorea\b/i], ['Australia', /\baustralia\b/i], ['New Zealand', /\bnew zealand\b/i],
  ['Malaysia', /\bmalaysia\b/i], ['Indonesia', /\bindonesia\b/i], ['Vietnam', /\bvietnam\b/i], ['Israel', /\bisrael\b/i],
  ['United Arab Emirates', /\b(uae|united arab emirates|dubai)\b/i], ['South Africa', /\bsouth africa\b/i]
];
export const countriesIn = (location) => COUNTRIES.filter(([, re]) => re.test(location || '')).map(([name]) => name);

const EMPLOYMENT = [[/intern/i, 'INTERN'], [/part/i, 'PART_TIME'], [/contract|freelance|contractor/i, 'CONTRACTOR'], [/temp/i, 'TEMPORARY'], [/full|permanent/i, 'FULL_TIME']];

// Google's job-posting markup. Left out when we can't say who may apply (Google requires it for
// remote jobs) or when the posting date is unknown, so we never publish markup Google rejects.
export function jobPostingLd(job) {
  const countries = countriesIn(job.location);
  if (!countries.length || !job.postedAt || Number.isNaN(Date.parse(job.postedAt))) return null;
  const ld = {
    '@context': 'https://schema.org/',
    '@type': 'JobPosting',
    title: job.title,
    description: textToHtml(job.description) || `<p>${esc(job.title)} at ${esc(job.company)}. Full details are on the company's job page.</p>`,
    datePosted: new Date(job.postedAt).toISOString(),
    // Jobs leave the site (and this page is removed) 60 days after posting, or sooner if filled.
    validThrough: new Date(Date.parse(job.postedAt) + LISTING_DAYS * 86400000).toISOString(),
    hiringOrganization: { '@type': 'Organization', name: job.company },
    jobLocationType: 'TELECOMMUTE',
    applicantLocationRequirements: countries.map((name) => ({ '@type': 'Country', name })),
    identifier: { '@type': 'PropertyValue', name: job.company, value: String(job.id) },
    directApply: false,
    url: SITE + jobPath(job)
  };
  const et = EMPLOYMENT.find(([re]) => re.test(job.type || ''));
  if (et) ld.employmentType = et[1];
  if (job.salaryMin && job.currency) {
    ld.baseSalary = { '@type': 'MonetaryAmount', currency: job.currency, value: { '@type': 'QuantitativeValue', minValue: job.salaryMin, ...(job.salaryMax ? { maxValue: job.salaryMax } : {}), unitText: 'YEAR' } };
  }
  return ld;
}

const NOINDEX = '<meta name="robots" content="noindex">';
const noindex = (html) => html.replace('<link rel="canonical"', `${NOINDEX}\n  <link rel="canonical"`);

const ldScript = (obj) => (obj ? `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, '\\u003c')}</script>` : '');

const money = (j) => {
  if (!j.salaryMin) return '';
  const k = (n) => (n >= 1000 ? Math.round(n / 1000) + 'k' : String(n));
  const sym = { USD: '$', CAD: 'CA$', GBP: '£', EUR: '€', AUD: 'A$' }[j.currency] ?? (j.currency ? j.currency + ' ' : '$');
  return sym + k(j.salaryMin) + (j.salaryMax && j.salaryMax !== j.salaryMin ? '–' + k(j.salaryMax) : '');
};

// ---------- page shell ----------
function page({ title, description, canonical, body, ld = [], ogType = 'website' }) {
  const url = SITE + canonical;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}">
  <link rel="canonical" href="${esc(url)}">
  <meta property="og:type" content="${ogType}">
  <meta property="og:site_name" content="Remote Freeway">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(description)}">
  <meta property="og:url" content="${esc(url)}">
  <meta property="og:image" content="${SITE}/assets/og.png">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="icon" href="/assets/icon.svg" type="image/svg+xml">
  <link rel="apple-touch-icon" href="/assets/icon-180.png">
  <link rel="stylesheet" href="/styles.css">
  ${ld.filter(Boolean).map(ldScript).join('\n  ')}
</head>
<body>
  <header class="topbar">
    <a class="brand" href="/" aria-label="Remote Freeway home">
      <svg width="28" height="28" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="6" fill="currentColor"/><path d="M6 17 L12 7 L18 17" stroke="#fff" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>
      <span>Remote Freeway</span>
    </a>
    <nav class="tabs"><a href="/#jobs">Search all jobs</a><a href="/remote-jobs/">Browse</a></nav>
  </header>
  <main class="page seo">
${body}
  </main>
  <footer class="foot">
    ${browseLinksHtml()}
    <p>Jobs come straight from companies’ own hiring pages. Every Apply button goes to the company’s real application, with no middleman sign-ups or fees.</p>
    <p><a href="/about.html">About</a> · <a href="/privacy.html">Privacy</a> · <a href="/about.html#contact">Contact</a></p>
    <p class="small">Not affiliated with the companies listed. Job details come from their public job pages, so check the posting before you apply.</p>
  </footer>
  <script src="/config.js"></script>
  <script type="module">import { startStats } from '/lib/stats.js'; startStats();</script>
</body>
</html>
`;
}

export function browseLinksHtml() {
  const cats = Object.values(FAMILY_PAGES).map((f) => `<a href="/remote-jobs/${f.slug}/">${esc(f.name)}</a>`).join(' · ');
  const regs = Object.values(REGION_PAGES).map((r) => `<a href="/remote-jobs-in/${r.slug}/">${esc(r.short)}</a>`).join(' · ');
  return `<nav class="browse" aria-label="Browse remote jobs"><p><b>Remote jobs by category:</b> ${cats}</p><p><b>Remote jobs in:</b> ${regs} · <a href="/companies/">All companies</a></p></nav>`;
}

const crumbs = (items) => {
  const html = `<nav class="crumbs" aria-label="Breadcrumb">${items.map(([name, href], i) => (i === items.length - 1 ? `<span>${esc(name)}</span>` : `<a href="${href}">${esc(name)}</a>`)).join(' › ')}</nav>`;
  const ld = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: items.map(([name, href], i) => ({ '@type': 'ListItem', position: i + 1, name, item: SITE + href })) };
  return { html, ld };
};

const jobLine = (j) => `<li><a href="${jobPath(j)}">${esc(j.title)}</a><span class="meta"><span>${esc(j.company)}</span><span>${esc(j.location)}</span>${j.postedAt ? `<span>Posted ${day(j.postedAt)}</span>` : ''}${money(j) ? `<span>${esc(money(j))}</span>` : ''}</span></li>`;

function jobList(jobs, moreHref = '/#jobs') {
  const shown = jobs.slice(0, LIST_LIMIT);
  const more = jobs.length - shown.length;
  return `<ul class="job-list">\n${shown.map(jobLine).join('\n')}\n</ul>${more > 0 ? `<p class="muted">Plus ${plural(more, 'more job')}. <a href="${moreHref}">Search and filter all jobs</a>.</p>` : ''}`;
}

const topCompanies = (jobs, n = 3) => {
  const c = new Map();
  for (const j of jobs) c.set(j.company, (c.get(j.company) || 0) + 1);
  return [...c.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([name]) => name);
};
const companyCount = (jobs) => new Set(jobs.map((j) => j.company)).size;

// ---------- the pages ----------
function jobPage(job, ctx) {
  const fams = familiesOf(job);
  const fam = fams[0];
  const regions = Object.keys(REGION_PAGES).filter((r) => eligibility(job.location, r) === 'yes');
  const trail = [['Remote jobs', '/remote-jobs/']];
  if (fam) trail.push([`${FAMILY_PAGES[fam].name} jobs`, `/remote-jobs/${FAMILY_PAGES[fam].slug}/`]);
  trail.push([job.title, jobPath(job)]);
  const bc = crumbs(trail);
  const sameCompany = ctx.byCompany.get(job.company).filter((j) => j !== job).slice(0, 5);
  const sameFamily = fam ? ctx.byFamily.get(fam).filter((j) => j !== job && j.company !== job.company).slice(0, 5) : [];
  const date = day(job.postedAt);
  const facts = [
    `<span>${esc(job.company)}</span>`,
    `<span>${esc(job.location)}</span>`,
    date ? `<span class="posted">Posted ${date}</span>` : '',
    money(job) ? `<span>${esc(money(job))}</span>` : '',
    job.type ? `<span>${esc(job.type)}</span>` : ''
  ].filter(Boolean).join('');
  const body = `    ${bc.html}
    <article class="job-page">
      <h1>${esc(job.title)}</h1>
      <div class="meta">${facts}</div>
      <p class="apply-row"><a class="btn primary" href="${esc(job.url)}" target="_blank" rel="noopener">Apply at ${esc(job.company)} ↗</a></p>
      <p class="muted small">Apply goes straight to ${esc(job.company)}’s own hiring page. No account on Remote Freeway needed.</p>
      <section class="job-desc">
        <h2>About this job</h2>
        ${textToHtml(job.description) || `<p>Read the full description on <a href="${esc(job.url)}" target="_blank" rel="noopener">${esc(job.company)}’s job page</a>.</p>`}
      </section>
      <p><a class="btn primary" href="${esc(job.url)}" target="_blank" rel="noopener">Apply at ${esc(job.company)} ↗</a></p>
      <p class="muted small">Something wrong with this job? Expired, not really remote, or looks like a scam? <a href="/about.html#contact">Let me know</a>.</p>
    </article>
    ${sameCompany.length ? `<section><h2>More remote jobs at ${esc(job.company)}</h2>${jobList(sameCompany)}<p><a href="${companyPath(job.company)}">All ${esc(job.company)} remote jobs →</a></p></section>` : ''}
    ${sameFamily.length ? `<section><h2>Similar remote ${esc(FAMILY_PAGES[fam].name.toLowerCase())} jobs</h2>${jobList(sameFamily)}<p><a href="/remote-jobs/${FAMILY_PAGES[fam].slug}/">All remote ${esc(FAMILY_PAGES[fam].name.toLowerCase())} jobs →</a></p></section>` : ''}
    ${regions.length ? `<p class="muted">Open to people in: ${regions.map((r) => `<a href="/remote-jobs-in/${REGION_PAGES[r].slug}/">${esc(REGION_PAGES[r].short)}</a>`).join(' · ')}</p>` : ''}`;
  return page({
    title: `${job.title} at ${job.company} (Remote) | Remote Freeway`,
    description: `${job.company} is hiring a remote ${job.title}. ${job.location}.${date ? ` Posted ${date}.` : ''} Apply directly on ${job.company}’s own hiring page, no sign-up.`.slice(0, 300),
    canonical: jobPath(job),
    body,
    ld: [jobPostingLd(job), bc.ld],
    ogType: 'article'
  });
}

function listPage({ title, h1, intro, canonical, jobs, trail, extra = '' }) {
  const bc = crumbs(trail);
  const body = `    ${bc.html}
    <h1>${esc(h1)}</h1>
    <p class="lead">${intro}</p>
    ${extra}
    ${jobs.length ? jobList(jobs) : '<p>No open jobs here right now. New jobs are added every 6 hours, so check back soon, or <a href="/#jobs">search all jobs</a>.</p>'}`;
  const ld = {
    '@context': 'https://schema.org', '@type': 'ItemList', name: h1, numberOfItems: Math.min(jobs.length, LIST_LIMIT),
    itemListElement: jobs.slice(0, LIST_LIMIT).map((j, i) => ({ '@type': 'ListItem', position: i + 1, url: SITE + jobPath(j), name: `${j.title} at ${j.company}` }))
  };
  const html = page({ title, description: intro.replace(/<[^>]+>/g, '').slice(0, 300), canonical, body, ld: [bc.ld, ld] });
  // An empty list is a thin page: keep it for visitors, but ask search engines to skip it for now.
  return jobs.length ? html : noindex(html);
}

const introFor = (jobs, what, updated) => {
  if (!jobs.length) return `Remote ${what} jobs, straight from the companies hiring. Every Apply button goes to the company’s own application.`;
  const tops = topCompanies(jobs);
  return `${plural(jobs.length, `remote ${what} job`)} from ${plural(companyCount(jobs), 'company', 'companies')}${tops.length ? `, including ${esc(listNames(tops))}` : ''}. Updated ${updated}. Every Apply button goes straight to the company’s own application. No sign-up, no paywall.`;
};

// ---------- build ----------
export async function buildPages(outDir, data) {
  const jobs = [...(data.jobs || [])].filter((j) => j && j.id && j.title && j.url).sort(newestFirst);
  const updated = day(data.updatedAt || new Date().toISOString()) || day(new Date().toISOString());
  const files = new Map(); // site path -> html
  const sitemap = [['/', data.updatedAt], ['/about.html'], ['/privacy.html']];
  const add = (p, html, lastmod) => { files.set(p, html); if (!html.includes(NOINDEX)) sitemap.push([p, lastmod]); };

  const byCompany = new Map();
  const byFamily = new Map(Object.keys(FAMILY_PAGES).map((f) => [f, []]));
  const byRegion = new Map(Object.keys(REGION_PAGES).map((r) => [r, []]));
  for (const j of jobs) {
    if (!byCompany.has(j.company)) byCompany.set(j.company, []);
    byCompany.get(j.company).push(j);
    for (const f of familiesOf(j)) byFamily.get(f).push(j);
    for (const r of byRegion.keys()) if (eligibility(j.location, r) === 'yes') byRegion.get(r).push(j);
  }
  const ctx = { byCompany, byFamily };

  // One page per job (two jobs can't share an address: the short id comes from the job id)
  const seen = new Set();
  for (const j of jobs) {
    const p = jobPath(j);
    if (seen.has(p)) continue;
    seen.add(p);
    add(p, jobPage(j, ctx), j.postedAt);
  }

  // Categories, and each category in each location when there are enough jobs
  for (const [fam, info] of Object.entries(FAMILY_PAGES)) {
    const list = byFamily.get(fam);
    const combos = Object.entries(REGION_PAGES)
      .map(([r, reg]) => [r, reg, list.filter((j) => eligibility(j.location, r) === 'yes')])
      .filter(([, , l]) => l.length >= COMBO_MIN);
    const extra = combos.length ? `<p class="muted">In your location: ${combos.map(([, reg, l]) => `<a href="/remote-jobs/${info.slug}/${reg.slug}/">${esc(reg.short)} (${l.length})</a>`).join(' · ')}</p>` : '';
    add(`/remote-jobs/${info.slug}/`, listPage({
      title: `Remote ${info.name} Jobs (${list.length} open) | Remote Freeway`,
      h1: `Remote ${info.name} Jobs`,
      intro: introFor(list, info.name.toLowerCase(), updated),
      canonical: `/remote-jobs/${info.slug}/`,
      jobs: list,
      trail: [['Remote jobs', '/remote-jobs/'], [`${info.name} jobs`, `/remote-jobs/${info.slug}/`]],
      extra
    }), data.updatedAt);
    for (const [, reg, l] of combos) {
      add(`/remote-jobs/${info.slug}/${reg.slug}/`, listPage({
        title: `Remote ${info.name} Jobs in ${reg.short} (${l.length} open) | Remote Freeway`,
        h1: `Remote ${info.name} Jobs in ${reg.name}`,
        intro: introFor(l, `${info.name.toLowerCase()}`, updated).replace(/^([\d,]+ remote [^.]+? jobs?)/, `$1 open to people in ${esc(reg.name)}`),
        canonical: `/remote-jobs/${info.slug}/${reg.slug}/`,
        jobs: l,
        trail: [['Remote jobs', '/remote-jobs/'], [`${info.name} jobs`, `/remote-jobs/${info.slug}/`], [reg.short, `/remote-jobs/${info.slug}/${reg.slug}/`]]
      }), data.updatedAt);
    }
  }

  // Locations
  for (const [r, reg] of Object.entries(REGION_PAGES)) {
    const list = byRegion.get(r);
    const cats = Object.entries(FAMILY_PAGES).map(([f, info]) => [info, list.filter((j) => familiesOf(j).includes(f)).length]).filter(([, n]) => n >= COMBO_MIN);
    add(`/remote-jobs-in/${reg.slug}/`, listPage({
      title: `Remote Jobs in ${reg.short} (${list.length} open) | Remote Freeway`,
      h1: `Remote Jobs in ${reg.name}`,
      intro: introFor(list, '', updated).replace('remote  job', 'remote job').replace(/^([\d,]+ remote jobs?)/, `$1 open to people in ${esc(reg.name)}`),
      canonical: `/remote-jobs-in/${reg.slug}/`,
      jobs: list,
      trail: [['Remote jobs', '/remote-jobs/'], [`In ${reg.short}`, `/remote-jobs-in/${reg.slug}/`]],
      extra: cats.length ? `<p class="muted">By category: ${cats.map(([info, n]) => `<a href="/remote-jobs/${info.slug}/${reg.slug}/">${esc(info.name)} (${n})</a>`).join(' · ')}</p>` : ''
    }), data.updatedAt);
  }

  // Companies
  const companies = [...byCompany.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  for (const [name, list] of companies) {
    add(companyPath(name), listPage({
      title: `${name} Remote Jobs (${list.length} open) | Remote Freeway`,
      h1: `${name} Remote Jobs`,
      intro: `${esc(name)} has ${plural(list.length, 'remote job')} open right now. Updated ${updated}. Every Apply button goes straight to ${esc(name)}’s own hiring page. No sign-up, no paywall.`,
      canonical: companyPath(name),
      jobs: list,
      trail: [['Remote jobs', '/remote-jobs/'], ['Companies', '/companies/'], [name, companyPath(name)]]
    }), data.updatedAt);
  }
  const bcCo = crumbs([['Remote jobs', '/remote-jobs/'], ['Companies', '/companies/']]);
  add('/companies/', page({
    title: `Companies Hiring Remote (${companies.length}) | Remote Freeway`,
    description: `${companies.length} companies hiring for remote jobs right now, with every job linking straight to the company’s own application.`,
    canonical: '/companies/',
    body: `    ${bcCo.html}
    <h1>Companies Hiring Remote</h1>
    <p class="lead">${plural(companies.length, 'company', 'companies')} with remote jobs open right now. Updated ${updated}.</p>
    <ul class="grid-links">${companies.map(([name, l]) => `<li><a href="${companyPath(name)}">${esc(name)}</a> <span class="muted">${l.length}</span></li>`).join('')}</ul>`,
    ld: [bcCo.ld]
  }), data.updatedAt);

  // Hub
  const bcHub = crumbs([['Remote jobs', '/remote-jobs/']]);
  add('/remote-jobs/', page({
    title: 'Browse Remote Jobs by Category, Location and Company | Remote Freeway',
    description: `${plural(jobs.length, 'remote job')} from ${plural(companies.length, 'company', 'companies')}, sorted by category, location and company. Every Apply button goes straight to the company. No sign-up, no paywall.`,
    canonical: '/remote-jobs/',
    body: `    ${bcHub.html}
    <h1>Browse Remote Jobs</h1>
    <p class="lead">${plural(jobs.length, 'remote job')} from ${plural(companies.length, 'company', 'companies')}, straight from their own hiring pages. Updated ${updated}. Want match scores and filters? <a href="/#jobs">Search all jobs</a>.</p>
    <h2>By category</h2>
    <ul class="grid-links">${Object.entries(FAMILY_PAGES).map(([f, info]) => `<li><a href="/remote-jobs/${info.slug}/">Remote ${esc(info.name)} jobs</a> <span class="muted">${byFamily.get(f).length}</span></li>`).join('')}</ul>
    <h2>By location</h2>
    <ul class="grid-links">${Object.entries(REGION_PAGES).map(([r, reg]) => `<li><a href="/remote-jobs-in/${reg.slug}/">Remote jobs in ${esc(reg.name)}</a> <span class="muted">${byRegion.get(r).length}</span></li>`).join('')}</ul>
    <h2>Most remote jobs right now</h2>
    <ul class="grid-links">${[...byCompany.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 24).map(([name, l]) => `<li><a href="${companyPath(name)}">${esc(name)}</a> <span class="muted">${l.length}</span></li>`).join('')}</ul>
    <p><a href="/companies/">See all ${companies.length} companies →</a></p>
    <h2>Newest remote jobs</h2>
    ${jobList(jobs.slice(0, 40))}`,
    ld: [bcHub.ld]
  }), data.updatedAt);

  // 404 (GitHub Pages serves it for any missing address, like a filled job)
  files.set('/404.html', noindex(page({
    title: 'Page not found | Remote Freeway',
    description: 'This page has moved or the job has been filled.',
    canonical: '/404.html',
    body: `    <h1>This job is gone, or the page moved</h1>
    <p class="lead">Jobs come and go fast. If you followed a link to a job, it has probably been filled or taken down by the company.</p>
    <p><a class="btn primary" href="/#jobs">Search all remote jobs</a></p>
    <p><a href="/remote-jobs/">Browse by category, location or company →</a></p>`
  })));

  // Write everything
  for (const [p, html] of files) {
    const file = p.endsWith('/') ? path.join(outDir, p, 'index.html') : path.join(outDir, p);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, html);
  }
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${sitemap.map(([p, lm]) => `  <url><loc>${esc(SITE + p)}</loc>${lm && !Number.isNaN(Date.parse(lm)) ? `<lastmod>${new Date(lm).toISOString().slice(0, 10)}</lastmod>` : ''}</url>`).join('\n')}\n</urlset>\n`;
  await writeFile(path.join(outDir, 'sitemap.xml'), xml);
  const lds = jobs.map(jobPostingLd).filter(Boolean);
  const markup = { jobsWithMarkup: lds.length, withSalary: lds.filter((l) => l.baseSalary).length, withType: lds.filter((l) => l.employmentType).length };
  return { pages: files.size, sitemapUrls: sitemap.length, jobs: seen.size, markup, urls: sitemap.map(([p]) => SITE + p) };
}

async function main() {
  const outDir = process.argv[2];
  if (!outDir) throw new Error('usage: node scripts/build-pages.mjs <site folder>');
  const root = new URL('..', import.meta.url);
  const source = ['.build/jobs-full.json', 'data/jobs.json', 'data/sample-jobs.json'].find((f) => existsSync(new URL(f, root)));
  const data = JSON.parse(await readFile(new URL(source, root), 'utf8'));
  const result = await buildPages(outDir, data);
  await mkdir(new URL('.build/', root), { recursive: true });
  await writeFile(new URL('.build/urls.json', root), JSON.stringify(result.urls));
  console.log(JSON.stringify({ source, pages: result.pages, jobPages: result.jobs, sitemapUrls: result.sitemapUrls, ...result.markup }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
