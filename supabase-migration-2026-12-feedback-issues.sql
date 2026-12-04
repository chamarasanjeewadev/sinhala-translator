-- HelaVoice — feedback "report an issue" (December 2026)
-- Users can flag a problem with a transcription from the feedback form so we can
-- follow up. Null = no issue reported. Idempotent.
alter table public.transcription_feedback
  add column if not exists issue_text text;
