// Free, instant match scoring that runs in the browser (no AI call).
// Explainable on purpose: every score comes with the skills that matched and the ones missing.

export const SKILLS = [
  // support, IT and ops
  'technical support', 'customer support', 'customer service', 'customer success', 'help desk', 'service desk',
  'troubleshooting', 'ticketing', 'escalations', 'sla', 'onboarding', 'training', 'documentation', 'knowledge base',
  'zendesk', 'intercom', 'freshdesk', 'servicenow', 'jira', 'confluence', 'salesforce', 'hubspot', 'gorgias',
  'active directory', 'entra id', 'microsoft 365', 'google workspace', 'sharepoint', 'intune', 'jamf', 'mdm',
  'windows', 'macos', 'linux', 'networking', 'tcp/ip', 'dns', 'dhcp', 'vpn', 'sso', 'oauth', 'saml', 'okta', 'auth0', 'scim', 'mfa',
  'itil', 'powershell', 'bash', 'postman', 'rest api', 'api', 'webhooks', 'json', 'xml', 'sql', 'chrome devtools',
  'cloudwatch', 'datadog', 'splunk', 'new relic', 'grafana', 'aws', 'azure', 'gcp', 'saas', 'crm', 'erp', 'sap',
  'quickbooks', 'netsuite', 'celigo', 'zapier', 'workato', 'tray.io', 'integrations', 'slack', 'microsoft teams', 'zoom',
  // engineering and data
  'html', 'css', 'javascript', 'typescript', 'python', 'java', 'golang', 'ruby', 'php', 'c#', 'c++', '.net', 'react', 'vue',
  'angular', 'node.js', 'django', 'rails', 'docker', 'kubernetes', 'terraform', 'ci/cd', 'git', 'github', 'ios', 'android',
  'swift', 'kotlin', 'flutter', 'qa', 'quality assurance', 'test automation', 'selenium', 'cypress', 'security', 'cybersecurity',
  'siem', 'incident response', 'excel', 'google sheets', 'tableau', 'power bi', 'looker', 'snowflake', 'bigquery', 'pandas',
  'data analysis', 'machine learning', 'llm', 'prompt engineering', 'airtable',
  // business, marketing, design
  'project management', 'agile', 'scrum', 'product management', 'account management', 'sales', 'b2b', 'lead generation',
  'negotiation', 'marketing', 'seo', 'content writing', 'copywriting', 'social media', 'email marketing', 'google ads',
  'figma', 'ux', 'ui design', 'photoshop', 'shopify', 'wordpress', 'stripe', 'twilio', 'accounting', 'bookkeeping', 'payroll',
  'recruiting', 'human resources', 'compliance', 'kyc', 'aml', 'healthcare', 'hipaa', 'medical billing', 'logistics',
  'supply chain', 'inventory', 'data entry', 'bilingual', 'spanish', 'french', 'german', 'portuguese'
];

const ALIASES = { 'office 365': 'microsoft 365', 'o365': 'microsoft 365', 'k8s': 'kubernetes', 'nodejs': 'node.js', 'azure ad': 'entra id', 'apis': 'api', 'rest apis': 'rest api', 'restful': 'rest api', 'customer care': 'customer service', 'helpdesk': 'help desk', 'gsuite': 'google workspace', 'g suite': 'google workspace' };

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const phraseRe = new Map(
  [...SKILLS, ...Object.keys(ALIASES)].map((p) => [p, new RegExp('(?<![a-z0-9])' + esc(p) + '(?![a-z0-9+#])', 'i')])
);

export function findSkills(text) {
  const found = new Set();
  if (!text) return found;
  const t = String(text).toLowerCase();
  for (const [p, re] of phraseRe) if (re.test(t)) found.add(ALIASES[p] || p);
  // "rest api" implies "api"
  if (found.has('rest api')) found.add('api');
  return found;
}

const STOP = new Set(['and', 'or', 'the', 'a', 'an', 'of', 'for', 'to', 'in', 'remote', 'with', 'at', '-', '&', 'i', 'ii', 'iii', 'jr', 'sr']);
const words = (s) => String(s || '').toLowerCase().split(/[^a-z0-9+#.]+/).filter((w) => w && !STOP.has(w));

function titleScore(title, roles) {
  const t = String(title || '').toLowerCase();
  const tw = new Set(words(title));
  let best = 0, hit = '';
  for (const role of roles) {
    const r = role.toLowerCase().trim();
    if (!r) continue;
    if (t.includes(r)) return { score: 1, hit: role };
    const rw = words(r);
    if (!rw.length) continue;
    const overlap = rw.filter((w) => tw.has(w)).length / rw.length;
    if (overlap > best) { best = overlap; hit = role; }
  }
  return { score: best, hit: best >= 0.5 ? hit : '' };
}

// ---------- where can I work from? ----------
export const REGIONS = {
  anywhere: { label: 'Show everything', re: null },
  us: { label: 'United States', re: /\b(us|usa|u\.s\.|united states|north america|americas)\b/i },
  canada: { label: 'Canada', re: /\b(canada|north america|americas|toronto|vancouver|montreal)\b/i },
  uk: { label: 'United Kingdom', re: /\b(uk|united kingdom|england|scotland|london|europe|emea)\b/i },
  europe: { label: 'Europe', re: /\b(europe|eu|emea|germany|france|spain|portugal|poland|romania|netherlands|ireland|italy|sweden|denmark|finland|norway|czech|austria|belgium|switzerland|greece|hungary|bulgaria|croatia|estonia|latvia|lithuania)\b/i },
  latam: { label: 'Latin America', re: /\b(latam|latin america|south america|americas|mexico|brazil|argentina|colombia|chile|peru|uruguay|costa rica)\b/i },
  asia: { label: 'Asia-Pacific', re: /\b(asia|apac|apj|singapore|india|philippines|japan|hong kong|malaysia|indonesia|vietnam|thailand|australia|new zealand|korea|south korea|taiwan|china|pakistan|bangladesh|sri lanka|nepal)\b/i }
};
const WORLDWIDE = /\b(worldwide|anywhere|global)\b/i;
const ANYWHERE = /\b(worldwide|anywhere|global|remote)\b/i;
// Places outside every region we offer: a job limited to these is not open to anyone using our filters.
const ELSEWHERE = /\b(africa|nigeria|kenya|egypt|ghana|morocco|israel|uae|dubai|saudi|qatar|turkey|middle east|mena)\b/i;

export function eligibility(location, region) {
  if (!region || region === 'anywhere') return 'yes';
  const loc = String(location || '').trim();
  if (!loc || WORLDWIDE.test(loc)) return 'yes';
  const r = REGIONS[region];
  if (r && r.re.test(loc)) return 'yes';
  // Mentions some known region, just not ours ("Remote - United States" is not open to Europe)
  if (ELSEWHERE.test(loc) || Object.values(REGIONS).some((x) => x.re && x.re.test(loc))) return 'no';
  // Plain "Remote" with no place named
  if (ANYWHERE.test(loc)) return 'yes';
  return 'unknown';
}

// ---------- the score ----------
export function profileSkills(profile) {
  const listed = String(profile.skills || '').split(/[,;\n]/).map((s) => s.trim().toLowerCase()).filter(Boolean);
  const set = findSkills([profile.resume_text, profile.target_roles, profile.headline].filter(Boolean).join('\n'));
  for (const s of listed) {
    const known = findSkills(s);
    if (known.size) known.forEach((k) => set.add(k)); else set.add(s);
  }
  return set;
}

const SENIOR = /\b(senior|sr\.?|lead|principal|staff|head|director|vp|vice president|chief|manager)\b/i;

export function scoreJob(job, profile, mySkills = profileSkills(profile), now = Date.now()) {
  const roles = String(profile.target_roles || '').split(/[,;\n]/).map((s) => s.trim()).filter(Boolean);
  if (!roles.length && !mySkills.size) return null;

  const jobSkills = findSkills([job.title, (job.tags || []).join(' '), job.description].join(' \n '));
  // custom skills typed by the user that aren't in our dictionary
  const lowerDesc = (job.title + ' ' + job.description).toLowerCase();
  for (const s of mySkills) if (!SKILLS.includes(s) && s.length > 2 && lowerDesc.includes(s)) jobSkills.add(s);

  const matched = [...jobSkills].filter((s) => mySkills.has(s));
  const missing = [...jobSkills].filter((s) => !mySkills.has(s));
  const skillPart = jobSkills.size ? Math.min(1, matched.length / Math.min(jobSkills.size, 8)) : 0.25;
  const t = titleScore(job.title, roles);

  const ageDays = job.postedAt ? (now - Date.parse(job.postedAt)) / 86400000 : 30;
  const fresh = ageDays <= 3 ? 1 : ageDays <= 14 ? 0.5 : 0;

  let score = 100 * (0.45 * t.score + 0.45 * skillPart) + 10 * fresh;
  const seniorJob = SENIOR.test(job.title);
  const seniorMe = SENIOR.test(profile.headline || '') || /\b(senior|lead|manager|supervisor)\b/i.test(profile.resume_text || '');
  if (seniorJob && !seniorMe) score -= 10;

  return {
    score: Math.max(0, Math.min(100, Math.round(score))),
    matched: matched.slice(0, 10),
    missing: missing.slice(0, 6),
    roleHit: t.hit,
    seniorityGap: seniorJob && !seniorMe
  };
}
