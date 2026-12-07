-- The generated plan itself is the receipt, including after it is archived.
alter table public.weekly_plans
  add column generation_request_id uuid,
  add column generation_blocks_placed integer check (generation_blocks_placed >= 0),
  add constraint generation_receipt_complete check (
    (generation_request_id is null) = (generation_blocks_placed is null)
  );
create unique index weekly_plan_generation_request
  on public.weekly_plans (user_id, week_start, generation_request_id)
  where generation_request_id is not null;

-- Preserve the five-argument RPC for older clients during rollout.
create function public.replace_weekly_plan(
  p_week_start date, p_expected_plan_id uuid, p_locked_block_ids uuid[],
  p_warnings jsonb, p_blocks jsonb, p_request_id uuid
) returns table (plan_id uuid, blocks_placed integer)
language plpgsql security invoker set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
begin
  if owner_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_request_id is null or p_week_start is null then
    raise exception 'Generation request and week required' using errcode = '22023';
  end if;
  -- Share the original lock with older callers. Check for replay AFTER waiting
  -- and BEFORE the stale-base check: another session may just have succeeded.
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text || ':plan:' || p_week_start::text, 0));
  select p.id, p.generation_blocks_placed into plan_id, blocks_placed
    from public.weekly_plans p
    where p.user_id = owner_id and p.week_start = p_week_start and p.generation_request_id = p_request_id;
  if not found then
    plan_id := public.replace_weekly_plan(p_week_start, p_expected_plan_id, p_locked_block_ids, p_warnings, p_blocks);
    blocks_placed := cardinality(p_locked_block_ids) + jsonb_array_length(p_blocks);
    update public.weekly_plans p
      set generation_request_id = p_request_id, generation_blocks_placed = blocks_placed
      where p.id = plan_id and p.user_id = owner_id;
  end if;
  return next;
end;
$$;
revoke all on function public.replace_weekly_plan(date,uuid,uuid[],jsonb,jsonb,uuid) from public, anon;
grant execute on function public.replace_weekly_plan(date,uuid,uuid[],jsonb,jsonb,uuid) to authenticated;
