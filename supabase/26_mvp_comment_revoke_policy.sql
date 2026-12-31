-- Quiet Log v1.0.0 · 26) mvp_points_log — 댓글 삭제 시 해당 댓글 MVP +2P 원장 행 회수(삭제) 허용
-- 추가형(ADD ONLY): 기존 정책·권한 변경 없이 DELETE 경로 하나만 연다.
-- 19번에서 원장은 append-only(select, insert 만 grant)였다. 댓글을 지웠는데 +2P가 남는 문제 때문에
-- "댓글 삭제 회수"에 한해서만 아래 조건의 행을 authenticated 가 지울 수 있게 한다.
--   · kind = 'comment' 인 행만 (login·achievement·badge·easter_egg·post 등 다른 종류는 여전히 삭제 불가)
--   · 본인 행(user_id = auth.uid()) 또는 관리자(public.is_admin())
--   · ref = '<kind>:<itemId>:<comment.createdAt>' — 앱의 mvpRevokeCommentPoint() 가 댓글 삭제 직후 1행만 지운다.
-- service_role 은 기존과 같이 모든 행 삭제 가능.

drop policy if exists mvp_points_delete_comment on public.mvp_points_log;
create policy mvp_points_delete_comment on public.mvp_points_log for delete to authenticated
  using (kind = 'comment' and (user_id = auth.uid() or public.is_admin()));

grant delete on public.mvp_points_log to authenticated;

notify pgrst, 'reload schema';
