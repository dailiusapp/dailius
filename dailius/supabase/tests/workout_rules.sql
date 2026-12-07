begin;
insert into auth.users(id,email) values('00000000-0000-0000-0000-000000000009','nine@example.test');
grant usage on schema public,auth to authenticated;
grant select,insert,update,delete on all tables in schema public to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000009',true);
do $$
declare
  plan uuid; act uuid; intervals jsonb;
begin
  perform public.complete_onboarding('{"goals":[],"activities":[{"name":"Hill repeats","preferredDays":[],"flexible":true,"workoutKind":"hard"}],"availability":{},"preferences":{"protectedTimes":["Personal Time"],"recoveryHours":36}}');
  select id into strict act from public.activities where workout_kind='hard';
  if not exists(select from public.scheduling_constraints where type='recovery_hours' and value='36')
    or not exists(select from public.scheduling_constraints where type='protected_time' and value='Personal Time')
    then raise exception 'Onboarding rules were lost'; end if;
  perform public.save_planning_rules(array['{"label":"Personal Time","days":["Sun"],"start":"21:30","end":"06:30"}'],24);
  if (select count(*) from public.scheduling_constraints where type='protected_time' and value::jsonb->>'start'='21:30')<>1 then
    raise exception 'Window update failed'; end if;
  insert into public.weekly_plans(user_id,week_start) values(auth.uid(),'2026-03-02') returning id into plan;
  insert into public.scheduled_blocks(weekly_plan_id,activity_id,scheduled_date,start_time,end_time,rationale,start_instant,end_instant)
    values(plan,act,'2026-03-08','19:00','19:30','sample','2026-03-08T23:00Z','2026-03-08T23:30Z');
  intervals:=public.adjacent_hard_workouts('2026-03-09',24,'America/New_York');
  if jsonb_array_length(intervals)<>1 or (intervals->0->>'end')::numeric<>extract(epoch from timestamptz '2026-03-08T23:30Z')*1000 then
    raise exception 'Adjacent workout missing or incorrect'; end if;
  update public.scheduled_blocks set status='missed' where weekly_plan_id=plan;
  if public.adjacent_hard_workouts('2026-03-09',24,'America/New_York')<>'[]'::jsonb then raise exception 'Missed workout counted'; end if;
end;
$$;
rollback;
