-- Quiet Log · 24) 생일(birthday_mmdd) 최초 1회 입력 후 관리자 전용 잠금 (Option 2 anti-exploit)
-- 규칙
--   · profiles.birthday_mmdd 가 비어 있을 때(NULL/공백)만 본인이 최초 1회 입력할 수 있다.
--   · 한 번 값이 저장된 뒤에는 본인(비관리자)의 변경·삭제(NULL로 비우기)를 DB 트리거가 차단한다.
--   · 관리자(public.is_admin()) 와 인증 컨텍스트가 없는 서버/대시보드 요청(auth.uid() IS NULL, 서비스 롤·SQL 편집기)은 허용.
--   · join_workspace() 재호출로 생일을 바꾸는 우회도 같은 트리거를 거치므로 함께 막힌다.

create or replace function public.guard_birthday_mmdd()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- 이미 (공백이 아닌) 값이 저장돼 있고, 이번 UPDATE가 그 값을 바꾸려 할 때만 검사
  if nullif(btrim(old.birthday_mmdd), '') is not null
     and new.birthday_mmdd is distinct from old.birthday_mmdd
     and auth.uid() is not null
     and not public.is_admin() then
    raise exception '생일 변경은 관리자만 가능합니다.' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_profiles_guard_birthday_mmdd on public.profiles;
create trigger trg_profiles_guard_birthday_mmdd
before update of birthday_mmdd on public.profiles
for each row
execute function public.guard_birthday_mmdd();

-- 트리거 함수는 직접 호출할 필요가 없으므로 실행 권한을 회수한다(REST RPC 노출 방지).
revoke all on function public.guard_birthday_mmdd() from public, anon, authenticated;

notify pgrst, 'reload schema';
