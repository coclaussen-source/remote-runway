// Data layer. Two backends with the same interface:
//   CloudStore - Supabase (real accounts, synced, AI tailoring)
//   LocalStore - demo mode, everything in this browser's localStorage, no AI
// The site runs in demo mode until config.js has Supabase settings.

const SUPABASE_ESM = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

export async function createStore() {
  const cfg = window.RUNWAY_CONFIG || {};
  if (cfg.supabaseUrl && cfg.supabaseAnonKey) {
    try {
      const { createClient } = await import(SUPABASE_ESM);
      return new CloudStore(createClient(cfg.supabaseUrl, cfg.supabaseAnonKey));
    } catch (e) {
      console.error('Could not load Supabase, falling back to demo mode', e);
    }
  }
  return new LocalStore();
}

const emptyProfile = () => ({ full_name: '', headline: '', target_roles: '', skills: '', resume_text: '', region: 'us' });
const PROFILE_FIELDS = ['full_name', 'headline', 'target_roles', 'skills', 'resume_text', 'region'];
const pick = (o) => Object.fromEntries(PROFILE_FIELDS.map((k) => [k, o[k] ?? emptyProfile()[k]]));
// Keep only what the tracker needs from a job (descriptions can be long).
const slimJob = (j) => ({ id: j.id, title: j.title, company: j.company, location: j.location, url: j.url, source: j.source, postedAt: j.postedAt, salaryMin: j.salaryMin, salaryMax: j.salaryMax, currency: j.currency, description: String(j.description || '').slice(0, 8000), tags: j.tags || [] });

class CloudStore {
  constructor(sb) { this.sb = sb; this.mode = 'cloud'; this.user = null; }

  async init() {
    const { data } = await this.sb.auth.getSession();
    this.user = data.session?.user ?? null;
  }
  onAuth(cb) {
    this.sb.auth.onAuthStateChange((event, session) => { this.user = session?.user ?? null; cb(this.user, event); });
  }
  async signUp(email, password) {
    const { data, error } = await this.sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } });
    if (error) throw error;
    return { needsConfirm: !data.session };
  }
  async signIn(email, password) {
    const { error } = await this.sb.auth.signInWithPassword({ email, password });
    if (error) throw error;
  }
  async resetPassword(email) {
    const { error } = await this.sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname + '#profile' });
    if (error) throw error;
  }
  async updatePassword(password) {
    const { error } = await this.sb.auth.updateUser({ password });
    if (error) throw error;
  }
  async signOut() { await this.sb.auth.signOut(); }

  async getProfile() {
    if (!this.user) return emptyProfile();
    const { data, error } = await this.sb.from('profiles').select('*').eq('id', this.user.id).maybeSingle();
    if (error) throw error;
    return data ? pick(data) : emptyProfile();
  }
  async saveProfile(p) {
    const { error } = await this.sb.from('profiles').upsert({ id: this.user.id, ...pick(p), updated_at: new Date().toISOString() });
    if (error) throw error;
  }

  async listSaved() {
    if (!this.user) return [];
    const { data, error } = await this.sb.from('saved_jobs').select('*').order('updated_at', { ascending: false });
    if (error) throw error;
    return data;
  }
  async saveJob(job) {
    const { error } = await this.sb.from('saved_jobs').upsert({ user_id: this.user.id, job_id: job.id, job: slimJob(job) }, { onConflict: 'user_id,job_id', ignoreDuplicates: true });
    if (error) throw error;
  }
  async updateSaved(jobId, patch) {
    const { error } = await this.sb.from('saved_jobs').update({ ...patch, updated_at: new Date().toISOString() }).eq('user_id', this.user.id).eq('job_id', jobId);
    if (error) throw error;
  }
  async removeSaved(jobId) {
    const { error } = await this.sb.from('saved_jobs').delete().eq('user_id', this.user.id).eq('job_id', jobId);
    if (error) throw error;
  }

  async latestTailoring(jobId) {
    if (!this.user) return null;
    const { data } = await this.sb.from('tailorings').select('result, created_at').eq('job_id', jobId).order('created_at', { ascending: false }).limit(1).maybeSingle();
    return data || null;
  }
  async tailor(job, questions) {
    const { data, error } = await this.sb.functions.invoke('tailor', { body: { job: slimJob(job), questions } });
    if (error) {
      let msg = error.message;
      try { msg = (await error.context.json()).error || msg; } catch (_) { /* keep default */ }
      throw new Error(msg);
    }
    return data;
  }
  async usage() {
    if (!this.user) return 0;
    const { data } = await this.sb.from('usage').select('count').eq('day', new Date().toISOString().slice(0, 10)).maybeSingle();
    return data?.count ?? 0;
  }
  async deleteMyData() {
    for (const t of ['tailorings', 'saved_jobs']) await this.sb.from(t).delete().eq('user_id', this.user.id);
    await this.sb.from('profiles').delete().eq('id', this.user.id);
  }
}

class LocalStore {
  constructor() { this.mode = 'demo'; this.user = null; }
  async init() {}
  onAuth() {}
  _get(k, d) { try { return JSON.parse(localStorage.getItem('runway.' + k)) ?? d; } catch (_) { return d; } }
  _set(k, v) { try { localStorage.setItem('runway.' + k, JSON.stringify(v)); } catch (_) { /* storage full or blocked */ } }
  async signUp() { throw new Error('Accounts are not switched on for this copy of the site yet.'); }
  async signIn() { throw new Error('Accounts are not switched on for this copy of the site yet.'); }
  async resetPassword() {}
  async updatePassword() {}
  async signOut() {}
  async getProfile() { return { ...emptyProfile(), ...this._get('profile', {}) }; }
  async saveProfile(p) { this._set('profile', pick(p)); }
  async listSaved() { return this._get('saved', []); }
  async saveJob(job) {
    const list = this._get('saved', []);
    if (!list.some((s) => s.job_id === job.id)) list.unshift({ job_id: job.id, job: slimJob(job), status: 'saved', notes: '', applied_at: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
    this._set('saved', list);
  }
  async updateSaved(jobId, patch) {
    this._set('saved', this._get('saved', []).map((s) => (s.job_id === jobId ? { ...s, ...patch, updated_at: new Date().toISOString() } : s)));
  }
  async removeSaved(jobId) { this._set('saved', this._get('saved', []).filter((s) => s.job_id !== jobId)); }
  async latestTailoring() { return null; }
  async tailor() { throw new Error('AI tailoring needs an account, and accounts are not switched on for this copy of the site yet.'); }
  async usage() { return 0; }
  async deleteMyData() { ['profile', 'saved'].forEach((k) => localStorage.removeItem('runway.' + k)); }
}
