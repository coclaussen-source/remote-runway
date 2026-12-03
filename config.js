// Backend settings. The GitHub Action fills these in at deploy time from the
// repository variables SUPABASE_URL and SUPABASE_ANON_KEY (both are public values;
// row-level security in supabase/schema.sql is what protects people's data).
// Left blank, the site runs in demo mode: everything stays in the visitor's browser.
window.RUNWAY_CONFIG = {
  supabaseUrl: '',
  supabaseAnonKey: '',
  goatcounter: '' // repository variable GOATCOUNTER_CODE: anonymous visit counts, see lib/stats.js
};
