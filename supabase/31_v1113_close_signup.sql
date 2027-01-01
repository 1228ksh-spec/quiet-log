-- Quiet Log v1.1.13 · 31) 신규 회원가입 마감 (7명 전원 가입 완료)
-- 목적: 신규 profiles 생성 / 초대코드 가입을 DB에서 차단하고, 기존 7명의 로그인·세션·데이터는 그대로 둔다.
-- 주의: workspace_settings.invite_code 는 달력 피드(get_calendar_feed · api/calendar.ics)의 키로도 쓰이므로
--       값을 바꾸거나 비우지 않는다(구글 캘린더 구독·절전 방지 핑이 깨짐). 대신 signup_open 플래그로 가입만 닫는다.
-- 다시 가입을 열려면: update workspace_settings set signup_open = true where id = 1;  (초대코드 검증 로직은 join_workspace 안에 그대로 남아 있음)

alter table public.workspace_settings
  add column if not exists signup_open boolean not null default false;

update public.workspace_settings set signup_open = false where id = 1;

-- join_workspace: 기존 멤버는 ok 만 돌려주고(새 행 없음), 새 멤버는 signup_open=false 이면 'closed' 로 거절.
create or replace function public.join_workspace(p_invite text, p_name text, p_birthday text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_code text; v_open boolean;
begin
  if auth.uid() is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  if exists(select 1 from public.profiles where id = auth.uid()) then return jsonb_build_object('ok', true); end if;
  select coalesce(signup_open, false) into v_open from public.workspace_settings where id = 1;
  if not coalesce(v_open, false) then return jsonb_build_object('ok', false, 'error', 'closed'); end if;
  select invite_code into v_code from public.workspace_settings where id = 1;
  if v_code is null or upper(trim(coalesce(p_invite,''))) <> upper(trim(v_code)) then
    return jsonb_build_object('ok', false, 'error', 'invite');
  end if;
  insert into public.profiles (id, name, birthday_mmdd)
  values (auth.uid(), coalesce(nullif(trim(coalesce(p_name,'')),''), U&'\BA64\BC84'), nullif(trim(coalesce(p_birthday,'')),''));
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.join_workspace(text, text, text) to authenticated;

-- 이중 방어: 가입이 닫혀 있으면 profiles INSERT 자체를 관리자(또는 서버/대시보드) 외에는 막는 트리거
create or replace function public.guard_profiles_insert()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_admin()
     and not exists(select 1 from public.workspace_settings where id = 1 and signup_open) then
    raise exception 'signup closed' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists trg_profiles_guard_insert on public.profiles;
create trigger trg_profiles_guard_insert before insert on public.profiles
for each row execute function public.guard_profiles_insert();
revoke all on function public.guard_profiles_insert() from public, anon, authenticated;

-- 클라이언트 INSERT 권한 회수 (현재도 정책·권한상 불가하지만 명시적으로 닫아 둔다)
revoke insert on public.profiles from anon, authenticated;

notify pgrst, 'reload schema';
