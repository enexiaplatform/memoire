-- Optional for a fresh, isolated staging project without the Phase 2 directory.
-- Never replace an existing membership source. Provision rows as an administrator.
begin;
create table public.organization_memberships (
  org_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (btrim(role) <> ''),
  primary key (org_id, user_id)
);
alter table public.organization_memberships enable row level security;
revoke all on public.organization_memberships from public, anon, authenticated;
grant select (org_id, user_id, role) on public.organization_memberships to authenticated;
create policy own_membership on public.organization_memberships for select
  to authenticated using (user_id = (select auth.uid()));
notify pgrst, 'reload schema';
commit;
