-- Subtitle runs: one paid generation per project (2026-12-05).
--
-- A customer paid twice for the same video: a second tab started a new run on a
-- project that had already been generated, and /api/subtitles/chunk didn't know
-- the project. The chunk API now claims the project for one run, and records
-- each charged chunk (credits + segments) on the project before deducting, so a
-- run whose final save never lands still blocks a second paid run.
--
-- Both functions are SECURITY INVOKER: RLS ("Users can update own subtitle
-- projects") plus the explicit auth.uid() check keep them to the caller's rows.

alter table public.subtitle_projects
  add column if not exists generation_run_id uuid,
  add column if not exists generation_claimed_at timestamptz;

-- True if p_run_id now owns the project. A different run may take it over only
-- while nothing has been charged and the old claim is 10+ minutes stale (a run
-- that died on its first chunk); a chunk takes at most ~3 minutes.
create or replace function public.claim_subtitle_run(p_project_id uuid, p_run_id uuid)
returns boolean
language sql
security invoker
set search_path = public
as $$
  with claimed as (
    update public.subtitle_projects
       set generation_run_id = p_run_id,
           generation_claimed_at = now()
     where id = p_project_id
       and user_id = auth.uid()
       and not is_deleted
       and (generation_run_id = p_run_id
            or (credits_used = 0
                and (generation_run_id is null
                     or generation_claimed_at < now() - interval '10 minutes')))
    returning 1
  )
  select exists (select 1 from claimed);
$$;

-- Called after a chunk is generated and BEFORE its credits are deducted. False
-- means the run no longer owns the project, and the caller must not deduct.
create or replace function public.record_subtitle_chunk(
  p_project_id uuid,
  p_run_id uuid,
  p_credits integer,
  p_segments jsonb
)
returns boolean
language sql
security invoker
set search_path = public
as $$
  with recorded as (
    update public.subtitle_projects
       set credits_used = credits_used + p_credits,
           segments = coalesce(segments, '[]'::jsonb) || coalesce(p_segments, '[]'::jsonb)
     where id = p_project_id
       and user_id = auth.uid()
       and generation_run_id = p_run_id
       and p_credits > 0
       and jsonb_typeof(coalesce(p_segments, '[]'::jsonb)) = 'array'
    returning 1
  )
  select exists (select 1 from recorded);
$$;

revoke execute on function public.claim_subtitle_run(uuid, uuid) from public, anon;
revoke execute on function public.record_subtitle_chunk(uuid, uuid, integer, jsonb) from public, anon;
grant execute on function public.claim_subtitle_run(uuid, uuid) to authenticated, service_role;
grant execute on function public.record_subtitle_chunk(uuid, uuid, integer, jsonb) to authenticated, service_role;
