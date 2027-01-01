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
    company: company || clean(j.company_name),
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
    company: company || clean(item.company && item.company.name),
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

// Pay range stated in the job text ("$120,000 - $150,000", "$95K–$110K", "£50,000 to £60,000").
// Annual ranges only; hourly pay and lone numbers are ignored so we never show a wrong salary.
const CUR = { '$': 'USD', 'US$': 'USD', 'USD': 'USD', 'CA$': 'CAD', 'C$': 'CAD', 'CAD': 'CAD', '£': 'GBP', 'GBP': 'GBP', '€': 'EUR', 'EUR': 'EUR', 'A$': 'AUD', 'AUD': 'AUD' };
const AMT = String.raw`(\d{1,3}(?:,\d{3})+|\d{2,3}(?:\.\d+)?\s?[kK]|\d{5,6})(?:\.\d{2})?`;
const PAY_RE = new RegExp(String.raw`(US\$|CA\$|C\$|A\$|USD|CAD|GBP|EUR|AUD|[$£€])\s?` + AMT + String.raw`\s*(?:-|–|—|to)\s*(?:US\$|CA\$|C\$|A\$|USD|CAD|GBP|EUR|AUD|[$£€])?\s?` + AMT + String.raw`([^.\n]{0,40})`, 'i');
const toNum = (a) => { const t = String(a).replace(/,/g, '').trim(); return /k$/i.test(t) ? Math.round(parseFloat(t) * 1000) : Math.round(parseFloat(t)); };
export function salaryFromText(text) {
  const m = String(text || '').match(PAY_RE);
  if (!m) return null;
  const min = toNum(m[2]); const max = toNum(m[3]);
  if (/hour|hr\b|\/h\b|per week|weekly|month/i.test(m[4])) return null;
  if (!(min >= 15000 && max >= min && max <= 1000000 && max <= min * 3)) return null;
  return { min, max, currency: CUR[m[1].toUpperCase()] || CUR[m[1]] || 'USD' };
}

// Job type stated in the title or text, when the board doesn't give one.
export function typeFromText(title, text) {
  const t = String(title || ''); const d = String(text || '');
  if (/\bintern(ship)?\b/i.test(t)) return 'Internship';
  if (/\b(contract|contractor|freelance)\b/i.test(t)) return 'Contract';
  if (/\bpart[- ]time\b/i.test(t)) return 'Part-Time';
  if (/\btemporary\b|\btemp\b/i.test(t)) return 'Temporary';
  if (/\bfull[- ]time\b/i.test(t + ' ' + d) && !/\bpart[- ]time\b/i.test(d)) return 'Full-Time';
  if (/\bpart[- ]time\b/i.test(d) && !/\bfull[- ]time\b/i.test(d)) return 'Part-Time';
  return '';
}

// Placeholder postings some boards keep up all year. They aren't real openings.
export const PLACEHOLDER = /^\s*(contact us|general application|general interest|talent pool|open application|spontaneous application|initiativbewerbung|expression of interest|evergreen|future openings?|join our talent|don'?t see|nichts passendes)/i;

const decodeXml = (s) => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&');
const xmlTag = (x, t) => { const m = String(x).match(new RegExp(`<${t}(?:\\s[^>]*)?>([\\s\\S]*?)</${t}>`, 'i')); return m ? decodeXml(m[1]).trim() : ''; };
const xmlAll = (x, t) => [...String(x).matchAll(new RegExp(`<${t}(?:\\s[^>]*)?>([\\s\\S]*?)</${t}>`, 'gi'))].map((m) => m[1]);

// BambooHR: list gives locationType (0 office, 1 remote, 2 hybrid); details come per job.
export function fromBambooHR(item, detail, board, company) {
  if (!item || !item.id || !item.jobOpeningName) return null;
  const d = detail || {};
  if (String(d.locationType ?? item.locationType) !== '1') return null;
  const loc = d.atsLocation || item.atsLocation || {};
  const place = uniq([loc.city, loc.state || loc.province, loc.country]).join(', ');
  return {
    id: `bhr-${board}-${item.id}`,
    source: 'BambooHR',
    url: httpsOnly(`https://${encodeURIComponent(board)}.bamboohr.com/careers/${encodeURIComponent(item.id)}`),
    title: clean(item.jobOpeningName),
    company,
    logo: '',
    location: asRemote(place),
    tags: uniq([item.departmentLabel || d.departmentLabel]).map((t) => t.toLowerCase()),
    type: clean(item.employmentStatusLabel || d.employmentStatusLabel),
    level: '',
    salaryMin: null,
    salaryMax: null,
    currency: '',
    postedAt: iso(d.datePosted),
    description: htmlToText(d.description).slice(0, MAX_DESC)
  };
}

// Teamtailor: the careers-site RSS feed has everything, including <remoteStatus>.
export function fromTeamtailor(itemXml, board, company) {
  const title = xmlTag(itemXml, 'title');
  const link = xmlTag(itemXml, 'link');
  if (!title || !link) return null;
  if (xmlTag(itemXml, 'remoteStatus').toLowerCase() !== 'fully') return null;
  const places = uniq(xmlAll(itemXml, 'tt:location').map((l) => uniq([xmlTag(l, 'tt:city'), xmlTag(l, 'tt:country')]).join(', ')));
  const guid = xmlTag(itemXml, 'guid') || link;
  return {
    id: `tt-${board}-${(guid.match(/(\d+)(?!.*\d)/) || [guid])[0]}`,
    source: 'Teamtailor',
    url: httpsOnly(link),
    title: clean(title),
    company,
    logo: '',
    location: asRemote(places.join('; ')),
    tags: [],
    type: '',
    level: '',
    salaryMin: null,
    salaryMax: null,
    currency: '',
    postedAt: iso(xmlTag(itemXml, 'pubDate')),
    description: htmlToText(xmlTag(itemXml, 'description')).slice(0, MAX_DESC)
  };
}

// Breezy: the list has no descriptions; the job page carries Google job markup, which we read.
export function fromBreezy(item, ld, board, company) {
  if (!item || !item.id || !item.name) return null;
  const locs = [item.location, ...(item.locations || [])].filter(Boolean);
  if (!locs.some((l) => l.is_remote)) return null;
  const places = uniq(locs.map((l) => l.name || (l.country && l.country.name)));
  const pay = String(item.salary || '').match(/([$€£])\s?([\d,]+)\s*[–-]\s*[$€£]?\s?([\d,]+)\s*\/\s*year/i);
  const cur = pay ? { '$': 'USD', '€': 'EUR', '£': 'GBP' }[pay[1]] : '';
  return {
    id: `bz-${board}-${item.id}`,
    source: 'Breezy',
    url: httpsOnly(item.url),
    title: clean(item.name),
    company,
    logo: '',
    location: asRemote(places.join('; ')),
    tags: uniq([typeof item.department === 'string' ? item.department : item.department && item.department.name]).map((t) => t.toLowerCase()),
    type: clean(item.type && item.type.name),
    level: '',
    salaryMin: pay ? num(pay[2].replace(/,/g, '')) : null,
    salaryMax: pay ? num(pay[3].replace(/,/g, '')) : null,
    currency: cur || '',
    postedAt: iso(item.published_date || (ld && ld.datePosted)),
    description: htmlToText(ld && ld.description).slice(0, MAX_DESC)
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
