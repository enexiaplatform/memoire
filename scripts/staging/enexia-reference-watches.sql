-- One-time, opt-in installation for the isolated SAML pilot. No jobs or grants are seeded.
-- Requires the Phase 2 membership source and a dedicated PostgREST JWT issuer.
begin;
create schema enexia_private;
revoke all on schema enexia_private from public, anon, authenticated, service_role;

-- Only an administrator binds a local organization to its configured SAML provider.
create table enexia_private.organizations (
  org_id uuid primary key,
  provider_id uuid not null unique,
  store_key_sha256 bytea not null unique check (octet_length(store_key_sha256) = 32),
  unique (org_id, provider_id)
);
create table enexia_private.routes (
  org_id uuid not null,
  provider_id uuid not null,
  workflow_id text not null,
  workspace_id uuid not null,
  primary key (org_id, provider_id, workflow_id, workspace_id),
  unique (workflow_id, workspace_id),
  foreign key (org_id, provider_id) references enexia_private.organizations (org_id, provider_id) on delete cascade
);
create table enexia_private.watches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  org_id uuid not null,
  provider_id uuid not null,
  workflow_id text not null,
  workspace_id uuid not null,
  asset_id uuid not null,
  version integer not null check (version > 0),
  created_at timestamptz not null default now(),
  unique (user_id, org_id, provider_id, workflow_id, workspace_id, asset_id, version),
  foreign key (org_id, provider_id, workflow_id, workspace_id)
    references enexia_private.routes (org_id, provider_id, workflow_id, workspace_id) on delete cascade
);
alter table enexia_private.organizations enable row level security;
alter table enexia_private.routes enable row level security;
alter table enexia_private.watches enable row level security;
revoke all on all tables in schema enexia_private from public, anon, authenticated, service_role;

-- Owner-only access to identifiers. A watch is not an Atlas authorization or a stored decision.
-- Each sync needs fresh, independently signed inspection before rendering anything about a pin.
create function public.enexia_reference_watches(
  p_action text, p_org uuid, p_provider uuid, p_workflow text,
  p_workspace uuid default null, p_asset uuid default null,
  p_version integer default null, p_id uuid default null
) returns table(id uuid, workspace_id uuid, asset_id uuid, version integer)
language plpgsql volatile security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  claims jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
  headers jsonb := nullif(current_setting('request.headers', true), '')::jsonb;
  selected_id uuid;
begin
  if actor is null or claims->>'sub' is distinct from actor::text
     or claims->>'role' is distinct from 'authenticated'
     or claims->>'is_anonymous' = 'true'
     or jsonb_typeof(claims->'amr') is distinct from 'array'
     or headers ?| array['x-memoire-workspace','x-memoire-data-workspace']
     or p_workflow is distinct from 'atlas.reference.review.v1'
     or p_provider is null or p_org is null then
    raise exception 'Workflow unavailable' using errcode = '42501';
  end if;
  if (select count(*) from jsonb_array_elements(claims->'amr') as entries(item)
      where item->>'method' = 'sso/saml') <> 1
     or not exists (select 1 from jsonb_array_elements(claims->'amr') as entries(item)
                    where item->>'method' = 'sso/saml' and item->>'provider' = p_provider::text) then
    raise exception 'Workflow unavailable' using errcode = '42501';
  end if;

  perform 1 from public.organization_memberships m
    join enexia_private.organizations o on o.org_id = m.org_id
    where m.user_id = actor and m.org_id = p_org and o.provider_id = p_provider
      and o.store_key_sha256 = sha256(convert_to(headers->>'x-enexia-watch-key', 'UTF8'))
      and btrim(m.role::text) <> ''
    for share of m, o;
  if not found then
    raise exception 'Workflow unavailable' using errcode = '42501';
  end if;

  if p_action = 'watch' and p_workspace is not null and p_asset is not null
     and p_version > 0 and p_id is null then
    perform 1 from enexia_private.routes r
      where r.org_id = p_org and r.provider_id = p_provider
        and r.workflow_id = p_workflow and r.workspace_id = p_workspace for share;
    if not found then
      raise exception 'Workflow unavailable' using errcode = '42501';
    end if;
    -- Serialize additions per inbox. Retries on a full inbox still return the original ID.
    perform pg_advisory_xact_lock(hashtextextended(actor::text || p_org::text || p_workflow, 0));
    select w.id into selected_id from enexia_private.watches w
      where w.user_id = actor and w.org_id = p_org and w.provider_id = p_provider
        and w.workflow_id = p_workflow and w.workspace_id = p_workspace
        and w.asset_id = p_asset and w.version = p_version;
    if selected_id is null then
      if (select count(*) from enexia_private.watches w
          where w.user_id = actor and w.org_id = p_org and w.provider_id = p_provider
            and w.workflow_id = p_workflow) >= 5 then
        raise exception 'Watch limit reached' using errcode = 'PT409';
      end if;
      insert into enexia_private.watches as w
        (user_id, org_id, provider_id, workflow_id, workspace_id, asset_id, version)
        values (actor, p_org, p_provider, p_workflow, p_workspace, p_asset, p_version)
        returning w.id into selected_id;
    end if;
  elsif p_action = 'remove' and p_id is not null and p_workspace is null
      and p_asset is null and p_version is null then
    delete from enexia_private.watches w where w.user_id = actor and w.org_id = p_org
      and w.provider_id = p_provider and w.workflow_id = p_workflow and w.id = p_id;
    return;
  elsif p_action is distinct from 'sync' or p_workspace is not null
      or p_asset is not null or p_version is not null or p_id is not null then
    raise exception 'Invalid workflow request' using errcode = '22023';
  end if;

  return query select w.id, w.workspace_id, w.asset_id, w.version
    from enexia_private.watches w where w.user_id = actor and w.org_id = p_org
      and w.provider_id = p_provider and w.workflow_id = p_workflow
      and (selected_id is null or w.id = selected_id)
    order by w.created_at, w.id;
end;
$$;
revoke all on function public.enexia_reference_watches(text,uuid,uuid,text,uuid,uuid,integer,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.enexia_reference_watches(text,uuid,uuid,text,uuid,uuid,integer,uuid)
  to authenticated;
notify pgrst, 'reload schema';
commit;
