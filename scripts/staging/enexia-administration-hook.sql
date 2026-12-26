-- Isolated Memoire issuer only. Install after enexia/administration.sql and
-- the native workspace migrations. Role settings take precedence over the
-- container environment. Preserve the workspace scope check on every request.
begin;
do $$
begin
  if not exists (
    select 1 from pg_db_role_setting s cross join lateral unnest(s.setconfig) c
    where s.setrole = 'authenticator'::regrole and s.setdatabase = 0
      and c = 'pgrst.db_pre_request=memoire_private.apply_workspace_data_scope'
  ) or exists (
    select 1 from pg_db_role_setting s cross join lateral unnest(s.setconfig) c
    where s.setrole = 'authenticator'::regrole
      and c like 'pgrst.db_pre_request=%'
      and (s.setdatabase <> 0 or c <> 'pgrst.db_pre_request=memoire_private.apply_workspace_data_scope')
  ) then
    raise exception 'Expected only the standard Memoire workspace hook';
  end if;
end;
$$;

create function memoire_private.enexia_workspace_request() returns void
language plpgsql security invoker set search_path = '' as $$
begin
  -- Evaluate the original SAML login before the workspace hook substitutes
  -- its data owner. A workspace selection must never become a policy actor.
  perform public.enexia_pre_request();
  perform memoire_private.apply_workspace_data_scope();
end;
$$;
revoke all on function memoire_private.enexia_workspace_request() from public;
grant execute on function memoire_private.enexia_workspace_request() to anon, authenticated, service_role;
alter role authenticator set pgrst.db_pre_request = 'memoire_private.enexia_workspace_request';
notify pgrst, 'reload config';
commit;
