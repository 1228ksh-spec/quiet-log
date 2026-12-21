-- 관리자 전용 멤버 삭제 RPC: 프로필·읽음 기록·auth.users 계정까지 삭제
create or replace function public.admin_remove_member(p_user_id uuid)
returns jsonb language plpgsql security definer set search_path = public, auth as $$
begin
  if auth.uid() is null or not public.is_admin() then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if p_user_id is null or p_user_id = auth.uid() then
    return jsonb_build_object('ok', false, 'error', 'invalid_target');
  end if;
  delete from public.tab_reads where user_id = p_user_id;
  delete from public.profiles where id = p_user_id;
  delete from auth.users where id = p_user_id;
  return jsonb_build_object('ok', true);
end $$;

grant execute on function public.admin_remove_member(uuid) to authenticated;
