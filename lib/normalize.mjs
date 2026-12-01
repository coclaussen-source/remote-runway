// Turn each job board's API format into one clean shape.
// Used by scripts/fetch-jobs.mjs (runs in GitHub Actions) and by the tests.

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', bull: '•' };

export function htmlToText(html) {
  if (!html) return '';
  return String(html)
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\s*li[^>]*>/gi, '\n• ')
    .replace(/<\/\s*(p|div|h[1-6]|ul|ol|li|section|tr)\s*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m)
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const httpsOnly = (u) => (typeof u === 'string' && /^https:\/\//i.test(u) ? u : '');
const clean = (s) => htmlToText(s).replace(/\s+/g, ' ').trim();
const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v)) : null);
const MAX_DESC = 7000;

export function fromRemoteOK(j) {
  if (!j || !j.id || !j.position) return null;
  return {
    id: 'remoteok-' + j.id,
    source: 'Remote OK',
    sourceHome: 'https://remoteok.com',
    url: httpsOnly(j.url) || httpsOnly(j.apply_url),
    title: clean(j.position),
    company: clean(j.company),
    logo: httpsOnly(j.company_logo || j.logo),
    location: clean(j.location) || 'Worldwide',
    tags: (j.tags || []).map((t) => clean(t).toLowerCase()).filter(Boolean).slice(0, 12),
    type: '',
    level: '',
    salaryMin: num(j.salary_min),
    salaryMax: num(j.salary_max),
    currency: num(j.salary_min) ? 'USD' : '',
    postedAt: j.date ? new Date(j.date).toISOString() : null,
    description: htmlToText(j.description).slice(0, MAX_DESC)
  };
}

export function fromJobicy(j) {
  if (!j || !j.id || !j.jobTitle) return null;
  const industries = Array.isArray(j.jobIndustry) ? j.jobIndustry : [j.jobIndustry].filter(Boolean);
  return {
    id: 'jobicy-' + j.id,
    source: 'Jobicy',
    sourceHome: 'https://jobicy.com',
    url: httpsOnly(j.url),
    title: clean(j.jobTitle),
    company: clean(j.companyName),
    logo: httpsOnly(j.companyLogo),
    location: clean(j.jobGeo).replace(/\s*,\s*/g, ', ') || 'Worldwide',
    tags: industries.map((t) => clean(t).toLowerCase()).filter(Boolean),
    type: (Array.isArray(j.jobType) ? j.jobType : [j.jobType]).filter(Boolean).map(clean).join(', '),
    level: j.jobLevel && j.jobLevel !== 'Any' ? clean(j.jobLevel) : '',
    salaryMin: num(j.annualSalaryMin ?? j.salaryMin),
    salaryMax: num(j.annualSalaryMax ?? j.salaryMax),
    currency: clean(j.salaryCurrency) || '',
    postedAt: j.pubDate ? new Date(j.pubDate).toISOString() : null,
    description: htmlToText(j.jobDescription || j.jobExcerpt).slice(0, MAX_DESC)
  };
}

// Same job posted on two boards: keep the first one we saw.
export function dedupe(jobs) {
  const seen = new Set();
  return jobs.filter((j) => {
    if (!j || !j.url || !j.title) return false;
    const key = (j.company + '|' + j.title).toLowerCase().replace(/[^a-z0-9|]/g, '');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
