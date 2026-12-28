// Stable page addresses: /jobs/<title>-at-<company>-<short id>/ and /companies/<name>/.
// The short id comes from the job's own id, so a job keeps its address across refreshes.
export function slugify(s) {
  return String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 70).replace(/-+$/g, '');
}

function shortHash(s) {
  let h = 2166136261;
  for (const c of String(s)) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619) >>> 0; }
  return h.toString(36).padStart(6, '0').slice(-6);
}

export const jobSlug = (job) => `${slugify(`${job.title} at ${job.company}`) || 'job'}-${shortHash(job.id)}`;
export const jobPath = (job) => `/jobs/${jobSlug(job)}/`;
export const companyPath = (name) => `/companies/${slugify(name) || 'company'}/`;
