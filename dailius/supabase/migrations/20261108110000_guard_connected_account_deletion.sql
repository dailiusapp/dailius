-- Interim guard for the disconnected-account implementation. Enforce the
-- check during Auth deletion as a connection can change after the UI check.
create function public.guard_connected_account_deletion() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if exists(select 1 from public.google_calendar_connections where user_id=old.id) then
    raise exception 'Connected calendar requires separate handling';
  end if;
  return old;
end;
$$;
revoke all on function public.guard_connected_account_deletion() from public;
create trigger guard_connected_account_deletion before delete on auth.users
  for each row execute function public.guard_connected_account_deletion();
