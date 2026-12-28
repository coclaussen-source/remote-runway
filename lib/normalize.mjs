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
const MAX_DESC = 15000; // job pages show the full text; data/jobs.json keeps a shorter copy (see fetch-jobs.mjs)

// ---------- company hiring systems (every link is the company's own job page) ----------
// Greenhouse, Lever and Ashby host the real application form for each company,
// so "Apply" always lands where the company wants you to apply.

const REMOTE = /\b(remote|anywhere|worldwide|distributed|work from home|wfh)\b/i;
const regionName = (() => {
  try { const dn = new Intl.DisplayNames(['en'], { type: 'region' }); return (c) => { try { return c ? dn.of(String(c).toUpperCase()) : ''; } catch (_) { return ''; } }; }
  catch (_) { return () => ''; }
})();
const uniq = (arr) => [...new Set(arr.map((s) => clean(s)).filter(Boolean))];
const unescapeHtml = (s) => String(s || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const asRemote = (loc) => (REMOTE.test(loc) ? loc : loc ? 'Remote - ' + loc : 'Remote');
const iso = (v) => { const d = new Date(v); return Number.isNaN(d.getTime()) ? null : d.toISOString(); };

export function fromGreenhouse(j, board, company) {
  if (!j || !j.id || !j.title) return null;
  const loc = clean(j.location && j.location.name);
  const offices = (j.offices || []).map((o) => o.name || '').join(' ');
  if (!REMOTE.test(loc) && !REMOTE.test(offices)) return null;
  if (/\bhybrid\b/i.test(loc) && !/\bremote\b/i.test(loc)) return null;
  return {
    id: `gh-${board}-${j.id}`,
    source: 'Greenhouse',
    url: httpsOnly(j.absolute_url),
    title: clean(j.title),
    company: clean(j.company_name) || company,
    logo: '',
    location: asRemote(loc),
    tags: uniq((j.departments || []).map((d) => d.name)).map((t) => t.toLowerCase()).slice(0, 6),
    type: '',
    level: '',
    salaryMin: null,
    salaryMax: null,
    currency: '',
    postedAt: iso(j.first_published || j.updated_at),
    description: htmlToText(unescapeHtml(j.content)).slice(0, MAX_DESC)
  };
}

export function fromLever(j, board, company) {
  if (!j || !j.id || !j.text) return null;
  const c = j.categories || {};
  const places = uniq(c.allLocations && c.allLocations.length ? c.allLocations : [c.location]);
  const wt = String(j.workplaceType || '').toLowerCase();
  if (wt === 'onsite' || wt === 'hybrid') return null;
  if (wt !== 'remote' && !places.some((p) => REMOTE.test(p))) return null;
  const country = regionName(j.country);
  let loc = places.join(', ');
  if (country && !loc.toLowerCase().includes(country.toLowerCase())) loc = loc ? `${loc} (${country})` : country;
  const pay = j.salaryRange && j.salaryRange.interval === 'per-year-salary' ? j.salaryRange : null;
  const lists = (j.lists || []).map((l) => `${clean(l.text)}\n${htmlToText(l.content)}`).join('\n\n');
  return {
    id: `lever-${board}-${j.id}`,
    source: 'Lever',
    url: httpsOnly(j.hostedUrl) || httpsOnly(j.applyUrl),
    title: clean(j.text),
    company,
    logo: '',
    location: asRemote(loc),
    tags: uniq([c.team, c.department]).map((t) => t.toLowerCase()),
    type: clean(c.commitment),
    level: '',
    salaryMin: pay ? num(pay.min) : null,
    salaryMax: pay ? num(pay.max) : null,
    currency: pay && num(pay.min) ? clean(pay.currency) : '',
    postedAt: j.createdAt ? iso(j.createdAt) : null,
    description: [String(j.descriptionPlain || '').trim(), lists, String(j.additionalPlain || '').trim()].filter(Boolean).join('\n\n').slice(0, MAX_DESC)
  };
}

export function fromAshby(j, board, company) {
  if (!j || !j.id || !j.title || j.isListed === false) return null;
  if (!(j.isRemote || String(j.workplaceType || '').toLowerCase() === 'remote')) return null;
  const places = uniq([j.location, ...(j.secondaryLocations || []).map((s) => s && s.location)]);
  const addr = j.address && j.address.postalAddress;
  const country = clean(addr && addr.addressCountry);
  let loc = places.join(', ');
  if (country && !loc.toLowerCase().includes(country.toLowerCase())) loc = loc ? `${loc} (${country})` : country;
  const comp = ((j.compensation && j.compensation.summaryComponents) || []).find((x) => x.compensationType === 'Salary' && /year/i.test(x.interval || ''));
  const type = { FullTime: 'Full-Time', PartTime: 'Part-Time', Contract: 'Contract', Intern: 'Internship', Temporary: 'Temporary' }[j.employmentType] || clean(j.employmentType);
  return {
    id: `ashby-${board}-${j.id}`,
    source: 'Ashby',
    url: httpsOnly(j.jobUrl) || httpsOnly(j.applyUrl),
    title: clean(j.title),
    company,
    logo: '',
    location: asRemote(loc),
    tags: uniq([j.department, j.team]).map((t) => t.toLowerCase()),
    type,
    level: '',
    salaryMin: comp ? num(comp.minValue) : null,
    salaryMax: comp ? num(comp.maxValue) : null,
    currency: comp && num(comp.minValue) ? clean(comp.currencyCode) : '',
    postedAt: iso(j.publishedAt),
    description: (String(j.descriptionPlain || '').trim() || htmlToText(j.descriptionHtml)).slice(0, MAX_DESC)
  };
}

export function fromSmartRecruiters(item, detail, board, company) {
  if (!item || !item.id || !item.name) return null;
  const loc = item.location || {};
  if (loc.remote !== true || loc.hybrid === true) return null;
  const country = regionName(loc.country);
  let place = clean(loc.fullLocation) || uniq([loc.city, loc.region]).join(', ');
  if (country && !place.toLowerCase().includes(country.toLowerCase())) place = place ? `${place} (${country})` : country;
  const sec = (detail && detail.jobAd && detail.jobAd.sections) || {};
  const text = ['jobDescription', 'qualifications', 'additionalInformation']
    .map((k) => sec[k] && sec[k].text ? `${clean(sec[k].title)}\n${htmlToText(sec[k].text)}` : '')
    .filter(Boolean).join('\n\n');
  const label = (x) => (x && x.label && !/^other$/i.test(x.label) ? x.label : '');
  return {
    id: `sr-${board}-${item.id}`,
    source: 'SmartRecruiters',
    url: httpsOnly(detail && detail.postingUrl) || httpsOnly(`https://jobs.smartrecruiters.com/${encodeURIComponent(board)}/${encodeURIComponent(item.id)}`),
    title: clean(item.name),
    company: clean(item.company && item.company.name) || company,
    logo: '',
    location: asRemote(place),
    tags: uniq([label(item.department), label(item.function)]).map((t) => t.toLowerCase()),
    type: label(item.typeOfEmployment),
    level: label(item.experienceLevel),
    salaryMin: null,
    salaryMax: null,
    currency: '',
    postedAt: iso(item.releasedDate),
    description: text.slice(0, MAX_DESC)
  };
}

export function fromWorkable(item, detail, board, company) {
  if (!item || !item.shortcode || !item.title) return null;
  if (!(item.remote === true || String(item.workplace || '').toLowerCase() === 'remote')) return null;
  const places = uniq((item.locations && item.locations.length ? item.locations : [item.location])
    .filter((l) => l && !l.hidden)
    .map((l) => uniq([l.city, l.region, l.country]).join(', ')));
  const type = { full: 'Full-Time', part: 'Part-Time', contract: 'Contract', temporary: 'Temporary', internship: 'Internship' }[item.type] || clean(item.type);
  const d = detail || {};
  const text = [d.description, d.requirements && `Requirements\n${htmlToText(d.requirements)}`, d.benefits && `Benefits\n${htmlToText(d.benefits)}`]
    .map((x, i) => (i === 0 ? htmlToText(x) : x || '')).filter(Boolean).join('\n\n');
  return {
    id: `wk-${board}-${item.shortcode}`,
    source: 'Workable',
    url: httpsOnly(`https://apply.workable.com/${encodeURIComponent(board)}/j/${encodeURIComponent(item.shortcode)}/`),
    title: clean(item.title),
    company,
    logo: '',
    location: asRemote(places.join('; ')),
    tags: uniq([].concat(item.department || [])).map((t) => t.toLowerCase()),
    type,
    level: '',
    salaryMin: null,
    salaryMax: null,
    currency: '',
    postedAt: iso(item.published),
    description: text.slice(0, MAX_DESC)
  };
}

// Same job listed twice (for example under two locations): keep the first one we saw.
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
