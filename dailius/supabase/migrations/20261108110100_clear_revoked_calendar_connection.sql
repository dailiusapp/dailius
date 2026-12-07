create function public.clear_revoked_calendar_connection(p_refresh_token text)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
  delete from public.google_calendar_connections
    where user_id=auth.uid() and refresh_token=p_refresh_token;
  return found;
end;
$$;
revoke all on function public.clear_revoked_calendar_connection(text) from public,anon;
grant execute on function public.clear_revoked_calendar_connection(text) to authenticated;
