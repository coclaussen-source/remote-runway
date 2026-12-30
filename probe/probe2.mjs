// One-off: detailed look at candidate boards (company name, how remote is flagged, sample job,
// whether a detail endpoint exists). Prints a JSON report. Not part of the site.
const C = {
  breezy: ['surge', 'embraer', 'gaggle', 'boldare', 'jibble-group'],
  pinpoint: ['indrive', 'coforma', 'akka', 'shopify', 'codility', 'quora'],
  recruitee: ['aerolab'],
  personio: ['appliedai', 'capmo', 'uhuru', 'mindful', 'amazon'],
  bamboohr: ['npm', 'connexa', 'raft', 'testgrid', 'bloc', 'calibre', 'flyio', 'ipsgroupinc', 'vivo', 'headspin', 'faithlife', 'kuali', 'prezi', 'animalz'],
  teamtailor: ['next', 'yonder', 'bunnynet', 'reducer', 'two', 'akka']
};
const H = { 'user-agent': 'RemoteFreeway/1.0 (+https://remotefreeway.com)' };
const get = async (u) => { const r = await fetch(u, { headers: H, signal: AbortSignal.timeout(15000) }); return { status: r.status, text: await r.text(), url: r.url }; };
const tag = (x, t) => (x.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)) || [])[1]?.replace(/<!\[CDATA\[|\]\]>/g, '').trim();
const title = (html) => (html.match(/<title[^>]*>([^<]*)</i) || [])[1]?.trim();
const out = {};
for (const [p, list] of Object.entries(C)) {
  out[p] = [];
  for (const s of list) {
    const o = { s };
    try {
      if (p === 'breezy') {
        const d = JSON.parse((await get(`https://${s}.breezy.hr/json`)).text);
        o.company = d[0]?.company?.name; o.total = d.length;
        o.remote = d.filter((j) => j.location?.is_remote || (j.locations || []).some((l) => l.is_remote)).length;
        o.titles = d.slice(0, 4).map((j) => `${j.name} [${j.location?.name}${j.location?.is_remote ? ', remote' : ''}]`);
        const det = await get(`https://${s}.breezy.hr/p/${d[0].friendly_id}.json`).catch((e) => ({ status: 'ERR' }));
        o.detail = det.status + ' ' + (det.text || '').slice(0, 300);
      } else if (p === 'pinpoint') {
        const d = JSON.parse((await get(`https://${s}.pinpointhq.com/postings.json`)).text).data;
        o.total = d.length; o.workplace = [...new Set(d.map((j) => j.workplace_type))];
        o.remote = d.filter((j) => /remote/i.test(j.workplace_type || '')).length;
        o.keys = Object.keys(d[0]); o.titles = d.slice(0, 4).map((j) => `${j.title} [${j.location?.name || ''} ${j.workplace_type || ''}]`);
        o.url0 = d[0].url; o.company = title((await get(`https://${s}.pinpointhq.com/`)).text);
      } else if (p === 'recruitee') {
        const d = JSON.parse((await get(`https://${s}.recruitee.com/api/offers/`)).text).offers;
        o.total = d.length; o.remote = d.filter((j) => j.remote).length; o.keys = Object.keys(d[0]).slice(0, 60);
        o.titles = d.map((j) => `${j.title} [${j.location}, remote=${j.remote}]`); o.company = d[0]?.company_name;
      } else if (p === 'personio') {
        const x = (await get(`https://${s}.jobs.personio.de/xml`)).text;
        const pos = x.split('<position>').slice(1);
        o.total = pos.length; o.offices = [...new Set(pos.map((q) => tag(q, 'office')))];
        o.titles = pos.slice(0, 4).map((q) => `${tag(q, 'name')} [${tag(q, 'office')}] ${tag(q, 'createdAt')}`);
        o.lorem = /lorem ipsum/i.test(x); o.company = title((await get(`https://${s}.jobs.personio.de/`)).text);
        o.subcompany = tag(pos[0] || '', 'subcompany');
      } else if (p === 'bamboohr') {
        const d = JSON.parse((await get(`https://${s}.bamboohr.com/careers/list`)).text).result;
        o.total = d.length; o.locTypes = d.reduce((a, j) => ((a[j.locationType] = (a[j.locationType] || 0) + 1), a), {});
        o.isRemote = [...new Set(d.map((j) => j.isRemote))];
        o.titles = d.slice(0, 4).map((j) => `${j.jobOpeningName} [type ${j.locationType}; ${j.atsLocation?.city || ''} ${j.atsLocation?.state || ''} ${j.atsLocation?.country || ''}]`);
        const det = await get(`https://${s}.bamboohr.com/careers/${d[0].id}/detail`);
        let dj = {}; try { dj = JSON.parse(det.text).result?.jobOpening || {}; } catch {}
        o.detail = det.status + ' keys: ' + Object.keys(dj).join(',').slice(0, 400) + ' | descLen ' + String(dj.description || '').length + ' | posted ' + dj.datePosted + ' | locType ' + dj.locationType + ' | url ' + dj.jobOpeningShareUrl;
        o.company = title((await get(`https://${s}.bamboohr.com/careers`)).text);
      } else if (p === 'teamtailor') {
        const x = (await get(`https://${s}.teamtailor.com/jobs.rss`)).text;
        const items = x.split('<item>').slice(1);
        o.total = items.length; o.channel = tag(x, 'title');
        o.itemTags = [...new Set((items[0] || '').match(/<([a-z:]+)[\s>]/gi) || [])].join(' ');
        o.remoteTags = [...new Set(items.map((i) => tag(i, 'tt:remoteStatus') || tag(i, 'remoteStatus') || ''))];
        o.titles = items.slice(0, 4).map((i) => `${tag(i, 'title')} [${tag(i, 'tt:remoteStatus') || ''}] ${tag(i, 'pubDate') || ''}`);
        o.sampleItem = (items[0] || '').replace(/&lt;[\s\S]*?&gt;/g, ' ').slice(0, 900);
      }
    } catch (e) { o.error = String(e.message).slice(0, 120); }
    out[p].push(o);
  }
}
console.log('REPORT_START'); console.log(JSON.stringify(out)); console.log('REPORT_END');
