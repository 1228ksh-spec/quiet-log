-- 09_admin_push_status.sql
-- Admin-only RPC returning user_ids that currently have at least one enabled push subscription
create or replace function public.get_push_enabled_users()
returns uuid[]
language plpgsql
security definer
set search_path = public
as $$
declare
  res uuid[];
begin
  if not exists (
    select 1 from public.profiles where id = auth.uid() and role = 'admin'
  ) then
    raise exception 'admin only';
  end if;
  select coalesce(array_agg(distinct user_id), '{}')
    into res
    from public.push_subscriptions
    where enabled = true;
  return res;
end;
$$;

grant execute on function public.get_push_enabled_users() to authenticated;
