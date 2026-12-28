// Job categories, shared by the app (filter chips) and the SEO pages (scripts/build-pages.mjs).
// A job belongs to a category when its title matches.
export const FAMILIES = {
  Support: /support|help ?desk|service desk|technical support|customer service|customer care/i,
  'Customer success': /customer success|account manag|onboarding|implementation/i,
  Engineering: /engineer|developer|devops|sre|software|full.?stack|front.?end|back.?end/i,
  Data: /data|analyst|analytics|bi |machine learning|scientist/i,
  Design: /design|ux|ui\b|product designer/i,
  Marketing: /marketing|seo|content|copywriter|social media|growth/i,
  Sales: /sales|account executive|business development|sdr|bdr/i,
  Operations: /operations|ops\b|project manager|program manager|coordinator|assistant/i,
  'Finance & HR': /finance|accountant|accounting|bookkeep|payroll|recruit|talent|hr\b|people/i
};

// Page address and heading for each category's SEO page.
export const FAMILY_PAGES = {
  Support: { slug: 'customer-support', name: 'Customer Support' },
  'Customer success': { slug: 'customer-success', name: 'Customer Success' },
  Engineering: { slug: 'software-engineering', name: 'Software Engineering' },
  Data: { slug: 'data', name: 'Data and Analytics' },
  Design: { slug: 'design', name: 'Design' },
  Marketing: { slug: 'marketing', name: 'Marketing' },
  Sales: { slug: 'sales', name: 'Sales' },
  Operations: { slug: 'operations', name: 'Operations and Project Management' },
  'Finance & HR': { slug: 'finance-and-hr', name: 'Finance and HR' }
};

export const familiesOf = (job) => Object.keys(FAMILIES).filter((k) => FAMILIES[k].test(job.title || ''));
