-- Only for a complete rollback. This removes all keys and call history.
begin;
drop function if exists public.cs_api_enter(text,text);
drop table if exists public.cs_api_calls;
drop table if exists public.cs_api_keys;
commit;
