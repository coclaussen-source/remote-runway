// Browser smoke test: drives the real site in headless Chrome like a visitor would.
// Runs in GitHub Actions on every update, against the freshly built site.
// Usage: node e2e/smoke.mjs http://127.0.0.1:8080/
import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const BASE = process.argv[2] || 'http://127.0.0.1:8080/';
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] } : {});
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
let failed = 0;

async function check(name, fn) {
  try { await fn(); console.log('ok   - ' + name); }
  catch (e) { failed++; console.log('FAIL - ' + name + '\n       ' + e.message.split('\n')[0]); }
}

await check('site loads and shows jobs', async () => {
  await page.goto(BASE);
  await page.waitForSelector('.card', { timeout: 15000 });
  assert.ok(await page.locator('.card').count() > 0);
});

await check('homepage says where the jobs come from, with counts that match the list', async () => {
  const wrong = await page.evaluate(async () => {
    let res = await fetch('data/jobs.json');
    if (!res.ok) res = await fetch('data/sample-jobs.json');
    const jobs = (await res.json()).jobs;
    return [...document.querySelectorAll('.sources li')].filter((li) => {
      const n = Number(li.querySelector('span').textContent.replace(/\D/g, ''));
      return n !== jobs.filter((j) => j.source === li.querySelector('b').textContent).length;
    }).length;
  });
  assert.equal(wrong, 0);
  assert.ok(await page.locator('.sources li').count() > 0, 'sources are missing');
});

await check('every job links to the company over https', async () => {
  const urls = await page.evaluate(async () => {
    let res = await fetch('data/jobs.json');
    if (!res.ok) res = await fetch('data/sample-jobs.json');
    return (await res.json()).jobs.map((j) => j.url);
  });
  assert.ok(urls.length > 0);
  assert.ok(urls.every((u) => /^https:\/\//.test(u)), 'found a non-https job link');
  const middleman = urls.filter((u) => /jobicy\.com|remoteok\.com|remotive\.com|indeed\.com|ziprecruiter\.com/i.test(u));
  assert.deepEqual(middleman, [], 'job links must go to the company, not a job board');
});

await check('saving a profile turns on match scores', async () => {
  await page.goto(BASE + '#profile');
  await page.waitForSelector('#resume');
  await page.fill("input[placeholder^='technical support engineer']", 'technical support engineer, customer success, support analyst');
  await page.fill("input[placeholder^='SQL, Zendesk']", 'SQL, Zendesk, Jira, REST APIs, Salesforce');
  await page.fill('#resume', 'Tier 3 SaaS support: REST API troubleshooting, SSO and OAuth issues, SQL, Jira escalations, knowledge base in Confluence.');
  await page.click('button[type=submit]');
  await page.goto(BASE + '#jobs');
  await page.waitForSelector('.card .score', { timeout: 10000 });
  const scores = (await page.locator('.card .score').allInnerTexts()).map((s) => parseInt(s, 10));
  assert.ok(scores.every((n) => n >= 0 && n <= 100), 'score out of range');
  assert.deepEqual(scores, [...scores].sort((a, b) => b - a), 'Best match is not sorted high to low');
});

await check('"Hide jobs I can\'t apply to" never shows a closed job', async () => {
  for (const region of ['us', 'europe', 'asia']) {
    await page.selectOption('.filters select >> nth=0', region);
    await page.waitForTimeout(150);
    assert.equal(await page.locator('.card .elig-no').count(), 0, 'closed job shown for ' + region);
  }
  await page.selectOption('.filters select >> nth=0', 'us');
});

await check('job details open with an Apply link to the original posting', async () => {
  await page.locator('.card').first().click();
  await page.waitForSelector('.drawer.open .d-actions a.btn.primary');
  const href = await page.getAttribute('.drawer.open .d-actions a.btn.primary', 'href');
  assert.match(href, /^https:\/\//);
  assert.equal(await page.getAttribute('.drawer.open .d-actions a.btn.primary', 'target'), '_blank');
});

await check('save, mark applied, and see it in the tracker', async () => {
  await page.click('.drawer.open .d-actions button:has-text("Save")');
  await page.click('.drawer.open .d-actions button:has-text("I applied")');
  await page.click('.drawer.open .close');
  await page.goto(BASE + '#applications');
  await page.waitForSelector('.table tbody tr');
  assert.equal(await page.locator('.table tbody tr').count(), 1);
  assert.equal(await page.inputValue('.table tbody tr select'), 'applied');
  assert.equal(await page.innerText('#savedCount'), '1');
});

await check('each job has a Report it link with the job filled in', async () => {
  await page.goto(BASE + '#jobs');
  await page.waitForSelector('.card');
  await page.locator('.card').first().click();
  const href = await page.locator('.drawer.open a', { hasText: 'Report it' }).first().getAttribute('href');
  assert.match(href || '', /^mailto:[^?]+@[^?]+\?subject=Problem%20with%20a%20job/);
  assert.match(decodeURIComponent(href), /Link: https:\/\//);
});

await check('About and Privacy pages load, link preview is set, no "Demo mode" shown', async () => {
  for (const p of ['about.html', 'privacy.html', 'assets/og.png', 'assets/icon-180.png']) {
    const r = await page.request.get(BASE + p);
    assert.equal(r.status(), 200, p);
  }
  await page.goto(BASE);
  await page.waitForSelector('.card');
  const og = await page.locator('meta[property="og:image"]').getAttribute('content');
  assert.match(og, /^https:\/\/.+\/assets\/og\.png$/);
  assert.doesNotMatch(await page.locator('body').innerText(), /demo mode/i);
  await page.goto(BASE + 'about.html');
  assert.match(await page.locator('#contactEmail').getAttribute('href'), /^mailto:.+@/);
});

await check('every job card shows how long ago it was posted', async () => {
  await page.goto(BASE + '#jobs');
  await page.waitForSelector('.card');
  const metas = await page.locator('.card .meta').allInnerTexts();
  const missing = metas.filter((m) => !/Posted (today|yesterday|\d+ days ago|\d+ mo ago)/.test(m));
  assert.deepEqual(missing, [], 'cards without a posting age');
});

await check('job, category, location and company pages work', async () => {
  for (const p of ['remote-jobs/', 'remote-jobs-in/usa/', 'companies/', 'sitemap.xml', 'robots.txt']) {
    const r = await page.request.get(BASE + p);
    assert.equal(r.status(), 200, p);
  }
  await page.goto(BASE + 'remote-jobs/');
  assert.match(await page.locator('h1').innerText(), /Browse Remote Jobs/);
  const jobHref = await page.locator('.job-list a').first().getAttribute('href');
  assert.match(jobHref, /^\/jobs\/[a-z0-9-]+\/$/);
  await page.goto(new URL(jobHref, BASE).href);
  const apply = await page.locator('a.btn.primary').first().getAttribute('href');
  assert.match(apply, /^https:\/\//, 'job page Apply links to the company');
  assert.doesNotMatch(apply, /jobicy|remoteok|remotive|indeed|ziprecruiter/i);
  for (const raw of await page.locator('script[type="application/ld+json"]').allTextContents()) {
    const ld = JSON.parse(raw);
    if (ld['@type'] === 'JobPosting') for (const k of ['title', 'description', 'datePosted', 'hiringOrganization', 'jobLocationType', 'applicantLocationRequirements']) assert.ok(ld[k], 'JobPosting missing ' + k);
  }
  const sm = await (await page.request.get(BASE + 'sitemap.xml')).text();
  assert.match(sm, /<loc>https:\/\/remotefreeway\.com\/jobs\//, 'sitemap lists job pages');
  await page.goto(BASE);
  await page.waitForSelector('.card');
  assert.ok(await page.locator('footer .browse a[href="/remote-jobs/customer-support/"]').count(), 'homepage links to category pages');
});

await check('no JavaScript errors', async () => {
  assert.deepEqual(errors, []);
});

await browser.close();
console.log(failed ? `\n${failed} check(s) failed` : '\nAll browser checks passed');
process.exit(failed ? 1 : 0);
