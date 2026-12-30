-- Optional, isolated staging installation after enexia-reference-watches.sql.
-- No organization, person, route, title or credential is seeded here.
begin;
create table enexia_private.discovery_keys (
  org_id uuid not null, provider_id uuid not null, workspace_id uuid primary key,
  workflow_id text not null default 'enexia.discovery.v1' check (workflow_id='enexia.discovery.v1'),
  key_hash bytea not null unique check (octet_length(key_hash)=32),
  foreign key (org_id,provider_id,workflow_id,workspace_id)
    references enexia_private.routes on delete cascade
);
create table enexia_private.discovery_titles (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references enexia_private.discovery_keys on delete cascade,
  user_id uuid not null, note_id text not null, revision bytea not null,
  unique (workspace_id,user_id,note_id),
  foreign key (user_id,note_id) references public.knowledge_notes(user_id,id) on delete cascade
);
alter table enexia_private.discovery_keys enable row level security;
alter table enexia_private.discovery_titles enable row level security;
revoke all on enexia_private.discovery_keys,enexia_private.discovery_titles from public,anon,authenticated,service_role;

-- Only the note owner can opt in. A changed title on another device must
-- never silently replace the one the owner saw at confirmation.
create function public.enexia_select_title(
  p_org uuid, p_provider uuid, p_workspace uuid, p_action text, p_note text, p_title text
) returns boolean language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  record_hash bytea;
begin
  -- Reuse the existing SAML, membership, workspace-header and store-key checks.
  perform 1 from public.enexia_reference_watches('sync',p_org,p_provider,'atlas.reference.review.v1');
  if actor is null or not exists (
    select 1 from enexia_private.discovery_keys k where k.org_id=p_org
      and k.provider_id=p_provider and k.workspace_id=p_workspace
  ) then raise exception 'Selection unavailable' using errcode='42501'; end if;
  if p_action='exclude' then
    delete from enexia_private.discovery_titles t
      where t.workspace_id=p_workspace and t.user_id=actor and t.note_id=p_note;
    return false;
  end if;
  select sha256(convert_to(n.payload::text,'UTF8')) into record_hash from public.knowledge_notes n
   where n.user_id=actor and n.id=p_note and n.payload->>'kind'='note'
     and n.payload->>'title'=p_title and length(btrim(p_title)) between 1 and 160
     and n.payload->>'noteType' in ('insight','lesson','decision','pattern','fact','risk')
     and n.payload->>'isSample' is distinct from 'true' and n.payload->>'source' is distinct from 'demo'
     and n.payload->>'__deleted' is distinct from 'true' for share;
  if p_action='status' then
    return exists(select 1 from enexia_private.discovery_titles t where t.workspace_id=p_workspace
      and t.user_id=actor and t.note_id=p_note and t.revision=record_hash);
  end if;
  if p_action is distinct from 'include' or record_hash is null then
    raise exception 'Selection unavailable' using errcode='42501';
  end if;
  insert into enexia_private.discovery_titles(workspace_id,user_id,note_id,revision)
    values(p_workspace,actor,p_note,record_hash)
    on conflict(workspace_id,user_id,note_id) do update set revision=excluded.revision;
  return true;
end;
$$;
revoke all on function public.enexia_select_title(uuid,uuid,uuid,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.enexia_select_title(uuid,uuid,uuid,text,text,text) to authenticated;

create function enexia_private.fold_title(value text) returns text
  language sql immutable strict set search_path='' as $$
  select translate(regexp_replace(normalize(lower(value), NFD),'[̀-ͯ]','','g'),'đ','d')
$$;

-- Dedicated read-only projection. The gateway uses its public API key and a
-- separate workspace secret. The public API key alone grants no title access.
create function public.enexia_discover(p_provider uuid,p_workspace uuid,p_user uuid,p_query text)
returns table(id uuid,title text,category text)
language plpgsql stable security definer set search_path='' as $$
declare
  headers jsonb := nullif(current_setting('request.headers',true),'')::jsonb;
  term text := enexia_private.fold_title(p_query);
begin
  if p_query is null or length(p_query) not between 2 and 96 or length(term)<2
    or headers->>'x-enexia-discovery' is null or not exists (
      select 1 from enexia_private.discovery_keys k
      join public.organization_memberships m on m.org_id=k.org_id and m.user_id=p_user
      where k.provider_id=p_provider and k.workspace_id=p_workspace and btrim(m.role::text)<>''
        and k.key_hash=sha256(convert_to(headers->>'x-enexia-discovery','UTF8'))
    ) then raise exception 'Search unavailable' using errcode='42501'; end if;
  return query
    select t.id,n.payload->>'title',n.payload->>'noteType'
    from enexia_private.discovery_titles t
    join public.knowledge_notes n on n.user_id=t.user_id and n.id=t.note_id
    where t.workspace_id=p_workspace and t.user_id=p_user
      and t.revision=sha256(convert_to(n.payload::text,'UTF8'))
      and strpos(enexia_private.fold_title((n.payload->>'title') || ' ' || (n.payload->>'noteType')),term)>0
    order by (enexia_private.fold_title(n.payload->>'title')=term) desc,
      (strpos(enexia_private.fold_title(n.payload->>'title'),term)=1) desc,
      enexia_private.fold_title(n.payload->>'title'),t.id limit 5;
end;
$$;
revoke all on function public.enexia_discover(uuid,uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.enexia_discover(uuid,uuid,uuid,text) to anon;
notify pgrst,'reload schema';
commit;
