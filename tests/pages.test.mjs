import { test } from 'node:test';
import assert from 'node:assert';
import { mkdtemp, readFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildPages, jobPostingLd, countriesIn, textToHtml, esc } from '../scripts/build-pages.mjs';
import { jobPath, companyPath, jobSlug } from '../lib/slug.js';

const job = (o = {}) => ({
  id: 'gh-acme-1', source: 'Greenhouse', url: 'https://job-boards.greenhouse.io/acme/jobs/1', title: 'Customer Support Specialist',
  company: 'Acme', location: 'Remote - United States', tags: [], type: 'Full-time', salaryMin: 50000, salaryMax: 60000, currency: 'USD',
  postedAt: '2026-12-20T00:00:00.000Z', description: 'Help customers.\n\nYou have\n• Patience\n• <b>Zendesk</b>', ...o
});

test('page addresses are stable and readable', () => {
  const j = job();
  assert.strictEqual(jobPath(j), jobPath({ ...j }), 'same job, same address');
  assert.match(jobSlug(j), /^customer-support-specialist-at-acme-[a-z0-9]{6}$/);
  assert.notStrictEqual(jobPath(j), jobPath(job({ id: 'gh-acme-2' })), 'two jobs with the same title get different addresses');
  assert.strictEqual(companyPath('Fin & Co.'), '/companies/fin-and-co/');
});

test('job text becomes safe HTML', () => {
  const html = textToHtml(job().description);
  assert.match(html, /<p>Help customers\.<\/p>/);
  assert.match(html, /<ul><li>Patience<\/li><li>&lt;b&gt;Zendesk&lt;\/b&gt;<\/li><\/ul>/, 'bullets become a list and HTML in the text is escaped');
  assert.strictEqual(esc('"<x>"'), '&quot;&lt;x&gt;&quot;');
});

test('who can apply is read from the location', () => {
  assert.deepStrictEqual(countriesIn('Remote - United States'), ['USA']);
  assert.deepStrictEqual(countriesIn('Remote - San Francisco, CA'), ['USA']);
  assert.deepStrictEqual(countriesIn('Remote - Toronto (Canada)'), ['Canada']);
  assert.deepStrictEqual(countriesIn('Remote - Germany; Spain'), ['Germany', 'Spain']);
  assert.deepStrictEqual(countriesIn('Remote'), []);
});

test('Google job-posting markup has the required fields', () => {
  const ld = jobPostingLd(job());
  for (const k of ['title', 'description', 'datePosted', 'hiringOrganization', 'jobLocationType', 'applicantLocationRequirements']) assert.ok(ld[k], k);
  assert.strictEqual(ld['@type'], 'JobPosting');
  assert.strictEqual(ld.jobLocationType, 'TELECOMMUTE');
  assert.deepStrictEqual(ld.applicantLocationRequirements, [{ '@type': 'Country', name: 'USA' }]);
  assert.strictEqual(ld.employmentType, 'FULL_TIME');
  assert.strictEqual(ld.baseSalary.value.minValue, 50000);
  assert.strictEqual(ld.directApply, false);
  assert.strictEqual(ld.validThrough, '2027-02-18T00:00:00.000Z', 'listing expires 60 days after posting');
  assert.strictEqual(jobPostingLd(job({ location: 'Remote' })), null, 'no markup when we cannot say who may apply');
  assert.strictEqual(jobPostingLd(job({ postedAt: null })), null, 'no markup without a posting date');
});

test('buildPages writes job, category, location and company pages and a sitemap', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'rf-'));
  const jobs = [job(), job({ id: 'gh-acme-2', title: 'Data Analyst' }), job({ id: 'lv-b-1', company: 'Beta', title: 'Support Engineer', location: 'Remote - Germany' })];
  const r = await buildPages(dir, { updatedAt: '2026-12-28T00:00:00.000Z', jobs });
  assert.strictEqual(r.jobs, 3);

  const jp = await readFile(path.join(dir, jobPath(jobs[0]), 'index.html'), 'utf8');
  assert.match(jp, /<h1>Customer Support Specialist<\/h1>/);
  assert.match(jp, /href="https:\/\/job-boards\.greenhouse\.io\/acme\/jobs\/1"/, 'Apply goes to the company');
  const ld = JSON.parse(jp.match(/<script type="application\/ld\+json">(.*?)<\/script>/)[1]);
  assert.strictEqual(ld['@type'], 'JobPosting');
  assert.match(jp, /<link rel="canonical" href="https:\/\/remotefreeway\.com\/jobs\//);

  const support = await readFile(path.join(dir, 'remote-jobs/customer-support/index.html'), 'utf8');
  assert.match(support, /Remote Customer Support Jobs \(2 open\)/);
  assert.doesNotMatch(support, /noindex/);
  const design = await readFile(path.join(dir, 'remote-jobs/design/index.html'), 'utf8');
  assert.match(design, /noindex/, 'empty category is kept out of search');

  assert.ok(existsSync(path.join(dir, 'remote-jobs-in/usa/index.html')));
  assert.ok(existsSync(path.join(dir, 'companies/beta/index.html')));
  assert.match(await readFile(path.join(dir, '404.html'), 'utf8'), /noindex/);

  const sm = await readFile(path.join(dir, 'sitemap.xml'), 'utf8');
  assert.match(sm, /<loc>https:\/\/remotefreeway\.com\/<\/loc>/);
  assert.match(sm, /\/jobs\/customer-support-specialist-at-acme-/);
  assert.doesNotMatch(sm, /remote-jobs\/design\//, 'noindex pages stay out of the sitemap');
  assert.doesNotMatch(sm, /404/);
  assert.ok((await readdir(path.join(dir, 'jobs'))).length === 3);
});
