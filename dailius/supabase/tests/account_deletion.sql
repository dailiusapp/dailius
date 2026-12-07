-- Disposable auth users only. Inspect every current public table's cascade path.
begin;
do $$
declare missing text[];
begin
  with recursive owned(rel) as (
    values ('auth.users'::regclass::oid)
    union select fk.conrelid from pg_constraint fk join owned o on fk.confrelid=o.rel
      where fk.contype='f' and fk.confdeltype='c'
  )
  select array_agg(t.tablename) into missing from pg_tables t where t.schemaname='public'
    and t.tablename<>'waitlist_signups' and to_regclass(format('public.%I',t.tablename)) not in(select rel from owned);
  if missing is not null then raise exception 'Missing cascade for %',missing; end if;
end;
$$;
insert into auth.users(id,email) values ('00000000-0000-0000-0000-000000000011','owner@example.test'),
 ('00000000-0000-0000-0000-000000000012','other@example.test');
insert into public.waitlist_signups(email) values('owner@example.test');
insert into public.ai_planning_events(user_id,request_id,trigger,attempt_number,model,result)
 select id,gen_random_uuid(),'MISSED_ACTIVITY',1,'fixture','VALID' from auth.users;
delete from auth.users where id='00000000-0000-0000-0000-000000000011';
do $$ begin
 if exists(select from public.profiles where email='owner@example.test')
 or exists(select from public.ai_planning_events where user_id='00000000-0000-0000-0000-000000000011')
 or not exists(select from public.profiles where email='other@example.test')
 or not exists(select from public.ai_planning_events where user_id='00000000-0000-0000-0000-000000000012')
 or not exists(select from public.waitlist_signups where email='owner@example.test')
 then raise exception 'Account deletion isolation failed'; end if;
end; $$;
insert into public.google_calendar_connections(user_id,access_token,refresh_token,token_expires_at)
values('00000000-0000-0000-0000-000000000012','disposable','disposable',now());
do $$ begin
  begin
    delete from auth.users where id='00000000-0000-0000-0000-000000000012';
  exception when raise_exception then
    if sqlerrm <> 'Connected calendar requires separate handling' then raise; end if;
  end;
  if not exists(select from auth.users where id='00000000-0000-0000-0000-000000000012')
     or not exists(select from public.google_calendar_connections where user_id='00000000-0000-0000-0000-000000000012')
     then raise exception 'Connected user or grant was removed'; end if;
end; $$;
grant usage on schema auth, public to authenticated;
grant select,delete on public.google_calendar_connections to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000012',true);
do $$ begin
  if public.clear_revoked_calendar_connection('superseded-fixture') then
    raise exception 'Replacement grant removed';
  end if;
  if not public.clear_revoked_calendar_connection('disposable') then
    raise exception 'Confirmed fixture grant not cleared';
  end if;
end; $$;
reset role;
delete from auth.users where id='00000000-0000-0000-0000-000000000012';
rollback;
