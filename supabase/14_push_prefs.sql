-- 14_push_prefs.sql
-- v197: 알림 3종 개별 ON/OFF 설정 (멘션 · 새 글 · 일반 댓글)
-- public.push_subscriptions 한 행은 기기 1대의 구독이다. 설정은 user_id 기준으로
-- 그 사용자의 모든 기기 행에 같이 저장/적용된다. 기본값은 모두 true(켜짐).
-- 재실행해도 안전(idempotent)하도록 add column if not exists 사용.

alter table public.push_subscriptions
  add column if not exists notify_mention boolean not null default true,
  add column if not exists notify_new_post boolean not null default true,
  add column if not exists notify_comment boolean not null default true;

-- RLS: 08_push_and_alerts.sql 의 push_sub_own_all (for all to authenticated, auth.uid() = user_id) 과
-- 테이블 grant(select, insert, update, delete to authenticated)가 이미 있어
-- 로그인한 사용자가 자기 행의 새 컬럼을 update 할 수 있다. (추가 grant 불필요)
-- api/push.js 는 SUPABASE_SERVICE_ROLE_KEY 로 읽는다.
