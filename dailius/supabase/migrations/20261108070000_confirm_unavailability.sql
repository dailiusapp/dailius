alter table public.ai_planning_events drop constraint ai_planning_events_trigger_check;
alter table public.ai_planning_events add constraint ai_planning_events_trigger_check check
  (trigger in ('MISSED_ACTIVITY','FUTURE_MOVE','PRIORITY_CHANGE','COMMITMENT_MOVE','UNAVAILABILITY'));

alter table public.commitments drop constraint commitments_source_check;
alter table public.commitments add constraint commitments_source_check
  check (source in ('Manual','Google Calendar','Apple Calendar','Outlook','Unavailability'));
create unique index commitments_unique_unavailable_interval on public.commitments(user_id,start_time,end_time)
  where source = 'Unavailability';

create function public.confirm_unavailability(p_plan_id uuid, p_title text, p_start timestamptz,
  p_end timestamptz, p_timezone text, p_removed uuid[], p_new jsonb) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  monday date;
  tz text;
  removed uuid;
  placement jsonb;
  starts timestamptz;
  ends timestamptz;
begin
  select coalesce(p.timezone,'UTC') into strict tz from public.profiles p where p.id = owner_id;
  select week_start into strict monday from public.weekly_plans
    where id = p_plan_id and user_id = owner_id and status = 'active' for update;
  if p_timezone is distinct from tz or p_title is null or p_title not in ('Vacation','Work late')
    or p_start is null or p_end is null or p_start >= p_end
    or (p_start at time zone tz)::date < (now() at time zone tz)::date
    or date_trunc('week', now() at time zone tz)::date <> monday
    or p_end > ((monday + 7)::timestamp at time zone tz) then
    raise exception 'Interval outside active plan' using errcode = '22023';
  end if;
  foreach removed in array p_removed loop
    perform 1 from public.scheduled_blocks b join public.activities a on a.id=b.activity_id
      where b.id=removed and b.weekly_plan_id=p_plan_id and b.status='scheduled' and not b.locked
        and a.user_id=owner_id and a.flexible and a.fixed_start_time is null
        and coalesce(b.start_instant,(b.scheduled_date+b.start_time) at time zone tz) < p_end
        and coalesce(b.end_instant,(b.scheduled_date+b.end_time) at time zone tz) > p_start
      for update of b;
    if not found then raise exception 'Occurrence changed' using errcode = 'P0002'; end if;
  end loop;
  for placement in select value from jsonb_array_elements(p_new) loop
    starts := coalesce((placement->>'start_instant')::timestamptz,
      ((placement->>'scheduled_date')::date + (placement->>'start_time')::time) at time zone tz);
    ends := coalesce((placement->>'end_instant')::timestamptz,
      ((placement->>'scheduled_date')::date + (placement->>'end_time')::time) at time zone tz);
    if starts is null or ends is null or starts >= ends or starts < (monday::timestamp at time zone tz)
      or ends > ((monday + 7)::timestamp at time zone tz) or (starts < p_end and ends > p_start)
      or not exists (select from public.scheduled_blocks b where b.id=any(p_removed)
        and b.activity_id=(placement->>'activity_id')::uuid)
      or exists (select from public.commitments c where c.user_id=owner_id
        and c.start_time < ends and c.end_time > starts) then
      raise exception 'Placement changed' using errcode = 'P0002';
    end if;
  end loop;
  insert into public.commitments(user_id,title,start_time,end_time,timezone,source)
    values(owner_id,p_title,p_start,p_end,tz,'Unavailability');
  perform public.confirm_replan(p_plan_id,'[]'::jsonb,p_new,'[]'::jsonb,p_removed);
end;
$$;
revoke all on function public.confirm_unavailability(uuid,text,timestamptz,timestamptz,text,uuid[],jsonb) from public,anon;
grant execute on function public.confirm_unavailability(uuid,text,timestamptz,timestamptz,text,uuid[],jsonb) to authenticated;
