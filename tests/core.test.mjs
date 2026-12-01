// Run with: node --test
import test from 'node:test';
import assert from 'node:assert';
import { htmlToText, fromRemoteOK, fromJobicy, dedupe } from '../lib/normalize.mjs';
import { findSkills, scoreJob, eligibility, profileSkills } from '../lib/match.js';

test('htmlToText strips tags, scripts and decodes entities', () => {
  const t = htmlToText('<h3>About</h3><p>We&rsquo;re hiring &amp; growing</p><ul><li>SQL</li><li>Zendesk</li></ul><script>alert(1)</script>');
  assert.match(t, /About\nWe’re hiring & growing/);
  assert.match(t, /• SQL/);
  assert.ok(!t.includes('alert'));
});

test('Remote OK and Jobicy normalize to the same shape, https links only', () => {
  const a = fromRemoteOK({ id: '1', position: 'Support Engineer', company: 'Acme', url: 'https://remoteok.com/x', location: 'US Only', tags: ['support'], date: '2026-11-30T00:00:00Z', description: '<p>Hi</p>', company_logo: 'javascript:alert(1)' });
  const b = fromJobicy({ id: 2, jobTitle: 'Analyst', companyName: 'Beta', url: 'https://jobicy.com/jobs/2', jobGeo: 'USA,  Canada', jobIndustry: ['Data'], jobType: ['Full-Time'], pubDate: '2026-11-29T00:00:00Z', jobDescription: '<p>Hello</p>' });
  for (const j of [a, b]) {
    for (const k of ['id', 'source', 'url', 'title', 'company', 'location', 'tags', 'postedAt', 'description']) assert.ok(k in j, k);
    assert.match(j.url, /^https:\/\//);
  }
  assert.strictEqual(a.logo, '', 'non-https logo must be dropped');
  assert.strictEqual(b.location, 'USA, Canada');
});

test('dedupe drops the same job posted on two boards', () => {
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
