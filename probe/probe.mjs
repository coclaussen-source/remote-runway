// One-off check: which company names have a live public job feed on each hiring system,
// and how many of their jobs look remote. Prints a JSON report. Not part of the site.
import { readFile } from 'node:fs/promises';
const slugs = [...new Set((await readFile(new URL('./slugs.txt', import.meta.url), 'utf8')).split(/\s+/).filter(Boolean).map((s) => s.toLowerCase()))];
const extra = { recruitee: ['astronomer', 'qatium'], teamtailor: ['bunnynet'], personio: ['capmo'], bamboohr: ['glitch', 'guidesmiths', 'palantir'], breezy: ['connexa', 'shiphero', 'skillcrush'] };
const UA = { 'user-agent': 'RemoteFreeway/1.0 (+https://remotefreeway.com)', accept: 'application/json, application/xml, text/xml, */*' };
const P = {
  recruitee: { url: (s) => `https://${s}.recruitee.com/api/offers/`, items: (t) => JSON.parse(t).offers },
  bamboohr: { url: (s) => `https://${s}.bamboohr.com/careers/list`, items: (t) => JSON.parse(t).result },
  breezy: { url: (s) => `https://${s}.breezy.hr/json`, items: (t) => JSON.parse(t) },
  pinpoint: { url: (s) => `https://${s}.pinpointhq.com/postings.json`, items: (t) => { const d = JSON.parse(t); return Array.isArray(d) ? d : d.data; } },
  personio: { url: (s) => `https://${s}.jobs.personio.de/xml`, items: (t) => (t.includes('<workzag-jobs') || t.includes('<position') ? t.split('<position>').slice(1) : null) },
  teamtailor: { url: (s) => `https://${s}.teamtailor.com/jobs.rss`, items: (t) => (t.includes('<rss') ? t.split('<item>').slice(1) : null) }
};
const strictRemote = /"(remote|is_remote|isRemote)"\s*:\s*true|"(workplace_type|workplaceType|location_type|locationType)"\s*:\s*"?(remote|fully_remote)|<(remote|workplace)>\s*(true|remote)/i;
async function probe(platform, s) {
  try {
    const r = await fetch(P[platform].url(s), { headers: UA, redirect: 'follow', signal: AbortSignal.timeout(10000) });
    if (!r.ok) return null;
    const t = await r.text();
    let items;
    try { items = P[platform].items(t); } catch { return null; }
    if (!Array.isArray(items) || !items.length) return null;
    const strs = items.map((i) => (typeof i === 'string' ? i : JSON.stringify(i)));
    return { s, total: items.length, remoteFlag: strs.filter((x) => strictRemote.test(x)).length, mentionsRemote: strs.filter((x) => /remote/i.test(x)).length, sample: strs[0].slice(0, 1800), finalUrl: r.url };
  } catch { return null; }
}
async function pool(list, n, fn) { const out = []; let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < list.length) { const it = list[i++]; const v = await fn(it); if (v) out.push(v); } })); return out; }
const report = {};
for (const platform of Object.keys(P)) {
  const list = [...new Set(slugs.concat(extra[platform] || []))];
  const t0 = Date.now();
  const hits = await pool(list, 40, (s) => probe(platform, s));
  report[platform] = { checked: list.length, seconds: Math.round((Date.now() - t0) / 1000), hits: hits.map(({ sample, ...h }) => h), samples: hits.slice(0, 2).map((h) => ({ s: h.s, sample: h.sample })) };
  console.log(`== ${platform}: ${hits.length} live boards in ${report[platform].seconds}s`);
}
console.log('REPORT_START');
console.log(JSON.stringify(report));
console.log('REPORT_END');
