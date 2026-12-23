-- Remote Freeway database schema (Supabase / Postgres)
-- Paste into Supabase > SQL Editor > New query > Run.
-- Every table has row-level security: people can only ever see and change their own rows.

-- ---------- profiles ----------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text check (char_length(full_name) <= 120),
  headline text check (char_length(headline) <= 200),
  target_roles text check (char_length(target_roles) <= 500),
  skills text check (char_length(skills) <= 1500),
  resume_text text check (char_length(resume_text) <= 20000),
  region text not null default 'us' check (region in ('anywhere', 'us', 'canada', 'uk', 'europe', 'latam', 'asia')),
  updated_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
create policy "profiles: read own" on public.profiles for select using (auth.uid() = id);
create policy "profiles: insert own" on public.profiles for insert with check (auth.uid() = id);
create policy "profiles: update own" on public.profiles for update using (auth.uid() = id) with check (auth.uid() = id);
create policy "profiles: delete own" on public.profiles for delete using (auth.uid() = id);

-- ---------- saved jobs / application tracker ----------
create table if not exists public.saved_jobs (
  user_id uuid not null references auth.users (id) on delete cascade,
  job_id text not null check (char_length(job_id) <= 100),
  job jsonb not null,
  status text not null default 'saved' check (status in ('saved', 'applied', 'interviewing', 'offer', 'rejected')),
  notes text check (char_length(notes) <= 4000),
  applied_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, job_id)
);
alter table public.saved_jobs enable row level security;
create policy "saved_jobs: all own" on public.saved_jobs for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ---------- AI tailoring results ----------
create table if not exists public.tailorings (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  job_id text not null,
  result jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists tailorings_user_job on public.tailorings (user_id, job_id, created_at desc);
alter table public.tailorings enable row level security;
create policy "tailorings: read own" on public.tailorings for select using (auth.uid() = user_id);
create policy "tailorings: insert own" on public.tailorings for insert with check (auth.uid() = user_id);
create policy "tailorings: delete own" on public.tailorings for delete using (auth.uid() = user_id);

-- ---------- daily AI usage (keeps API costs capped) ----------
create table if not exists public.usage (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null default current_date,
  count int not null default 0,
  primary key (user_id, day)
);
alter table public.usage enable row level security;
create policy "usage: read own" on public.usage for select using (auth.uid() = user_id);
-- No insert/update policy: only the function below can change usage.

create or replace function public.bump_usage()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare c int;
begin
  if auth.uid() is null then
    raise exception 'not signed in';
  end if;
  insert into public.usage (user_id, day, count) values (auth.uid(), current_date, 1)
  on conflict (user_id, day) do update set count = public.usage.count + 1
  returning count into c;
  return c;
end;
$$;
revoke execute on function public.bump_usage() from public, anon;
grant execute on function public.bump_usage() to authenticated;
