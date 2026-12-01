-- MCP OAuth (2026-12): access tokens from Supabase Auth's OAuth 2.1 server are full user JWTs plus a
-- client_id claim. Apps like ChatGPT should reach HelaVoice only through /api/mcp (which uses the service
-- role after verifying the token), never read or change a user's rows directly through PostgREST.
-- A RESTRICTIVE policy on every RLS table in public refuses any request whose JWT carries client_id.
-- Website and mobile sessions have no client_id, so they are unaffected. Idempotent.
-- One-time loop: re-run it after adding a table to public.

do $$
declare t record;
begin
  for t in
    select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
  loop
    execute format('drop policy if exists no_oauth_clients on public.%I', t.relname);
    execute format(
      'create policy no_oauth_clients on public.%I as restrictive for all to authenticated '
      || 'using (((select auth.jwt()) ->> ''client_id'') is null) '
      || 'with check (((select auth.jwt()) ->> ''client_id'') is null)',
      t.relname
    );
  end loop;
end $$;
