// Remote Freeway - UI
import { createStore } from './lib/store.js';
import { scoreJob, eligibility, profileSkills, findSkills, REGIONS } from './lib/match.js';
import { startStats, countEvent } from './lib/stats.js';
import { FAMILIES } from './lib/families.js';
import { jobPath } from './lib/slug.js';

// ---------- tiny helpers ----------
const $ = (sel) => document.querySelector(sel);
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked' || k === 'selected' || k === 'disabled') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
  return el;
}
// "Report it" opens a ready-to-send email with the job's details filled in.
const CONTACT = ['coclaussen', 'gmail.com'].join('@');
function reportHref(job) {
  const subject = `Problem with a job: ${job.company} - ${job.title}`;
  const body = `What's wrong (expired, not remote, scam, wrong location, other):\n\n\n---\nJob: ${job.title}\nCompany: ${job.company}\nLink: ${job.url}\nID: ${job.id}`;
  return `mailto:${CONTACT}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

// Jobs from companies' own hiring systems: Apply goes straight to the employer.
const isDirect = (job) => ['Greenhouse', 'Lever', 'Ashby', 'SmartRecruiters', 'Workable', 'BambooHR', 'Teamtailor', 'Breezy'].includes(job && job.source);
const safeHref = (u) => (typeof u === 'string' && /^https:\/\//i.test(u) ? u : null);
// "Posted today", "Posted 3 days ago"; hover shows the exact date.
const postedDate = (iso) => { const t = Date.parse(iso); return Number.isNaN(t) ? '' : new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }); };
const posted = (job) => {
  if (!job.postedAt || Number.isNaN(Date.parse(job.postedAt))) return null;
  const days = (Date.now() - Date.parse(job.postedAt)) / 86400000;
  return h('span', { class: 'posted' + (days < 3 ? ' fresh' : days > 30 ? ' old' : ''), title: 'Posted ' + postedDate(job.postedAt) }, 'Posted ' + ago(job.postedAt));
};
const ago = (iso) => {
  if (!iso) return '';
  const d = (Date.now() - Date.parse(iso)) / 86400000;
  if (d < 1) return 'today';
  if (d < 2) return 'yesterday';
  if (d < 30) return Math.floor(d) + ' days ago';
  return Math.floor(d / 30) + ' mo ago';
};
const money = (j) => {
  if (!j.salaryMin && !j.salaryMax) return '';
  const f = (n) => (n >= 1000 ? Math.round(n / 1000) + 'k' : String(n));
  const cur = !j.currency || j.currency === 'USD' ? '$' : j.currency + ' ';
  return j.salaryMin && j.salaryMax && j.salaryMin !== j.salaryMax ? `${cur}${f(j.salaryMin)}–${f(j.salaryMax)}` : `${cur}${f(j.salaryMin || j.salaryMax)}`;
};
const scoreClass = (s) => (s >= 65 ? 's-high' : s >= 40 ? 's-mid' : 's-low');
let toastT;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 2800);
}
async function copy(text, what = 'Copied') {
  try { await navigator.clipboard.writeText(text); } catch (_) {
    const ta = h('textarea', { value: text }); document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove();
  }
  toast(what + ' to clipboard');
}

// ---------- state ----------
const S = {
  store: null, user: null, profile: null, mySkills: new Set(),
  jobs: [], meta: null, sample: false, saved: new Map(),
  filters: { q: '', region: 'us', eligibleOnly: true, sort: 'match', posted: '30', salaryOnly: false, family: '' },
  shown: 40, openJob: null, tailor: { busy: false, result: null, error: '', usage: null }
};



// ---------- data loading ----------
async function loadJobs() {
  for (const [url, sample] of [['data/jobs.json', false], ['data/sample-jobs.json', true]]) {
    try {
      const res = await fetch(url, { cache: 'no-cache' });
      if (!res.ok) continue;
      const data = await res.json();
      if (!sample && !(data.jobs || []).length) continue;
      S.jobs = data.jobs || [];
      S.meta = data;
      S.sample = sample;
      return;
    } catch (_) { /* try next */ }
  }
}

async function loadUserData() {
  try {
    S.profile = await S.store.getProfile();
    if (S.profile.region) S.filters.region = S.profile.region;
    S.mySkills = profileSkills(S.profile);
    const rows = await S.store.listSaved();
    S.saved = new Map(rows.map((r) => [r.job_id, r]));
  } catch (e) {
    console.error(e);
    toast('Could not load your data: ' + e.message);
  }
}

// ---------- chrome: tabs, account, banner ----------
function currentView() {
  const v = (location.hash.replace('#', '') || 'jobs').split('/')[0];
  return ['jobs', 'applications', 'profile'].includes(v) ? v : 'jobs';
}

function renderChrome() {
  const view = currentView();
  document.querySelectorAll('#tabs a').forEach((a) => a.classList.toggle('active', a.dataset.view === view));
  $('#savedCount').textContent = S.saved.size ? String(S.saved.size) : '';

  const acct = $('#account');
  acct.replaceChildren();
  if (S.store.mode === 'demo') {
    acct.append(h('span', { class: 'tag', title: 'Browse and apply without an account' }, 'Free · no sign-up'));
  } else if (S.user) {
    acct.append(h('span', { class: 'muted small' }, S.user.email), h('button', { class: 'btn ghost small', onclick: async () => { await S.store.signOut(); toast('Signed out'); } }, 'Sign out'));
  } else {
    acct.append(
      h('button', { class: 'btn ghost', onclick: () => openAuth('signin') }, 'Sign in'),
      h('button', { class: 'btn primary', onclick: () => openAuth('signup') }, 'Create free account')
    );
  }

  const b = $('#banner');
  b.replaceChildren();
  if (S.store.mode === 'demo') {
    if (!S.profile) b.append(h('div', { class: 'banner info' }, h('b', null, 'No account needed.'), ' Add your skills under Profile to see match scores. Your profile and saved jobs stay private in this browser.'));
  }
  if (S.sample) b.append(h('div', { class: 'banner warn' }, 'Showing a small set of sample jobs. Live jobs load once the site is deployed.'));
}

// ---------- jobs view ----------
function scored() {
  const f = S.filters;
  const q = f.q.trim().toLowerCase();
  const maxAge = f.posted === 'any' ? Infinity : Number(f.posted) * 86400000;
  const fam = f.family ? FAMILIES[f.family] : null;
  const out = [];
  for (const j of S.jobs) {
    const elig = eligibility(j.location, f.region);
    if (f.eligibleOnly && elig === 'no') continue;
    if (fam && !fam.test(j.title + ' ' + (j.tags || []).join(' '))) continue;
    if (f.salaryOnly && !j.salaryMin && !j.salaryMax) continue;
    if (j.postedAt && Date.now() - Date.parse(j.postedAt) > maxAge) continue;
    if (q && !(j.title + ' ' + j.company + ' ' + (j.tags || []).join(' ') + ' ' + j.description).toLowerCase().includes(q)) continue;
    out.push({ job: j, elig, match: S.profile ? scoreJob(j, S.profile, S.mySkills) : null });
  }
  out.sort((a, b) => (f.sort === 'match' && a.match && b.match ? b.match.score - a.match.score : 0) || String(b.job.postedAt).localeCompare(String(a.job.postedAt)));
  return out;
}

// Where the jobs come from, counted from the list itself so it can't go stale.
const SOURCES = ['Greenhouse', 'Lever', 'Ashby', 'SmartRecruiters', 'Workable'];
function sourcesStrip() {
  const counts = SOURCES.map((name) => [name, S.jobs.filter((j) => j.source === name).length]).filter(([, n]) => n).sort((a, b) => b[1] - a[1]);
  if (!counts.length) return '';
  const total = counts.reduce((sum, [, n]) => sum + n, 0);
  const companies = new Set(S.jobs.filter((j) => SOURCES.includes(j.source)).map((j) => j.company)).size;
  const fmt = (n) => n.toLocaleString('en-US');
  return h('section', { class: 'sources', 'aria-labelledby': 'sourcesTitle' },
    h('h2', { id: 'sourcesTitle' }, `${fmt(total)} remote jobs from ${fmt(companies)} companies, in one place`),
    h('p', { class: 'muted' }, 'Companies post their openings through hiring systems like these. We check them every 6 hours, so you see the job at its source instead of a copy on a job board.'),
    h('ul', null, counts.map(([name, n]) => h('li', null, h('b', null, name), h('span', { class: 'muted small' }, `${fmt(n)} ${n === 1 ? 'job' : 'jobs'}`)))));
}

function renderJobs() {
  const main = $('#main');
  const hasProfile = S.profile && (S.profile.target_roles || S.profile.resume_text || S.profile.skills);
  const parts = [];

  if (!S.user && S.store.mode === 'cloud' || (S.store.mode === 'demo' && !hasProfile)) {
    parts.push(h('section', { class: 'hero' },
      h('div', null,
        h('h1', null, 'Skip the job boards. Go straight to the company.'),
        h('p', null, 'We pull remote jobs from the hiring systems companies post to, all into one free list. Ranked by how well they fit you, filtered to where you can work, and every Apply button goes straight to the company. No sign-up, no paywall.'),
        h('div', { class: 'cta' },
          S.store.mode === 'cloud'
            ? h('button', { class: 'btn primary', onclick: () => openAuth('signup') }, 'Create free account')
            : h('a', { class: 'btn primary', href: '#profile' }, 'Add your profile'),
          h('a', { class: 'btn', href: '#jobs', onclick: (e) => { e.preventDefault(); $('#jobList')?.scrollIntoView({ behavior: 'smooth' }); } }, 'Browse jobs')
        )
      ),
      h('ul', null,
        h('li', null, h('span', { class: 'dot' }, '1'), h('div', null, h('b', null, 'Match scores you can check'), h('span', { class: 'muted small' }, 'See which of your skills match each job and which are missing.'))),
        h('li', null, h('span', { class: 'dot' }, '2'), h('div', null, h('b', null, 'Only jobs open to you'), h('span', { class: 'muted small' }, 'Hide “UK only” jobs when you live in Ohio.'))),
        h('li', null, h('span', { class: 'dot' }, '3'), h('div', null, h('b', null, 'Straight to the company'), h('span', { class: 'muted small' }, 'Apply on the company’s own hiring page. No job-board account, no middleman.'))),
        h('li', null, h('span', { class: 'dot' }, '4'), h('div', null, h('b', null, 'Track every application'), h('span', { class: 'muted small' }, 'Saved, applied, interviewing, offer.')))
      )
    ));
    parts.push(sourcesStrip());
  } else if (!hasProfile) {
    parts.push(h('div', { class: 'banner info', style: 'margin-bottom:16px' }, 'Add your target roles and resume to see match scores. ', h('a', { href: '#profile' }, 'Set up your profile →')));
  }

  const f = S.filters;
  const set = (k, v) => { f[k] = v; S.shown = 40; renderJobs(); };
  const filters = h('aside', { class: 'filters' },
    h('label', { class: 'field' }, 'Search', h('input', { type: 'search', placeholder: 'Title, company, skill…', value: f.q, oninput: (e) => { f.q = e.target.value; S.shown = 40; renderList(); } })),
    h('label', { class: 'field' }, 'I can work from',
      h('select', { onchange: (e) => set('region', e.target.value) }, Object.entries(REGIONS).map(([k, r]) => h('option', { value: k, selected: f.region === k }, r.label)))),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: f.eligibleOnly, onchange: (e) => set('eligibleOnly', e.target.checked) }), 'Hide jobs I can’t apply to'),
    h('div', null, h('h3', null, 'Job type'), h('div', { class: 'chips', style: 'margin-top:8px' },
      Object.keys(FAMILIES).map((k) => h('button', { class: 'chip' + (f.family === k ? ' on' : ''), onclick: () => set('family', f.family === k ? '' : k) }, k)))),
    h('label', { class: 'field' }, 'Posted',
      h('select', { onchange: (e) => set('posted', e.target.value) },
        [['1', 'Last 24 hours'], ['3', 'Last 3 days'], ['7', 'Last week'], ['30', 'Last 30 days'], ['any', 'Any time']].map(([v, l]) => h('option', { value: v, selected: f.posted === v }, l)))),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: f.salaryOnly, onchange: (e) => set('salaryOnly', e.target.checked) }), 'Only jobs that list pay'),
    S.meta ? h('p', { class: 'muted small', style: 'margin:0' }, `${S.jobs.length} jobs · updated ${ago(S.meta.updatedAt)}`) : null
  );

  const listWrap = h('div', { id: 'jobList' });
  parts.push(h('div', { class: 'jobs-layout' }, filters, listWrap));
  main.replaceChildren(...parts);
  renderList();
}

function renderList() {
  const wrap = $('#jobList');
  if (!wrap) return;
  const items = scored();
  const f = S.filters;
  const head = h('div', { class: 'list-head' },
    h('h2', null, items.length + (items.length === 1 ? ' job' : ' jobs')),
    h('div', { class: 'chips' },
      h('button', { class: 'chip' + (f.sort === 'match' ? ' on' : ''), disabled: !S.profile, title: S.profile ? '' : 'Add a profile to sort by match', onclick: () => { f.sort = 'match'; renderList(); } }, 'Best match'),
      h('button', { class: 'chip' + (f.sort === 'new' ? ' on' : ''), onclick: () => { f.sort = 'new'; renderList(); } }, 'Newest'))
  );
  if (!items.length) {
    wrap.replaceChildren(head, h('div', { class: 'empty' }, 'No jobs match these filters. Try a wider date range or turn off a filter.'));
    return;
  }
  const cards = h('div', { class: 'cards' }, items.slice(0, S.shown).map(card));
  const more = items.length > S.shown ? h('div', { class: 'more' }, h('button', { class: 'btn', onclick: () => { S.shown += 40; renderList(); } }, `Show more (${items.length - S.shown} left)`)) : null;
  wrap.replaceChildren(head, cards, more);
}

function logo(job) {
  const initials = (job.company || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  const box = h('div', { class: 'logo' }, initials);
  const src = safeHref(job.logo);
  if (src) {
    const img = h('img', { src, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
    img.onerror = () => img.remove();
    img.onload = () => { box.textContent = ''; box.append(img); };
  }
  return box;
}

function eligNode(job) {
  const e = eligibility(job.location, S.filters.region);
  const icon = e === 'yes' ? '✓' : e === 'no' ? '✕' : '?';
  const title = e === 'yes' ? 'Open to where you work from' : e === 'no' ? 'Not open to your region' : 'Location unclear: check the posting';
  return h('span', { class: 'elig-' + e, title }, icon + ' ' + (job.location || 'Worldwide'));
}

function card({ job, match }) {
  const saved = S.saved.has(job.id);
  const open = () => openJob(job);
  return h('article', { class: 'card', tabindex: '0', onclick: open, onkeydown: (e) => { if (e.key === 'Enter') open(); } },
    logo(job),
    h('div', null,
      h('h3', null, job.title),
      h('div', { class: 'meta' },
        h('span', null, job.company),
        eligNode(job),
        posted(job),
        money(job) ? h('span', null, money(job)) : null,
        isDirect(job) ? h('span', { class: 'direct', title: 'Apply link goes straight to the company' }, 'Direct apply') : h('span', null, 'via ' + job.source)),
      match && match.matched.length ? h('div', { class: 'tags' }, match.matched.slice(0, 4).map((s) => h('span', { class: 'tag match' }, '✓ ' + s))) : null
    ),
    h('div', { class: 'side' },
      match ? h('div', { class: 'score ' + scoreClass(match.score), title: 'Quick match from your profile' }, String(match.score), h('small', null, 'match')) : null,
      h('button', { class: 'btn small save', onclick: (e) => { e.stopPropagation(); toggleSave(job); } }, saved ? '★ Saved' : '☆ Save')
    )
  );
}

async function toggleSave(job) {
  if (S.store.mode === 'cloud' && !S.user) return openAuth('signup', 'Create a free account to save jobs.');
  try {
    if (S.saved.has(job.id)) {
      await S.store.removeSaved(job.id);
      S.saved.delete(job.id);
      toast('Removed from your list');
    } else {
      await S.store.saveJob(job);
      S.saved.set(job.id, { job_id: job.id, job, status: 'saved', notes: '', applied_at: null });
      toast('Saved to My applications');
    }
  } catch (e) { toast('Could not save: ' + e.message); }
  renderChrome();
  if (currentView() === 'jobs') renderList();
  if (currentView() === 'applications') renderApplications();
  if (S.openJob && S.openJob.id === job.id) renderDrawer();
}

// ---------- job drawer ----------
async function openJob(job) {
  S.openJob = job;
  S.tailor = { busy: false, result: null, error: '', usage: null };
  renderDrawer();
  $('#drawer').classList.add('open');
  $('#drawer').setAttribute('aria-hidden', 'false');
  $('#scrim').hidden = false;
  $('#drawer').scrollTop = 0;
  if (S.store.mode === 'cloud' && S.user) {
    const [prev, used] = await Promise.all([S.store.latestTailoring(job.id), S.store.usage()]);
    if (S.openJob !== job) return;
    S.tailor.usage = used;
    if (prev) S.tailor.result = { ...prev.result, _savedAt: prev.created_at };
    renderDrawer();
  }
}
function closeJob() {
  S.openJob = null;
  $('#drawer').classList.remove('open');
  $('#drawer').setAttribute('aria-hidden', 'true');
  $('#scrim').hidden = true;
}

function renderDrawer() {
  const job = S.openJob;
  if (!job) return;
  const saved = S.saved.get(job.id);
  const match = S.profile ? scoreJob(job, S.profile, S.mySkills) : null;
  const href = safeHref(job.url);
  const applied = saved && saved.status !== 'saved';

  const head = h('div', { class: 'd-head' },
    h('button', { class: 'btn ghost small close', onclick: closeJob, 'aria-label': 'Close' }, '✕ Close'),
    h('div', { style: 'display:flex;gap:14px;align-items:center;padding-right:90px' }, logo(job), h('div', null, h('h2', null, job.title), h('div', { class: 'meta' }, h('span', null, job.company), eligNode(job), job.postedAt ? h('span', { class: 'posted', title: 'Posted ' + postedDate(job.postedAt) }, `Posted ${ago(job.postedAt)} (${postedDate(job.postedAt)})`) : null, money(job) ? h('span', null, money(job)) : null, job.type ? h('span', null, job.type) : null))),
    h('div', { class: 'd-actions' },
      href ? h('a', { class: 'btn primary', href, target: '_blank', rel: 'noopener', onclick: () => countEvent('apply-click', `${job.company}: ${job.title}`) || setTimeout(() => { if (S.openJob === job) renderDrawer(); }, 400) }, isDirect(job) ? `Apply at ${job.company} ↗` : `Apply on ${job.source} ↗`) : null,
      h('button', { class: 'btn', onclick: () => toggleSave(job) }, saved ? '★ Saved' : '☆ Save'),
      saved && !applied ? h('button', { class: 'btn', onclick: () => markApplied(job) }, '✓ I applied') : null,
      applied ? h('span', { class: 'tag match' }, 'Status: ' + saved.status) : null
    )
  );

  const sections = [];
  // match breakdown
  if (match) {
    sections.push(h('section', null, h('h3', null, 'How you match'),
      h('div', { class: 'breakdown' },
        h('div', { class: 'big-score ' + scoreClass(match.score) }, String(match.score)),
        h('div', null,
          match.matched.length ? h('div', { class: 'chips' }, match.matched.map((s) => h('span', { class: 'tag match' }, '✓ ' + s))) : h('p', { class: 'muted small', style: 'margin:0' }, 'None of your listed skills show up in this posting.'),
          match.missing.length ? h('div', { class: 'chips', style: 'margin-top:6px' }, match.missing.map((s) => h('span', { class: 'tag miss' }, '+ ' + s))) : null,
          h('p', { class: 'muted small', style: 'margin:8px 0 0' },
            match.roleHit ? `Title lines up with your target role “${match.roleHit}”. ` : 'Title is not one of your target roles. ',
            match.seniorityGap ? 'This looks like a senior role. ' : '',
            'Green = skills you have; orange = skills the posting mentions that aren’t on your profile.')
        ))));
  } else {
    sections.push(h('section', null, h('h3', null, 'How you match'), h('p', { class: 'muted' }, 'Add your target roles and resume to see how you match. ', h('a', { href: '#profile', onclick: closeJob }, 'Set up profile →'))));
  }

  // tailoring
  sections.push(tailorSection(job));

  // description + credit
  sections.push(h('section', null, h('h3', null, 'Job description'), h('div', { class: 'desc' }, job.description || 'No description provided.'),
    h('p', { class: 'muted small' }, isDirect(job) ? `Posted by ${job.company} on their own hiring page. ` : `Posted on ${job.source}. `, href ? h('a', { href, target: '_blank', rel: 'noopener' }, 'View the original posting ↗') : null,
      S.sample ? null : [' · ', h('a', { href: jobPath(job) }, 'Link to this job')]),
    h('p', { class: 'muted small' }, 'Something wrong with this job? Expired, not really remote, or looks like a scam? ',
      h('a', { href: reportHref(job), onclick: () => countEvent('report-job', `${job.company}: ${job.title}`) }, 'Report it'), '.')));

  $('#drawerInner').replaceChildren(head, h('div', { class: 'd-body' }, sections));
}

function tailorSection(job) {
  const T = S.tailor;
  const sec = h('section', null, h('h3', null, 'Tailor my application'));
  if (S.store.mode === 'demo') {
    sec.append(h('p', { class: 'muted' }, 'AI help tailoring your resume for this job is coming soon.'));
    return sec;
  }
  if (!S.user) {
    sec.append(h('p', { class: 'muted' }, 'Get resume bullets, a cover letter and screening answers written for this job, using only your real experience.'),
      h('button', { class: 'btn primary', onclick: () => openAuth('signup', 'Create a free account to tailor applications.') }, 'Create free account'));
    return sec;
  }
  if (!S.profile?.resume_text || S.profile.resume_text.trim().length < 200) {
    sec.append(h('p', { class: 'muted' }, 'Paste your resume into your profile first. The AI only uses what’s in it.'), h('a', { class: 'btn', href: '#profile', onclick: closeJob }, 'Go to profile'));
    return sec;
  }
  const qs = h('textarea', { id: 'questions', placeholder: 'Optional: paste the application’s screening questions, one per line.\ne.g. Why do you want to work here?\nDescribe a time you troubleshot an API issue.', rows: 4 });
  if (T.questions) qs.value = T.questions;
  const btn = h('button', { class: 'btn primary', disabled: T.busy, onclick: () => runTailor(job, qs.value) },
    T.busy ? [h('span', { class: 'spinner' }), ' Tailoring… (about 20 seconds)'] : T.result ? 'Tailor again' : 'Tailor my application');
  sec.append(
    h('p', { class: 'muted small', style: 'margin-top:0' }, 'Uses only facts from your resume. Gaps are called out, never covered up.', T.usage != null ? ` ${T.usage} used today.` : ''),
    qs, h('div', { style: 'margin-top:10px' }, btn)
  );
  if (T.error) sec.append(h('p', { class: 'error' }, T.error));
  if (T.result) sec.append(renderResult(T.result));
  return sec;
}

async function runTailor(job, questionsText) {
  S.tailor.busy = true; S.tailor.error = ''; S.tailor.questions = questionsText;
  renderDrawer();
  try {
    const questions = questionsText.split('\n').map((q) => q.trim()).filter(Boolean);
    const data = await S.store.tailor(job, questions);
    if (S.openJob !== job) return;
    S.tailor.result = data.result;
    S.tailor.usage = data.usage?.used ?? S.tailor.usage;
    if (!S.saved.has(job.id)) { await S.store.saveJob(job); S.saved.set(job.id, { job_id: job.id, job, status: 'saved' }); renderChrome(); }
  } catch (e) {
    S.tailor.error = e.message || 'Something went wrong.';
  } finally {
    S.tailor.busy = false;
    if (S.openJob === job) renderDrawer();
  }
}

function list(items) { return h('ul', null, (items || []).filter(Boolean).map((x) => h('li', null, x))); }

function renderResult(r) {
  const fit = r.fit || {};
  const bullets = (r.resumeBullets || []).filter(Boolean);
  const answers = (r.screeningAnswers || []).filter((a) => a && a.answer);
  return h('div', { class: 'result' },
    r._savedAt ? h('p', { class: 'muted small', style: 'margin:0' }, 'From your last tailoring, ' + ago(r._savedAt) + '.') : null,
    h('div', { class: 'box' },
      h('h4', null, h('span', null, h('span', { class: 'verdict' }, fit.verdict || 'Fit'), typeof fit.score === 'number' ? ` · ${fit.score}/100` : '')),
      fit.summary ? h('p', null, fit.summary) : null,
      h('div', { class: 'two', style: 'margin-top:10px' },
        h('div', null, h('b', { class: 'small' }, 'Strengths'), list(fit.strengths)),
        h('div', null, h('b', { class: 'small' }, 'Gaps to be ready for'), list(fit.gaps)))),
    bullets.length ? h('div', { class: 'box' }, h('h4', null, 'Resume bullets for this job', h('button', { class: 'btn small', onclick: () => copy(bullets.map((b) => '• ' + b).join('\n'), 'Bullets copied') }, 'Copy all')), list(bullets)) : null,
    (r.keywords || []).length ? h('div', { class: 'box' }, h('h4', null, 'Words to mirror from the posting'), h('div', { class: 'chips' }, r.keywords.map((k) => h('span', { class: 'tag match' }, k)))) : null,
    r.coverLetter ? h('div', { class: 'box' }, h('h4', null, 'Cover letter', h('button', { class: 'btn small', onclick: () => copy(r.coverLetter, 'Cover letter copied') }, 'Copy')), h('p', null, r.coverLetter)) : null,
    answers.length ? h('div', { class: 'box' }, h('h4', null, 'Screening answers'), h('div', { class: 'qa' }, answers.map((a) => h('div', null, h('b', null, a.question), h('p', null, a.answer), h('button', { class: 'btn small', style: 'margin-top:4px', onclick: () => copy(a.answer, 'Answer copied') }, 'Copy'))))) : null,
    (r.nextSteps || []).length ? h('div', { class: 'box' }, h('h4', null, 'Before you apply'), list(r.nextSteps)) : null,
    h('p', { class: 'honest' }, 'Read everything before you send it. You know your experience best: fix anything that isn’t exactly right.')
  );
}

async function markApplied(job) {
  if (S.store.mode === 'cloud' && !S.user) return openAuth('signup');
  if (!S.saved.has(job.id)) await S.store.saveJob(job);
  const patch = { status: 'applied', applied_at: new Date().toISOString() };
  await S.store.updateSaved(job.id, patch);
  S.saved.set(job.id, { ...(S.saved.get(job.id) || { job_id: job.id, job }), ...patch });
  toast('Marked as applied. Good luck!');
  renderChrome(); renderDrawer();
  if (currentView() === 'applications') renderApplications();
}

// ---------- applications tracker ----------
const STATUSES = [['saved', 'Saved'], ['applied', 'Applied'], ['interviewing', 'Interviewing'], ['offer', 'Offer'], ['rejected', 'Closed']];

function renderApplications() {
  const main = $('#main');
  if (S.store.mode === 'cloud' && !S.user) {
    main.replaceChildren(h('div', { class: 'empty' }, h('p', null, 'Sign in to see the jobs you’ve saved and applied to.'), h('button', { class: 'btn primary', onclick: () => openAuth('signin') }, 'Sign in')));
    return;
  }
  const rows = [...S.saved.values()];
  const counts = Object.fromEntries(STATUSES.map(([k]) => [k, rows.filter((r) => (r.status || 'saved') === k).length]));
  const pipeline = h('div', { class: 'pipeline' }, STATUSES.map(([k, l]) => h('div', { class: 'stat' }, h('b', null, String(counts[k])), h('span', { class: 'muted small' }, l))));
  if (!rows.length) {
    main.replaceChildren(h('h2', { style: 'margin-bottom:14px' }, 'My applications'), pipeline, h('div', { class: 'empty' }, 'Nothing saved yet. Hit ☆ Save on a job to start your list.'));
    return;
  }
  const order = Object.fromEntries(STATUSES.map(([k], i) => [k, i]));
  rows.sort((a, b) => order[a.status || 'saved'] - order[b.status || 'saved'] || String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
  const table = h('table', { class: 'table' },
    h('thead', null, h('tr', null, ['Job', 'Status', 'Applied', 'Notes', ''].map((t) => h('th', null, t)))),
    h('tbody', null, rows.map((r) => {
      const job = S.jobs.find((j) => j.id === r.job_id) || r.job;
      const href = safeHref(job.url);
      return h('tr', null,
        h('td', null, h('button', { class: 'linkish', onclick: () => openJob(job) }, job.title), h('div', { class: 'muted small' }, job.company + ' · ' + (job.location || ''))),
        h('td', null, h('select', { onchange: async (e) => {
          const patch = { status: e.target.value };
          if (patch.status !== 'saved' && !r.applied_at) patch.applied_at = new Date().toISOString();
          await S.store.updateSaved(r.job_id, patch); Object.assign(r, patch); renderApplications(); renderChrome();
        } }, STATUSES.map(([k, l]) => h('option', { value: k, selected: (r.status || 'saved') === k }, l)))),
        h('td', { class: 'small' }, r.applied_at ? new Date(r.applied_at).toLocaleDateString() : '—'),
        h('td', { style: 'min-width:220px' }, h('textarea', { rows: 2, placeholder: 'Recruiter name, follow-up date…', value: r.notes || '', onchange: async (e) => { await S.store.updateSaved(r.job_id, { notes: e.target.value }); r.notes = e.target.value; toast('Note saved'); } })),
        h('td', null, h('div', { style: 'display:grid;gap:6px;justify-items:start' },
          href ? h('a', { class: 'btn small', href, target: '_blank', rel: 'noopener' }, 'Posting ↗') : null,
          h('button', { class: 'btn small ghost danger', onclick: () => toggleSave(job) }, 'Remove')))
      );
    }))
  );
  main.replaceChildren(h('h2', { style: 'margin-bottom:14px' }, 'My applications'), pipeline, h('div', { style: 'overflow:auto' }, table));
}

// ---------- profile ----------
function renderProfile() {
  const main = $('#main');
  if (S.store.mode === 'cloud' && !S.user) {
    main.replaceChildren(h('div', { class: 'empty' }, h('p', null, 'Create a free account to build your profile and get match scores.'), h('button', { class: 'btn primary', onclick: () => openAuth('signup') }, 'Create free account'), ' ', h('button', { class: 'btn', onclick: () => openAuth('signin') }, 'Sign in')));
    return;
  }
  const p = { ...S.profile };
  const detected = h('div', { class: 'chips' });
  const showDetected = () => {
    const skills = [...profileSkills(p)];
    detected.replaceChildren(...(skills.length ? skills.map((s) => h('span', { class: 'tag match' }, s)) : [h('span', { class: 'muted small' }, 'Paste your resume or list skills to see them here.')]));
  };
  const bind = (k) => (e) => { p[k] = e.target.value; if (k === 'skills' || k === 'resume_text') showDetected(); };
  const fileInput = h('input', { type: 'file', accept: '.txt,.md,text/plain', hidden: true, onchange: async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 200000) return toast('That file is too big. Paste the text instead.');
    const text = await file.text();
    $('#resume').value = text.slice(0, 20000); p.resume_text = $('#resume').value; showDetected();
  } });

  const form = h('form', { class: 'panel', onsubmit: async (e) => {
    e.preventDefault();
    const btn = e.submitter; if (btn) btn.disabled = true;
    try {
      await S.store.saveProfile(p);
      S.profile = { ...p }; S.mySkills = profileSkills(S.profile); S.filters.region = p.region;
      toast('Profile saved. Match scores updated.');
      countEvent('profile-saved');
    } catch (err) { toast('Could not save: ' + err.message); }
    if (btn) btn.disabled = false;
  } },
    h('h2', null, 'Your profile'),
    h('div', { class: 'row' },
      h('label', { class: 'field' }, 'Name', h('input', { type: 'text', value: p.full_name, maxlength: 120, oninput: bind('full_name') })),
      h('label', { class: 'field' }, 'Headline', h('input', { type: 'text', value: p.headline, maxlength: 200, placeholder: 'e.g. Tier 3 support analyst, APIs and SSO', oninput: bind('headline') }))),
    h('label', { class: 'field' }, 'Jobs you want', h('span', { class: 'hint' }, 'Comma-separated. Used to rank jobs by title.'),
      h('input', { type: 'text', value: p.target_roles, maxlength: 500, placeholder: 'technical support engineer, customer success manager, IT support', oninput: bind('target_roles') })),
    h('label', { class: 'field' }, 'Key skills', h('span', { class: 'hint' }, 'Comma-separated. We also pick skills up from your resume.'),
      h('input', { type: 'text', value: p.skills, maxlength: 1500, placeholder: 'SQL, Zendesk, Jira, REST APIs, Microsoft 365', oninput: bind('skills') })),
    h('label', { class: 'field' }, 'Where you can work from', h('select', { onchange: bind('region') }, Object.entries(REGIONS).map(([k, r]) => h('option', { value: k, selected: p.region === k }, r.label)))),
    h('label', { class: 'field' }, 'Resume', h('span', { class: 'hint' }, 'Paste the text of your resume. The AI only ever uses what’s written here.'),
      h('textarea', { id: 'resume', value: p.resume_text, maxlength: 20000, placeholder: 'Paste your resume text here…', oninput: bind('resume_text') })),
    h('div', { style: 'display:flex;gap:10px;flex-wrap:wrap' }, h('button', { class: 'btn primary', type: 'submit' }, 'Save profile'), h('button', { class: 'btn', type: 'button', onclick: () => fileInput.click() }, 'Load from .txt file'), fileInput)
  );
  showDetected();

  const side = h('div', { style: 'display:grid;gap:18px' },
    h('div', { class: 'panel' }, h('h2', null, 'Skills we found'), h('p', { class: 'muted small', style: 'margin:0' }, 'These drive your match scores. Missing one? Add it to Key skills.'), detected),
    h('div', { class: 'panel' }, h('h2', null, 'Your data'),
      h('p', { class: 'muted small', style: 'margin:0' }, S.store.mode === 'cloud'
        ? 'Your profile and saved jobs are private to your account (enforced by the database, not just the website). Your resume is sent to Claude only when you click Tailor.'
        : 'Demo mode: everything is stored only in this browser.'),
      S.store.mode === 'cloud' ? h('button', { class: 'btn', type: 'button', onclick: () => openAuth('password') }, 'Change password') : null,
      h('button', { class: 'btn danger', type: 'button', onclick: async () => {
        if (!confirm('Delete your profile, saved jobs and tailorings? This cannot be undone.')) return;
        await S.store.deleteMyData(); await loadUserData(); render(); toast('Your data was deleted.');
      } }, 'Delete my data'))
  );
  main.replaceChildren(h('div', { class: 'profile' }, form, side));
}

// ---------- auth dialog ----------
function openAuth(mode, note = '') {
  if (S.store.mode === 'demo') return toast('Accounts aren’t switched on for this copy of the site yet.');
  const dlg = $('#authDialog');
  const err = h('p', { class: 'error', hidden: true });
  const email = h('input', { type: 'email', required: true, autocomplete: 'email', placeholder: 'you@example.com' });
  const pw = h('input', { type: 'password', required: true, minlength: 8, autocomplete: mode === 'signin' ? 'current-password' : 'new-password', placeholder: 'At least 8 characters' });
  const titles = { signup: 'Create your free account', signin: 'Welcome back', reset: 'Reset your password', password: 'Choose a new password' };
  const actions = { signup: 'Create account', signin: 'Sign in', reset: 'Send reset link', password: 'Save password' };
  const form = h('form', { method: 'dialog', onsubmit: async (e) => {
    e.preventDefault(); err.hidden = true;
    const btn = form.querySelector('button[type=submit]'); btn.disabled = true;
    try {
      if (mode === 'signup') {
        const r = await S.store.signUp(email.value.trim(), pw.value);
        dlg.close();
        toast(r.needsConfirm ? 'Check your email to confirm your account.' : 'Account created. Welcome!');
      } else if (mode === 'signin') {
        await S.store.signIn(email.value.trim(), pw.value); dlg.close(); toast('Signed in');
      } else if (mode === 'reset') {
        await S.store.resetPassword(email.value.trim()); dlg.close(); toast('If that email has an account, a reset link is on its way.');
      } else if (mode === 'password') {
        await S.store.updatePassword(pw.value); dlg.close(); toast('Password updated');
      }
    } catch (ex) { err.textContent = ex.message; err.hidden = false; }
    btn.disabled = false;
  } },
    h('h2', null, titles[mode]),
    note ? h('p', { class: 'muted', style: 'margin:0' }, note) : null,
    mode !== 'password' ? h('label', { class: 'field' }, 'Email', email) : null,
    mode !== 'reset' ? h('label', { class: 'field' }, 'Password', pw) : null,
    err,
    h('button', { class: 'btn primary', type: 'submit' }, actions[mode]),
    mode === 'signup' ? h('p', { class: 'muted small', style: 'margin:0' }, 'Already have an account? ', h('a', { href: '#', onclick: (e) => { e.preventDefault(); openAuth('signin'); } }, 'Sign in')) : null,
    mode === 'signin' ? h('p', { class: 'muted small', style: 'margin:0' }, h('a', { href: '#', onclick: (e) => { e.preventDefault(); openAuth('reset'); } }, 'Forgot password?'), ' · New here? ', h('a', { href: '#', onclick: (e) => { e.preventDefault(); openAuth('signup'); } }, 'Create an account')) : null,
    h('button', { class: 'btn ghost small', type: 'button', onclick: () => dlg.close() }, 'Cancel')
  );
  dlg.replaceChildren(form);
  if (!dlg.open) dlg.showModal();
  (mode === 'password' ? pw : email).focus();
}

// ---------- router ----------
function render() {
  renderChrome();
  const v = currentView();
  if (v === 'jobs') renderJobs();
  else if (v === 'applications') renderApplications();
  else renderProfile();
}

async function start() {
  startStats();
  S.store = await createStore();
  await S.store.init();
  S.user = S.store.user;
  await Promise.all([loadJobs(), loadUserData()]);
  S.store.onAuth(async (user, event) => {
    const changed = (user?.id || null) !== (S.user?.id || null);
    S.user = user;
    if (event === 'PASSWORD_RECOVERY') openAuth('password');
    if (changed) { await loadUserData(); render(); }
  });
  window.addEventListener('hashchange', () => { closeJob(); render(); window.scrollTo(0, 0); });
  $('#scrim').addEventListener('click', closeJob);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && S.openJob) closeJob(); });
  render();
}

start().catch((e) => {
  console.error(e);
  $('#main').replaceChildren(h('div', { class: 'empty' }, 'Something went wrong loading the site. Please refresh.'));
});
