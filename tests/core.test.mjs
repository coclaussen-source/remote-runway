// Run with: node --test
import test from 'node:test';
import assert from 'node:assert';
import { htmlToText, fromGreenhouse, fromLever, fromAshby, fromSmartRecruiters, fromWorkable, fromBambooHR, fromTeamtailor, fromBreezy, PLACEHOLDER, salaryFromText, typeFromText, dedupe } from '../lib/normalize.mjs';
import { newestPerCompany } from '../scripts/fetch-jobs.mjs';
import { findSkills, scoreJob, eligibility, profileSkills } from '../lib/match.js';

test('htmlToText strips tags, scripts and decodes entities', () => {
  const t = htmlToText('<h3>About</h3><p>We&rsquo;re hiring &amp; growing</p><ul><li>SQL</li><li>Zendesk</li></ul><script>alert(1)</script>');
  assert.match(t, /About\nWe’re hiring & growing/);
  assert.match(t, /• SQL/);
  assert.ok(!t.includes('alert'));
});

test('Greenhouse, Lever and Ashby jobs link straight to the company and share one shape', () => {
  const gh = fromGreenhouse({ id: 11, title: 'Support Engineer', company_name: 'Acme', absolute_url: 'https://job-boards.greenhouse.io/acme/jobs/11', location: { name: 'Remote - United States' }, first_published: '2026-11-30T00:00:00Z', departments: [{ name: 'Support' }], content: '&lt;p&gt;Fix &amp;amp; help&lt;/p&gt;' }, 'acme', 'Acme Inc');
  const lv = fromLever({ id: 'ab-1', text: 'Analyst', hostedUrl: 'https://jobs.lever.co/beta/ab-1', applyUrl: 'https://jobs.lever.co/beta/ab-1/apply', workplaceType: 'remote', country: 'CA', createdAt: 1764460800000, categories: { location: 'Toronto', commitment: 'Full-time', team: 'Data' }, descriptionPlain: 'Hello', lists: [{ text: 'You have', content: '<li>SQL</li>' }], salaryRange: { min: 80000, max: 100000, currency: 'CAD', interval: 'per-year-salary' } }, 'beta', 'Beta');
  const ab = fromAshby({ id: 'u-1', title: 'CS Manager', isListed: true, isRemote: true, location: 'United States', employmentType: 'FullTime', jobUrl: 'https://jobs.ashbyhq.com/gamma/u-1', publishedAt: '2026-11-28T00:00:00Z', descriptionPlain: 'Hi', department: 'Customer Success', compensation: { summaryComponents: [{ compensationType: 'Salary', interval: '1 YEAR', currencyCode: 'USD', minValue: 90000, maxValue: 120000 }] } }, 'gamma', 'Gamma');
  for (const j of [gh, lv, ab]) {
    for (const k of ['id', 'source', 'url', 'title', 'company', 'location', 'tags', 'postedAt', 'description']) assert.ok(k in j, k);
    assert.match(j.url, /^https:\/\/(job-boards\.greenhouse\.io|jobs\.lever\.co|jobs\.ashbyhq\.com)\//);
    assert.match(j.location, /remote/i);
  }
  assert.strictEqual(gh.company, 'Acme Inc', 'our chosen name wins over the board title');
  assert.strictEqual(gh.description, 'Fix & help', 'escaped Greenhouse HTML is decoded');
  assert.strictEqual(lv.url, 'https://jobs.lever.co/beta/ab-1', 'Lever links to the job page, not a bare form');
  assert.strictEqual(lv.location, 'Remote - Toronto (Canada)');
  assert.deepStrictEqual([lv.salaryMin, lv.currency], [80000, 'CAD']);
  assert.match(lv.description, /• SQL/);
  assert.deepStrictEqual([ab.salaryMin, ab.salaryMax, ab.type], [90000, 120000, 'Full-Time']);
});

test('SmartRecruiters and Workable jobs link to the company page and keep the posting date', () => {
  const sr = fromSmartRecruiters(
    { id: '744000167947439', name: 'Support Analyst', company: { name: 'Freshworks' }, releasedDate: '2026-12-18T18:27:46.212Z', location: { city: 'Chicago', region: 'Illinois', country: 'us', remote: true, hybrid: false, fullLocation: 'Chicago, Illinois, United States' }, typeOfEmployment: { label: 'Full-time' }, function: { label: 'Other' }, department: { label: 'Support' } },
    { postingUrl: 'https://jobs.smartrecruiters.com/Freshworks/744000167947439-support-analyst', jobAd: { sections: { companyDescription: { title: 'Company', text: '<p>About us</p>' }, jobDescription: { title: 'Job Description', text: '<p>Help customers</p>' }, qualifications: { title: 'Qualifications', text: '<ul><li>SQL</li></ul>' } } } },
    'Freshworks', 'Freshworks');
  assert.strictEqual(sr.url, 'https://jobs.smartrecruiters.com/Freshworks/744000167947439-support-analyst');
  assert.strictEqual(sr.postedAt, '2026-12-18T18:27:46.212Z');
  assert.strictEqual(sr.location, 'Remote - Chicago, Illinois, United States');
  assert.match(sr.description, /Help customers/);
  assert.match(sr.description, /• SQL/);
  assert.doesNotMatch(sr.description, /About us/, 'company boilerplate is skipped');
  assert.deepStrictEqual(sr.tags, ['support'], '"Other" is not a useful tag');
  assert.strictEqual(fromSmartRecruiters({ id: '1', name: 'X', location: { remote: false } }, null, 'a', 'A'), null, 'office job left out');
  assert.strictEqual(fromSmartRecruiters({ id: '1', name: 'X', location: { remote: true, hybrid: true } }, null, 'a', 'A'), null, 'hybrid job left out');

  const wk = fromWorkable(
    { shortcode: 'EAE33061D1', title: 'AI Engineer', remote: true, workplace: 'remote', published: '2026-11-09T00:00:00.000Z', type: 'full', department: ['Product'], locations: [{ city: 'Miami Beach', region: 'Florida', country: 'United States', hidden: false }, { country: 'India', hidden: false }] },
    { description: '<p>Build things</p>', requirements: '<ul><li>Python</li></ul>' },
    'awesomemotive', 'Awesome Motive');
  assert.strictEqual(wk.url, 'https://apply.workable.com/awesomemotive/j/EAE33061D1/');
  assert.strictEqual(wk.company, 'Awesome Motive');
  assert.strictEqual(wk.postedAt, '2026-11-09T00:00:00.000Z');
  assert.strictEqual(wk.type, 'Full-Time');
  assert.strictEqual(wk.location, 'Remote - Miami Beach, Florida, United States; India');
  assert.match(wk.description, /Build things[\s\S]*• Python/);
  assert.strictEqual(fromWorkable({ shortcode: 'A', title: 'X', remote: false, workplace: 'on_site' }, null, 'a', 'A'), null);
  // A job without details still shows up, just without a description
  assert.strictEqual(fromWorkable({ shortcode: 'B', title: 'Y', remote: true }, null, 'a', 'A').description, '');
});

test('BambooHR, Teamtailor and Breezy jobs link to the company page, remote only', () => {
  const bh = fromBambooHR(
    { id: '35', jobOpeningName: 'Infrastructure Ops Engineer', locationType: '1', employmentStatusLabel: 'Full-Time', atsLocation: { country: 'United States' } },
    { description: '<p>Run the fleet</p>', datePosted: '2026-12-01', locationType: '1' }, 'flyio', 'Fly.io');
  assert.strictEqual(bh.url, 'https://flyio.bamboohr.com/careers/35');
  assert.strictEqual(bh.location, 'Remote - United States');
  assert.strictEqual(bh.postedAt, '2026-12-01T00:00:00.000Z');
  assert.match(bh.description, /Run the fleet/);
  assert.strictEqual(fromBambooHR({ id: '1', jobOpeningName: 'X', locationType: '0' }, null, 'a', 'A'), null, 'office job left out');
  assert.strictEqual(fromBambooHR({ id: '1', jobOpeningName: 'X', locationType: '2' }, null, 'a', 'A'), null, 'hybrid job left out');

  const item = `<title>Staff Software Engineer (Storage)</title><description>&lt;p&gt;Build &amp;amp; ship&lt;/p&gt;</description><pubDate>Mon, 07 Dec 2026 14:49:03 +0100</pubDate><link>https://bunnynet.teamtailor.com/jobs/6912345-staff-software-engineer</link><remoteStatus>fully</remoteStatus><guid>https://bunnynet.teamtailor.com/jobs/6912345</guid><tt:locations><tt:location><tt:city>Ljubljana</tt:city><tt:country>Slovenia</tt:country></tt:location></tt:locations>`;
  const tt = fromTeamtailor(item, 'bunnynet', 'bunny.net');
  assert.strictEqual(tt.url, 'https://bunnynet.teamtailor.com/jobs/6912345-staff-software-engineer');
  assert.strictEqual(tt.id, 'tt-bunnynet-6912345');
  assert.strictEqual(tt.location, 'Remote - Ljubljana, Slovenia');
  assert.strictEqual(tt.postedAt, '2026-12-07T13:49:03.000Z');
  assert.strictEqual(tt.description, 'Build & ship');
  assert.strictEqual(fromTeamtailor(item.replace('fully', 'hybrid'), 'bunnynet', 'bunny.net'), null, 'hybrid job left out');

  const bz = fromBreezy(
    { id: '3e6a', name: 'Remote Mental Health Therapist - Florida', url: 'https://gaggle.breezy.hr/p/3e6a-remote-therapist', published_date: '2026-12-10T15:15:56.018Z', type: { name: 'Full-Time' }, location: { name: 'Jacksonville, FL', is_remote: true }, department: 'Clinical', salary: '$60,000 – $75,000 / year' },
    { description: '<p>Support students</p>', datePosted: '2026-12-10' }, 'gaggle', 'Gaggle');
  assert.strictEqual(bz.url, 'https://gaggle.breezy.hr/p/3e6a-remote-therapist');
  assert.strictEqual(bz.location, 'Remote - Jacksonville, FL');
  assert.deepStrictEqual([bz.salaryMin, bz.salaryMax, bz.currency], [60000, 75000, 'USD']);
  assert.match(bz.description, /Support students/);
  assert.strictEqual(fromBreezy({ id: '1', name: 'X', location: { is_remote: false } }, null, 'a', 'A'), null, 'office job left out');
});

test('pay range and job type are read from the job text', () => {
  assert.deepStrictEqual(salaryFromText('The base salary range is $120,000 - $150,000 per year.'), { min: 120000, max: 150000, currency: 'USD' });
  assert.deepStrictEqual(salaryFromText('Pay: $95K–$110K plus equity'), { min: 95000, max: 110000, currency: 'USD' });
  assert.deepStrictEqual(salaryFromText('£50,000 to £60,000'), { min: 50000, max: 60000, currency: 'GBP' });
  assert.deepStrictEqual(salaryFromText('CA$110,000 – CA$130,000'), { min: 110000, max: 130000, currency: 'CAD' });
  assert.strictEqual(salaryFromText('$25 - $30 per hour'), null, 'hourly pay is skipped');
  assert.strictEqual(salaryFromText('We raised $50,000,000 - $80,000,000'), null, 'funding amounts are not salaries');
  assert.strictEqual(salaryFromText('Founded in 2012, 500 people'), null);
  assert.strictEqual(typeFromText('Senior Engineer', 'This is a full-time remote role'), 'Full-Time');
  assert.strictEqual(typeFromText('Marketing Intern', ''), 'Internship');
  assert.strictEqual(typeFromText('Editor (Contract)', ''), 'Contract');
  assert.strictEqual(typeFromText('Engineer', 'Great team'), '', 'no guess when the text does not say');
});

test('placeholder postings are recognized', () => {
  for (const t of ['Contact Us', 'General Application', 'Talent Pool - Product Engineer', 'Expression of Interest - Marketing Team', 'Evergreen Posting: Software Engineer', 'Initiativbewerbung (Festanstellung)']) assert.ok(PLACEHOLDER.test(t), t);
  for (const t of ['Customer Support Specialist', 'General Manager', 'Talent Acquisition Specialist']) assert.ok(!PLACEHOLDER.test(t), t);
});

test('office and hybrid jobs are left out', () => {
  assert.strictEqual(fromGreenhouse({ id: 1, title: 'X', absolute_url: 'https://a', location: { name: 'New York, NY' } }, 'a', 'A'), null);
  assert.strictEqual(fromGreenhouse({ id: 1, title: 'X', absolute_url: 'https://a', location: { name: 'Hybrid - London' } }, 'a', 'A'), null);
  assert.strictEqual(fromLever({ id: 1, text: 'X', hostedUrl: 'https://a', workplaceType: 'hybrid', categories: { location: 'Remote' } }, 'a', 'A'), null);
  assert.strictEqual(fromAshby({ id: 1, title: 'X', jobUrl: 'https://a', isRemote: false, workplaceType: 'OnSite' }, 'a', 'A'), null);
  assert.strictEqual(fromAshby({ id: 1, title: 'X', jobUrl: 'https://a', isRemote: true, isListed: false }, 'a', 'A'), null);
});

test('non-https links are dropped', () => {
  const j = fromAshby({ id: 1, title: 'X', jobUrl: 'javascript:alert(1)', isRemote: true }, 'a', 'A');
  assert.strictEqual(j.url, '');
});

test('one company can not flood the list', () => {
  const many = Array.from({ length: 80 }, (_, i) => ({ postedAt: `2026-11-${String((i % 28) + 1).padStart(2, '0')}T00:00:00Z` }));
  const kept = newestPerCompany(many);
  assert.strictEqual(kept.length, 30);
  assert.strictEqual(kept[0].postedAt, '2026-11-28T00:00:00Z');
});

test('dedupe drops the same job listed twice', () => {
  const j = { title: 'Support Engineer', company: 'Acme', url: 'https://x' };
  assert.strictEqual(dedupe([j, { ...j, url: 'https://y' }]).length, 1);
});

test('skill finder handles aliases and punctuation', () => {
  const s = findSkills('Experience with Office 365, REST APIs, Node.js and C++; Azure AD a plus');
  for (const k of ['microsoft 365', 'rest api', 'api', 'node.js', 'c++', 'entra id']) assert.ok(s.has(k), k);
  assert.ok(!findSkills('Javascript').has('java'), 'java must not match javascript');
});

test('location eligibility', () => {
  assert.strictEqual(eligibility('US Only', 'us'), 'yes');
  assert.strictEqual(eligibility('UK Only', 'us'), 'no');
  assert.strictEqual(eligibility('Worldwide', 'europe'), 'yes');
  assert.strictEqual(eligibility('LATAM, Canada, USA', 'canada'), 'yes');
  assert.strictEqual(eligibility('Toronto', 'us'), 'no');
  assert.strictEqual(eligibility('Springfield', 'us'), 'unknown');
  assert.strictEqual(eligibility('South Korea', 'us'), 'no');
  assert.strictEqual(eligibility('Israel, Poland, UK', 'europe'), 'yes');
  assert.strictEqual(eligibility('UAE', 'us'), 'no');
  assert.strictEqual(eligibility('Remote - United States', 'europe'), 'no', 'a US-only remote job is not open to Europe');
  assert.strictEqual(eligibility('Remote - United States', 'us'), 'yes');
  assert.strictEqual(eligibility('Remote', 'asia'), 'yes');
  assert.strictEqual(eligibility('Remote, EMEA', 'us'), 'no');
});

test('a matching support job outscores an unrelated one', () => {
  const profile = { target_roles: 'technical support engineer, customer success', skills: 'SQL, Zendesk, Postman', resume_text: 'Tier 3 support: REST API troubleshooting, OAuth/SSO, AWS CloudWatch, Jira, Confluence knowledge base.' };
  const now = Date.parse('2026-12-01T00:00:00Z');
  const good = scoreJob({ title: 'Technical Support Engineer', tags: ['support'], description: 'Troubleshoot REST API and SSO issues, write SQL, use Zendesk and Jira.', postedAt: '2026-11-30T00:00:00Z' }, profile, undefined, now);
  const bad = scoreJob({ title: 'Senior iOS Developer', tags: ['swift'], description: 'Swift, Kotlin, Flutter.', postedAt: '2026-11-30T00:00:00Z' }, profile, undefined, now);
  assert.ok(good.score >= 70, 'good=' + good.score);
  assert.ok(bad.score <= 20, 'bad=' + bad.score);
  assert.ok(good.matched.includes('sql') && good.matched.includes('zendesk'));
  assert.ok(bad.missing.includes('swift'));
  assert.ok(bad.seniorityGap);
});

test('empty profile gives no score instead of a misleading one', () => {
  assert.strictEqual(scoreJob({ title: 'x', description: '' }, { target_roles: '', skills: '', resume_text: '' }), null);
  assert.strictEqual(profileSkills({}).size, 0);
});
