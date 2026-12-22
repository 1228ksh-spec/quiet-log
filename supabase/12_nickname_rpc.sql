-- Allow admin to update any member's nickname safely via SECURITY DEFINER RPC
create or replace function public.set_member_nickname(target_id uuid, new_nickname text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.profiles where id = auth.uid() and role = 'admin'
  ) then
    raise exception 'admin only';
  end if;
  update public.profiles
     set nickname = coalesce(trim(new_nickname), '')
   where id = target_id;
end;
$$;

grant execute on function public.set_member_nickname(uuid, text) to authenticated;
grant select (nickname) on public.profiles to authenticated;
notify pgrst, 'reload schema';
