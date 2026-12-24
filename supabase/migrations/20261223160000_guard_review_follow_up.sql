-- Only the signed-in seller's explicit save. Keep the source row locked through the Plan insert.
CREATE FUNCTION public.memoire_create_review_follow_up(p_owner uuid, p_item jsonb, p_guard jsonb)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  cited_id text := p_guard->>'id';
  item_id text := p_item->>'id';
  proposal text := p_item#>>'{reviewProposal,proposalId}';
  ids jsonb := p_item#>'{reviewProposal,sourceRecordIds}';
  saved_id text;
BEGIN
  IF auth.uid() IS NULL OR p_owner IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Workspace unavailable' USING ERRCODE='42501';
  END IF;
  -- Reuse the projection's session/selector validation, including revocation.
  IF EXISTS (SELECT FROM public.memoire_review_plan_status() s WHERE s.proposal_id = proposal) THEN
    RETURN 'duplicate';
  END IF;
  -- Match ReviewPlanDraftPanel's UTF-8 key. Two sessions can both see an empty
  -- projection, so they must contend on the same (user_id, id) primary key.
  IF jsonb_typeof(p_item#>'{reviewProposal,proposalId}') IS DISTINCT FROM 'string'
     OR coalesce(length(proposal),0) NOT BETWEEN 1 AND 300
     OR item_id IS DISTINCT FROM 'review-plan-' || encode(sha256(convert_to(proposal,'UTF8')),'hex')
     OR jsonb_typeof(p_guard->'id') IS DISTINCT FROM 'string'
     OR nullif(btrim(cited_id),'') IS NULL OR ids IS DISTINCT FROM jsonb_build_array(cited_id)
     OR p_item->'done' IS DISTINCT FROM 'false'::jsonb OR p_item ? 'completionRevision'
     OR p_item ? 'completionActivityId' OR p_item->>'source' IS DISTINCT FROM 'user'
     OR coalesce(p_item->'isSample','false') <> 'false'::jsonb
     OR coalesce(p_item->'dismissed','false') <> 'false'::jsonb
     OR coalesce(p_item->'__deleted','false') <> 'false'::jsonb
     OR jsonb_typeof(p_item->'label') IS DISTINCT FROM 'string'
     OR p_item->>'label' !~ '[^[:space:]]'
     OR coalesce(p_item->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
    RAISE EXCEPTION 'Invalid follow-up' USING ERRCODE='22023';
  END IF;
  BEGIN
    IF (p_item->>'date')::date < DATE '2000-01-01' THEN
      RAISE EXCEPTION 'Invalid follow-up date' USING ERRCODE='22023';
    END IF;
  EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
    RAISE EXCEPTION 'Invalid follow-up date' USING ERRCODE='22023';
  END;

  IF p_guard->>'kind' = 'thread' THEN
    PERFORM 1 FROM public.commercial_threads t
    WHERE t.user_id=p_owner AND t.id=cited_id AND t.status IN ('active','waiting')
      AND proposal IN (t.id||':silent', t.id||':no-next', t.id||':money-stuck')
      AND (proposal <> t.id||':money-stuck' OR t.current_money_state NOT IN ('none','paid'))
      AND t.archived_at IS NULL AND t.updated_at=(p_guard->>'version')::timestamptz
      AND t.status=p_guard->>'status' AND t.current_waiting_party=p_guard->>'waiting'
      AND t.current_money_state=p_guard->>'money' AND t.title=p_guard->>'title'
      AND t.account_name=p_item->>'linkedAccountName'
      AND nullif(t.opportunity_id,'') IS NOT DISTINCT FROM nullif(p_item->>'linkedOpportunityId','')
    FOR SHARE;
  ELSIF p_guard->>'kind' = 'quote' THEN
    PERFORM 1 FROM public.quotes q
    JOIN public.opportunities o ON o.user_id = q.user_id AND o.id::text = q.payload->>'opportunityId'
      AND lower(coalesce(o.status,'active'))='active' AND lower(o.stage) NOT IN ('won','lost','paused')
      -- Match rowToOpportunity's fallback. A quote cannot vouch for its own
      -- account when the deal only carries a legacy placeholder.
      AND CASE WHEN lower(btrim(coalesce(o.account_name,''))) IN ('','legacy account','unknown account')
        THEN EXISTS (
          SELECT FROM public.accounts a
          WHERE a.user_id=o.user_id AND a.id=o.account_id
            AND coalesce(nullif(a.account_name,''),a.name)=q.payload->>'accountName'
          FOR SHARE
        )
        ELSE btrim(o.account_name)=q.payload->>'accountName'
      END
    WHERE q.user_id=p_owner AND q.id=cited_id AND proposal=cited_id||':expiring'
      AND coalesce(q.payload->>'id',q.id)=q.id
      AND q.payload->>'status' IN ('Sent','Revised') AND q.payload->>'status'=p_guard->>'status'
      AND q.payload->>'updatedAt'=p_guard->>'version'
      AND q.payload->>'validUntil'=p_guard->>'until' AND q.payload->>'quoteId'=p_guard->>'reference'
      AND q.payload->>'accountName'=p_item->>'linkedAccountName'
      AND nullif(q.payload->>'opportunityId','') IS NOT DISTINCT FROM nullif(p_item->>'linkedOpportunityId','')
      AND coalesce(q.payload->>'__deleted','false')='false'
      AND coalesce(q.payload->>'isSample','false')='false' AND coalesce(q.payload->>'source','')<>'demo'
    FOR SHARE OF q, o;
  ELSE
    RAISE EXCEPTION 'Unknown follow-up source' USING ERRCODE='22023';
  END IF;
  IF NOT FOUND THEN RETURN 'changed'; END IF;
  -- A new promise can invalidate "no next commitment" without editing the thread.
  IF proposal = cited_id||':no-next' AND EXISTS (
    SELECT FROM public.commercial_commitments c
    WHERE c.user_id=p_owner AND c.status='open'
      AND (c.thread_id=cited_id OR c.opportunity_id=nullif(p_item->>'linkedOpportunityId',''))
  ) THEN RETURN 'changed'; END IF;
  INSERT INTO public.plan_items(user_id,id,payload,created_at,updated_at)
    VALUES(p_owner,item_id,p_item,(p_item->>'createdAt')::timestamptz,(p_item->>'updatedAt')::timestamptz)
    ON CONFLICT (user_id,id) DO NOTHING RETURNING id INTO saved_id;
  RETURN CASE WHEN saved_id IS NULL THEN 'duplicate' ELSE 'created' END;
END;
$$;
REVOKE ALL ON FUNCTION public.memoire_create_review_follow_up(uuid,jsonb,jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.memoire_create_review_follow_up(uuid,jsonb,jsonb) TO authenticated;
