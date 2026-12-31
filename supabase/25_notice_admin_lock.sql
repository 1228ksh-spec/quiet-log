-- Quiet Log · 25) 공지사항(board_posts.tag = '공지') 관리자 전용 잠금 트리거
-- 규칙
--   · tag = '공지' 인 글의 INSERT / UPDATE(공지→일반 태그 변경·내용 수정 포함) / DELETE 는 관리자만 가능.
--   · auth.uid() IS NULL (서비스 롤 · 대시보드 SQL 마이그레이션) 은 허용.
--   · 일반 글(tag 이 '공지' 가 아닌 글)에는 영향 없음.
--   · 실제 컬럼명 확인: board_posts.tag (text). 'category' 컬럼은 없다.
--   · 주의: app.js 의 자동 공지(ensureRaidRevealNotice / ensureArcanaRevealNotice)는
--           author_id: '' 로 클라이언트 upsert 를 시도하지만, 기존 RLS(board_insert: is_member() AND author_id = auth.uid())와
--           author_id uuid 타입 때문에 이미 성공할 수 없는 경로다(이 트리거가 새로 막는 동작 없음).

create or replace function public.guard_board_notice_admin()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- 인증 컨텍스트가 없으면(서비스 롤·SQL 편집기·마이그레이션) 허용
  if auth.uid() is null then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    if old.tag is not distinct from '공지' and not public.is_admin() then
      raise exception '공지는 관리자만 삭제할 수 있습니다.' using errcode = '42501';
    end if;
    return old;
  end if;

  -- INSERT / UPDATE: 새 값이 공지이거나 기존 값이 공지면 관리자만
  if (new.tag is not distinct from '공지' or (tg_op = 'UPDATE' and old.tag is not distinct from '공지'))
     and not public.is_admin() then
    if tg_op = 'UPDATE' then
      raise exception '공지는 관리자만 수정할 수 있습니다.' using errcode = '42501';
    else
      raise exception '공지는 관리자만 작성할 수 있습니다.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_board_posts_guard_notice_admin on public.board_posts;
create trigger trg_board_posts_guard_notice_admin
before insert or update or delete on public.board_posts
for each row
execute function public.guard_board_notice_admin();

-- 트리거 함수는 직접 호출할 필요가 없으므로 실행 권한을 회수한다(REST RPC 노출 방지).
revoke all on function public.guard_board_notice_admin() from public, anon, authenticated;

notify pgrst, 'reload schema';
