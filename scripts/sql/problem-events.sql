-- Saved queries for problem_events and first-session retention (read-only).
-- Run one at a time, e.g.:
--   npx -y supabase@latest db query --read-only --remote=qzdoglwptecyjphnfsch "<query>"
-- (the CLI rejects SQL that starts with a comment, so paste from `select`/`with`).
-- Internal accounts are excluded by email, the same way as the weekly report.

-- 1) Problems in the last 7 days, by feature / event / stage. One failed chunk can show
--    twice: client transcription_failed + server server_error, hence the source column.
select source, feature, event, coalesce(detail->>'stage', detail->>'reason', detail->>'route', '') as stage,
  count(*) as events, count(distinct user_id) as users, max(created_at) as last_seen
from problem_events
where created_at > now() - interval '7 days'
group by 1, 2, 3, 4
order by events desc;

-- 2) First sessions: did last week's signups hit a problem on their signup day, and did
--    those who used a feature that day use one again on days 1-7?
with c as (
  select p.id, p.created_at, (p.created_at at time zone 'Asia/Colombo')::date as sd
  from profiles p
  where p.email not ilike 'sinhalatranscriber%' and p.email not ilike 'hi+e2e%'
    and p.created_at > now() - interval '14 days' and p.created_at <= now() - interval '7 days'
), ev as (
  select user_id, created_at from transcriptions
  union all select user_id, created_at from credit_transactions where type in ('transcription', 'subtitles', 'translation', 'text_to_speech')
  union all select user_id, created_at from tts_generations
  union all select user_id, created_at from subtitle_projects
  union all select user_id, created_at from scan_pages
), per as (
  select c.id,
    (select string_agg(distinct pe.event, ', ') from problem_events pe
      where pe.user_id = c.id and (pe.created_at at time zone 'Asia/Colombo')::date = c.sd) as day0_problems,
    exists (select 1 from ev where ev.user_id = c.id
      and (ev.created_at at time zone 'Asia/Colombo')::date = c.sd) as used_d0,
    exists (select 1 from ev where ev.user_id = c.id
      and (ev.created_at at time zone 'Asia/Colombo')::date between c.sd + 1 and c.sd + 7) as used_d1_7
  from c
)
select coalesce(day0_problems, '(none logged)') as day0_problems, count(*) as signups,
  count(*) filter (where used_d0) as used_day0,
  count(*) filter (where used_d0 and used_d1_7) as used_again_d1_7,
  count(*) filter (where not used_d0 and used_d1_7) as first_use_d1_7
from per group by 1 order by signups desc;

-- 3) Retention by first feature used (signups 7-35 days old).
with c as (
  select p.id, (p.created_at at time zone 'Asia/Colombo')::date as sd
  from profiles p
  where p.email not ilike 'sinhalatranscriber%' and p.email not ilike 'hi+e2e%'
    and p.created_at > now() - interval '35 days' and p.created_at <= now() - interval '7 days'
), ev as (
  select user_id, created_at, 'transcribe' as f from transcriptions
  union all select user_id, created_at, 'transcribe' from credit_transactions where type = 'transcription'
  union all select user_id, created_at, 'tts' from tts_generations
  union all select user_id, created_at, 'subtitles' from subtitle_projects
  union all select user_id, created_at, 'subtitles' from credit_transactions where type = 'subtitles'
  union all select user_id, created_at, 'scan' from scan_pages
  union all select user_id, created_at, 'translate' from credit_transactions where type = 'translation'
), firsts as (select distinct on (user_id) user_id, f from ev order by user_id, created_at)
select first_feature, count(*) as signups,
  count(*) filter (where used_d0) as used_day0,
  count(*) filter (where used_d0 and used_d1_7) as used_again_d1_7,
  count(*) filter (where not used_d0 and used_d1_7) as first_use_d1_7
from (
  select coalesce(fi.f, '(no feature used)') as first_feature,
    exists (select 1 from ev where ev.user_id = c.id and (ev.created_at at time zone 'Asia/Colombo')::date = c.sd) as used_d0,
    exists (select 1 from ev where ev.user_id = c.id
      and (ev.created_at at time zone 'Asia/Colombo')::date between c.sd + 1 and c.sd + 7) as used_d1_7
  from c left join firsts fi on fi.user_id = c.id
) x
group by 1 order by signups desc;

-- 4) Latest 50 problems (detail holds stage/status/code/message; no user text, emails masked).
select created_at, source, event, feature, client, path, user_id, detail
from problem_events order by created_at desc limit 50;
