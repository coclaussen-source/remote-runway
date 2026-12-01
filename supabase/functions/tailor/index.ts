// Supabase Edge Function: "tailor"
// Reads the signed-in user's resume, asks Claude to tailor an application to one job,
// and returns JSON. The Claude API key lives only here (as a Supabase secret), never in the browser.
//
// Secrets to set in Supabase > Edge Functions > Secrets:
//   ANTHROPIC_API_KEY   required
//   CLAUDE_MODEL        optional, default claude-haiku-5-5 (cheapest)
//   DAILY_LIMIT         optional, default 10 tailorings per user per day

import { createClient } from 'npm:@supabase/supabase-js@2';

const MODEL = Deno.env.get('CLAUDE_MODEL') ?? 'claude-haiku-5-5';
const DAILY_LIMIT = Number(Deno.env.get('DAILY_LIMIT') ?? 10);

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const SYSTEM = `You help people apply to remote jobs honestly and effectively.
You get a candidate's resume and one job posting. Rules:
- Use ONLY facts found in the resume. Never invent employers, job titles, dates, degrees, certifications, tools, numbers or results.
- You may rephrase real experience using the posting's vocabulary when it is genuinely the same thing.
- If the job asks for something the resume does not show, put it in "gaps". Do not hide it.
- Plain, specific, confident language. No clichés ("passionate", "fast-paced", "synergy", "team player"). No em dashes.
- Resume bullets: start with a verb, one line each, ready to paste.
- Cover letter: 150 to 250 words, three short paragraphs, starts "Dear Hiring Team," and ends with the candidate's name if known.
- Screening answers: first person, 2 to 5 sentences, grounded in the resume. If the honest answer is no, say so and mention the closest real experience.
Return ONLY a JSON object, no markdown, with exactly this shape:
{"fit":{"score":0,"verdict":"Strong fit|Worth applying|Stretch|Not a fit","summary":"","strengths":[""],"gaps":[""]},
 "resumeBullets":[""],"keywords":[""],"coverLetter":"","screeningAnswers":[{"question":"","answer":""}],"nextSteps":[""]}
"keywords" = terms from the posting the candidate truly has, to mirror in their resume. 4 to 6 resumeBullets. 2 or 3 nextSteps.`;

const clip = (s: unknown, n: number) => String(s ?? '').slice(0, n);

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply(405, { error: 'Use POST' });

  const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
  if (!apiKey) return reply(500, { error: 'The AI key is not configured yet.' });

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('SUPABASE_PUBLISHABLE_KEY')!,
    { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } }
  );
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return reply(401, { error: 'Please sign in.' });

  let body: any;
  try { body = await req.json(); } catch { return reply(400, { error: 'Bad JSON' }); }
  const job = body?.job ?? {};
  if (!job.id || !job.title || !job.description) return reply(400, { error: 'Missing job details.' });
  const questions: string[] = (Array.isArray(body?.questions) ? body.questions : [])
    .map((q: unknown) => clip(q, 500).trim()).filter(Boolean).slice(0, 6);

  const { data: profile } = await supabase.from('profiles').select('*').eq('id', user.id).maybeSingle();
  if (!profile?.resume_text || profile.resume_text.trim().length < 200) {
    return reply(400, { error: 'Add your resume to your profile first (at least a few lines).' });
  }

  const { data: used, error: usageErr } = await supabase.rpc('bump_usage');
  if (usageErr) return reply(500, { error: 'Could not check your daily limit.' });
  if (used > DAILY_LIMIT) return reply(429, { error: `Daily limit reached (${DAILY_LIMIT} per day). It resets at midnight UTC.` });

  const prompt = `<candidate>
Name: ${clip(profile.full_name, 120) || 'unknown'}
Headline: ${clip(profile.headline, 200)}
Target roles: ${clip(profile.target_roles, 500)}
Listed skills: ${clip(profile.skills, 1500)}
</candidate>
<resume>
${clip(profile.resume_text, 20000)}
</resume>
<job>
Title: ${clip(job.title, 200)}
Company: ${clip(job.company, 200)}
Location: ${clip(job.location, 200)}
Description:
${clip(job.description, 8000)}
</job>
<screening_questions>
${questions.length ? questions.map((q, i) => `${i + 1}. ${q}`).join('\n') : 'None provided. Return an empty screeningAnswers array.'}
</screening_questions>`;

  const ai = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: MODEL, max_tokens: 2500, system: SYSTEM, messages: [{ role: 'user', content: prompt }] })
  });
  if (!ai.ok) {
    console.error('Claude API error', ai.status, await ai.text());
    return reply(502, { error: 'The AI service had a problem. Try again in a minute.' });
  }
  const data = await ai.json();
  const text: string = (data.content ?? []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('');
  let result: any;
  try {
    result = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  } catch {
    return reply(502, { error: 'The AI returned something unreadable. Try again.' });
  }

  await supabase.from('tailorings').insert({ user_id: user.id, job_id: clip(job.id, 100), result });
  return reply(200, { result, usage: { used, limit: DAILY_LIMIT }, model: MODEL });
});
