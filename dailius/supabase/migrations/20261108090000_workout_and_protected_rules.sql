alter table public.activities add column workout_kind text
  check (workout_kind in ('non-exercise','exercise','easy','hard'));

create function public.save_planning_rules(p_windows text[], p_hours integer) returns void
language plpgsql security invoker set search_path='' as $$
begin
  perform 1 from public.profiles where id=auth.uid() for update;
  if not found then raise exception 'Profile required'; end if;
  if p_hours is null or p_hours < 0 or p_windows is null then raise exception 'Invalid scheduling rules'; end if;
  delete from public.scheduling_constraints where user_id=auth.uid() and type in ('protected_time','recovery_hours');
  insert into public.scheduling_constraints(user_id,type,value)
    select auth.uid(),'protected_time', label from unnest(p_windows) as w(label);
  if p_hours <> 24 then
    insert into public.scheduling_constraints(user_id,type,value) values(auth.uid(),'recovery_hours',p_hours::text);
  end if;
end;
$$;
revoke all on function public.save_planning_rules(text[],integer) from public,anon;
grant execute on function public.save_planning_rules(text[],integer) to authenticated;

create or replace function public.complete_onboarding(p_data jsonb) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  completed boolean;
  item jsonb;
  goal_id uuid;
  activity_id uuid;
  avail jsonb := p_data->'availability';
  prefs jsonb := p_data->'preferences';
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  select onboarding_completed into completed from public.profiles
    where id = auth.uid() for update;
  if not found then
    raise exception 'Profile missing' using errcode = 'P0002';
  end if;
  -- The profile lock serializes double clicks/retries. Completed onboarding
  -- is a no-op, preserving subsequent user edits and avoiding duplicates.
  if completed then return; end if;
  if jsonb_typeof(p_data->'goals') is distinct from 'array'
    or jsonb_typeof(p_data->'activities') is distinct from 'array'
    or jsonb_typeof(avail) is distinct from 'object'
    or jsonb_typeof(prefs) is distinct from 'object'
    or jsonb_typeof(prefs->'protectedTimes') is distinct from 'array' then
    raise exception 'Invalid onboarding payload' using errcode = '22023';
  end if;
  for item in select value from jsonb_array_elements(p_data->'goals') loop
    insert into public.goals (user_id, title, priority)
      values (auth.uid(), item->>'label', item->>'priority') returning id into goal_id;
    insert into public.activities (user_id, name, default_duration_minutes, preferred_frequency)
      values (auth.uid(), item->>'label', 30, item->>'frequency') returning id into activity_id;
    insert into public.activity_goals values (activity_id, goal_id);
  end loop;
  for item in select value from jsonb_array_elements(p_data->'activities') loop
    insert into public.activities (user_id, name, default_duration_minutes, preferred_days, preferred_time_of_day, flexible, enabled, workout_kind)
      values (auth.uid(), item->>'name', (item->>'durationMinutes')::integer,
        array(select jsonb_array_elements_text(item->'preferredDays')),
        item->>'preferredTimeOfDay', (item->>'flexible')::boolean, true,item->>'workoutKind');
  end loop;
  insert into public.availability (
    user_id, weekday_morning_start, weekday_morning_end, weekday_afternoon_start, weekday_afternoon_end,
    weekday_evening_start, weekday_evening_end, weekend_morning_start, weekend_morning_end,
    weekend_afternoon_start, weekend_afternoon_end, weekend_evening_start, weekend_evening_end,
    max_daily_planning_minutes, updated_at
  ) values (
    auth.uid(), (avail#>>'{weekdayMorning,start}')::time, (avail#>>'{weekdayMorning,end}')::time,
    (avail#>>'{weekdayAfternoon,start}')::time, (avail#>>'{weekdayAfternoon,end}')::time,
    (avail#>>'{weekdayEvening,start}')::time, (avail#>>'{weekdayEvening,end}')::time,
    (avail#>>'{weekendMorning,start}')::time, (avail#>>'{weekendMorning,end}')::time,
    (avail#>>'{weekendAfternoon,start}')::time, (avail#>>'{weekendAfternoon,end}')::time,
    (avail#>>'{weekendEvening,start}')::time, (avail#>>'{weekendEvening,end}')::time,
    (avail->>'maxDailyPlanningMinutes')::integer, now()
  ) on conflict (user_id) do update set
    weekday_morning_start = excluded.weekday_morning_start, weekday_morning_end = excluded.weekday_morning_end,
    weekday_afternoon_start = excluded.weekday_afternoon_start, weekday_afternoon_end = excluded.weekday_afternoon_end,
    weekday_evening_start = excluded.weekday_evening_start, weekday_evening_end = excluded.weekday_evening_end,
    weekend_morning_start = excluded.weekend_morning_start, weekend_morning_end = excluded.weekend_morning_end,
    weekend_afternoon_start = excluded.weekend_afternoon_start, weekend_afternoon_end = excluded.weekend_afternoon_end,
    weekend_evening_start = excluded.weekend_evening_start, weekend_evening_end = excluded.weekend_evening_end,
    max_daily_planning_minutes = excluded.max_daily_planning_minutes, updated_at = excluded.updated_at;
  if nullif(prefs->>'avoidSchedulingAfter', '') is not null then
    insert into public.scheduling_constraints (user_id, type, value)
      values (auth.uid(), 'latest_exercise_time', prefs->>'avoidSchedulingAfter');
  end if;
  perform public.save_planning_rules(array(select case when prefs->'windows' ? label then
      ((prefs->'windows'->label) || jsonb_build_object('label',label))::text else label end
      from jsonb_array_elements_text(prefs->'protectedTimes') as selected(label)),
      coalesce((prefs->>'recoveryHours')::int,24));
  if coalesce((prefs->>'preferredWorkoutLengthMinutes')::integer, 0) <> 0 then
    insert into public.preferences (user_id, type, value)
      values (auth.uid(), 'preferred_workout_length', prefs->>'preferredWorkoutLengthMinutes');
  end if;
  if nullif(prefs->>'planningStyle', '') is not null then
    insert into public.preferences (user_id, type, value)
      values (auth.uid(), 'planning_style', prefs->>'planningStyle');
  end if;
  update public.profiles set onboarding_completed = true where id = auth.uid();
  delete from public.onboarding_progress where user_id = auth.uid();
end;
$$;


-- Only adjacent active plans contribute here. The engine seeds the target
-- week's placements separately so a proposal never conflicts with itself.
create function public.adjacent_hard_workouts(p_week date, p_hours integer, p_timezone text)
returns jsonb language sql stable security invoker set search_path='' as $$
  with bounds as (
    select p_week::timestamp at time zone p_timezone as first,
           (p_week+7)::timestamp at time zone p_timezone as last
  ), intervals as (
    select coalesce(b.start_instant,(b.scheduled_date + b.start_time) at time zone p_timezone) as starts,
           coalesce(b.end_instant,(b.scheduled_date + b.end_time) at time zone p_timezone) as ends
    from public.weekly_plans p join public.scheduled_blocks b on b.weekly_plan_id=p.id
    join public.activities a on a.id=b.activity_id and a.user_id=p.user_id
    where p.user_id=auth.uid() and p.status='active' and p.week_start<>p_week
      and b.status in ('scheduled','completed') and a.workout_kind='hard'
  )
  select coalesce(jsonb_agg(jsonb_build_object('start',extract(epoch from starts)*1000,
                                                'end',extract(epoch from ends)*1000)), '[]'::jsonb)
  from intervals,bounds where ends > first - p_hours * interval '1 hour'
    and starts < last + p_hours * interval '1 hour';
$$;
revoke all on function public.adjacent_hard_workouts(date,integer,text) from public,anon;
grant execute on function public.adjacent_hard_workouts(date,integer,text) to authenticated;
