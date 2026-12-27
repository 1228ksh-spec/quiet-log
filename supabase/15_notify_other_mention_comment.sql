-- 15_notify_other_mention_comment.sql
-- v199: '💬 일반 댓글 알림' 하위 설정 — '↳ 내 멘션이 아닌 댓글 알림'
-- 다른 멤버를 @멘션한 댓글(내 멘션이 아닌 멘션 댓글)도 일반 댓글 알림으로 받을지 여부.
-- 기본값은 true(켜짐). 재실행해도 안전(idempotent)하도록 add column if not exists 사용.
-- RLS: 08_push_and_alerts.sql 의 push_sub_own_all (for all to authenticated, auth.uid() = user_id) 과
-- 테이블 grant(select, insert, update, delete to authenticated)가 이미 있어 추가 grant 불필요.
-- api/push.js 는 SUPABASE_SERVICE_ROLE_KEY 로 읽는다.

alter table public.push_subscriptions
  add column if not exists notify_other_mention_comment boolean not null default true;

notify pgrst, 'reload schema';
