-- Only the server reads or writes these. The key itself is never stored, only its SHA-256.
begin;
set local lock_timeout = '5s'; -- never make sign-ins wait behind the link to auth.users

create table public.cs_api_keys (
  id uuid primary key default gen_random_uuid(),
  studio_id uuid not null references auth.users(id) on delete cascade,
  made_by uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  key_hash text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  key_start text not null,
  scopes text[] not null check (scopes in (array['read'], array['read','write'])),
  made_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
create index on public.cs_api_keys (studio_id);
create index on public.cs_api_keys (made_by);

-- What was called and how it ended. No content.
-- shortcut: rows are never cleared, add a clean-up when a studio makes more than about a million calls a year.
create table public.cs_api_calls (
  id bigint generated always as identity primary key,
  key_id uuid not null references public.cs_api_keys(id) on delete cascade,
  operation text not null,
  at timestamptz not null default now(),
  status int
);
create index on public.cs_api_calls (key_id, at desc);

alter table public.cs_api_keys enable row level security;
alter table public.cs_api_calls enable row level security;
revoke all on public.cs_api_keys, public.cs_api_calls from public, anon, authenticated;
grant select, insert, update on public.cs_api_keys, public.cs_api_calls to service_role;

-- One trip: finds the key, writes the call down, counts the last minute. Null = no such key.
create function public.cs_api_enter(p_hash text, p_operation text) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare k record; c bigint; n int;
begin
  select id, studio_id, made_by, scopes, last_used_at into k
    from public.cs_api_keys where key_hash = p_hash and revoked_at is null;
  if not found then return null; end if;
  insert into public.cs_api_calls (key_id, operation) values (k.id, p_operation) returning id into c;
  select count(*) into n from public.cs_api_calls where key_id = k.id and at > now() - interval '1 minute';
  if k.last_used_at is null or k.last_used_at < now() - interval '1 minute' then
    update public.cs_api_keys set last_used_at = now() where id = k.id;
  end if;
  return jsonb_build_object('key_id', k.id, 'studio_id', k.studio_id, 'made_by', k.made_by, 'scopes', k.scopes, 'call_id', c, 'recent', n);
end $$;
revoke all on function public.cs_api_enter(text, text) from public, anon, authenticated;
grant execute on function public.cs_api_enter(text, text) to service_role;

commit;
