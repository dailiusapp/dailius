begin;
set local timezone='UTC';
insert into auth.users(id,email) values ('00000000-0000-0000-0000-000000000007','seven@example.test');
grant usage on schema auth,public to authenticated;
grant select,insert,update,delete on all tables in schema public to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000007',true);
do $$
declare
  plan uuid;
  act uuid;
  occurrence uuid;
  t timestamptz := current_date + time '17:00';
begin
  insert into public.weekly_plans(user_id,week_start) values(auth.uid(),date_trunc('week',current_date)) returning id into plan;
  insert into public.activities(user_id,name,flexible) values(auth.uid(),'Sample run',true) returning id into act;
  insert into public.scheduled_blocks(weekly_plan_id,activity_id,scheduled_date,start_time,end_time,rationale)
    values(plan,act,current_date,'17:00','17:30','sample') returning id into occurrence;
  begin
    perform public.confirm_unavailability(plan,'Work late',t,t+interval '2 hours','UTC',array[occurrence],
      jsonb_build_array(jsonb_build_object('activity_id',act,'scheduled_date',current_date,
        'start_time','13:00','end_time','13:30','rationale',null)));
    raise exception 'Expected rejection';
  exception when not_null_violation then null;
  end;
  if exists(select from public.commitments) or not exists(select from public.scheduled_blocks where id=occurrence) then
    raise exception 'Failed confirmation partially committed';
  end if;
  perform public.confirm_unavailability(plan,'Work late',t,t+interval '2 hours','UTC',array[occurrence],'[]');
  if not exists(select from public.commitments where source='Unavailability' and start_time=t)
    or exists(select from public.scheduled_blocks where id=occurrence) then raise exception 'Skip or interval missing'; end if;
end;
$$;
rollback;
