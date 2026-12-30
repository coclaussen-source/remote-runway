# Remote Freeway

**Find remote jobs you can actually get, and apply with honest AI help.**

**Live site:** https://remotefreeway.com/

Remote Freeway is a free web app that pulls fresh remote jobs every few hours, ranks them by how well they fit you, hides jobs you aren't allowed to work from your country, and helps you tailor each application with AI. You always apply on the original posting and click Submit yourself.

## What it does

| Feature | How |
|---|---|
| **Fresh remote jobs, straight from the company** | A scheduled GitHub Action pulls remote jobs every 6 hours from the hiring pages of 200+ companies (via the public Greenhouse, Lever, Ashby, SmartRecruiters and Workable job feeds). Every Apply button opens the company's own application. No middleman job board, no sign-up to apply |
| **Match score you can check** | Runs in the browser, instantly and for free. It compares your target roles and skills with each posting, then shows which skills matched and which are missing |
| **"Can I even apply?" filter** | Reads each job's location ("US Only", "LATAM, Canada", "Worldwide"...) and hides the ones closed to your region |
| **Tailor my application** | Claude writes resume bullets, a cover letter and answers to the application's screening questions, using **only facts from your resume**. Gaps are listed, never covered up |
| **Application tracker** | Saved → Applied → Interviewing → Offer, with notes and dates |
| **Accounts** | Email + password sign-up with Supabase Auth. Each person's data is private, and the database enforces it with row-level security |

## Design decisions

- **No auto-submitting.** Bots that apply for you break LinkedIn's User Agreement, which bans automated tools, and can get your account restricted. They also send out applications nobody read. Remote Freeway prepares the application, and the person reviews it and submits it.
- **Honest by default.** The AI prompt forbids inventing employers, titles, tools, numbers or credentials. Anything the job asks for that the resume doesn't show goes in a "Gaps to be ready for" list.
- **No middlemen.** Job aggregators make you sign up (or pay) before you can apply, and their APIs require linking back to them. Remote Freeway reads jobs from the hiring systems companies post to themselves, so every Apply link is the employer's real application form. Each company's feed is fetched 4 times a day by one server, not on every page view.
- **Costs stay capped.** The Claude API key lives only in a Supabase Edge Function, never in the browser. Each user gets a daily limit (default 10 tailorings), and the default model is the cheapest one.
- **Works without a backend.** With no Supabase settings the site runs in demo mode: browsing, match scores and the tracker work, with everything stored in the visitor's browser.

## Architecture

```
GitHub Actions (every 6h) ──► Company feeds on 5 hiring systems       ──► data/jobs.json ──► GitHub Pages (static site)
                                                                                   │
Browser: index.html + app.js ── match scores (lib/match.js, runs locally) ─────────┤
                              └─ sign in, profile, tracker ──► Supabase Auth + Postgres (row-level security)
                              └─ "Tailor my application" ───► Supabase Edge Function ──► Claude API
```

```
index.html, styles.css, app.js   the app (vanilla JS, no build step)
lib/match.js                     match scoring + location eligibility (shared by browser and tests)
lib/normalize.mjs                turns each job board's format into one shape
lib/store.js                     data layer: Supabase or local demo mode
scripts/fetch-jobs.mjs           job fetcher run by the GitHub Action
supabase/schema.sql              tables + row-level security policies + daily usage limiter
supabase/functions/tailor/       Edge Function that calls Claude
.github/workflows/deploy.yml     fetch jobs, run tests, deploy to GitHub Pages
tests/                           node:test unit tests
e2e/smoke.mjs                    browser test: profile, match scores, location filter, tracker
```

## Run it yourself

1. **Fork** this repo and turn on **Settings → Pages → Source: GitHub Actions**. The site deploys in demo mode.
2. **Create a Supabase project** (free tier) and run `supabase/schema.sql` in its SQL Editor.
3. **Deploy the Edge Function**: in Supabase go to **Edge Functions → Deploy a new function → Via Editor**, name it `tailor`, and paste `supabase/functions/tailor/index.ts`.
4. **Add secrets** in Supabase under **Edge Functions → Secrets**: `ANTHROPIC_API_KEY` (required), plus `CLAUDE_MODEL` and `DAILY_LIMIT` if you want them.
5. **Point the site at Supabase**: in GitHub go to **Settings → Secrets and variables → Actions → Variables** and add `SUPABASE_URL` and `SUPABASE_ANON_KEY`, both from Supabase **Project Settings → API**. These two are public by design. Then re-run the workflow.
6. In Supabase **Authentication → URL Configuration**, set the Site URL to your GitHub Pages address.

Tests: `node --test` runs the unit tests (Node 20+, nothing to install). `e2e/smoke.mjs` drives the built site in a real browser. GitHub Actions runs both on every update and stops the deploy if anything fails.

Note: GitHub pauses scheduled workflows on repos with no activity for 60 days. Re-enable it from the Actions tab if that happens.

## Roadmap

- Email alerts for new high-match jobs
- PDF resume upload (parsed in the browser)
- More companies (add one in `scripts/companies.json`: the board name is the part after the slash in its jobs.lever.co, jobs.ashbyhq.com or boards.greenhouse.io URL)
- Interview practice for saved jobs

## License

MIT. Job listings belong to their original publishers.
