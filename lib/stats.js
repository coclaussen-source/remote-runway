// Anonymous visitor counts with GoatCounter (goatcounter.com): no cookies, no personal data.
// Switched on by the repository variable GOATCOUNTER_CODE (the site name picked at goatcounter.com);
// left blank, nothing is loaded and nothing is counted.

const code = String((window.RUNWAY_CONFIG || {}).goatcounter || '').trim().toLowerCase();
const enabled = /^[a-z0-9-]{2,50}$/.test(code);
let ready = null;

function send(opts) {
  if (!ready) return;
  ready.then(() => { try { if (window.goatcounter && window.goatcounter.count) window.goatcounter.count(opts); } catch (_) { /* stats never break the site */ } });
}

// Each tab (#jobs, #profile, #applications) counts as its own page.
export function countView() {
  // On the job, category and company pages the address itself is the page; in the app it's the #tab.
  if (location.pathname !== '/' && !/\/index\.html$/.test(location.pathname)) return send({ path: location.pathname });
  const page = (location.hash || '#jobs').slice(1).split(/[?&]/)[0] || 'jobs';
  send({ path: '/' + page });
}

// Clicks worth knowing about, e.g. countEvent('apply-click', 'Stripe: Support Engineer').
export function countEvent(name, title) {
  send({ path: name, title: title || name, event: true });
}

export function startStats() {
  if (!enabled || ready) return;
  window.goatcounter = { no_onload: true }; // we count views ourselves, see countView
  ready = new Promise((resolve) => {
    const s = document.createElement('script');
    s.async = true;
    s.src = 'https://gc.zgo.at/count.js';
    s.dataset.goatcounter = `https://${code}.goatcounter.com/count`;
    s.onload = s.onerror = resolve;
    document.head.append(s);
  });
  const note = document.getElementById('statsNote');
  if (note) note.hidden = false;
  countView();
  window.addEventListener('hashchange', countView);
}
