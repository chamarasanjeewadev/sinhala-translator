-- HelaVoice — single-use confirmations for the owner's Telegram admin MCP (December 2026).
-- Each confirmed action (grant credits / block / email) records its confirm-code hash
-- here first; the primary key makes a replayed code fail. Service role only. Idempotent.
create table if not exists public.admin_mcp_actions (
  code_hash text primary key,
  tool text not null,
  target_user_id uuid,
  summary text not null,
  created_at timestamptz not null default now()
);
alter table public.admin_mcp_actions enable row level security;
revoke all on public.admin_mcp_actions from anon, authenticated;
