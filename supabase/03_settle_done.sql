-- 정산은 단일 체크(정산 완료 여부)만 저장: settle = {"done": bool, "by": string}
alter table public.meetups alter column settle set default '{"done":false}'::jsonb;
alter table public.trips alter column settle set default '{"done":false}'::jsonb;
update public.meetups set settle = '{"done":false}'::jsonb where settle ? 'paid' and not (settle ? 'done');
update public.trips set settle = '{"done":false}'::jsonb where settle ? 'paid' and not (settle ? 'done');

-- 테이블 권한 (authenticated 멤버에게만; RLS가 행 단위로 다시 제한)
-- 신규 Supabase 프로젝트에서 public 테이블에 SELECT/INSERT/UPDATE/DELETE 그랜트가 자동으로 붙지 않아 필요
grant usage on schema public to anon, authenticated;
revoke all on all tables in schema public from anon;
grant select, insert, update, delete on public.meetups, public.trips, public.board_posts, public.bucket_items, public.tab_reads, public.workspace_settings to authenticated;
grant select on public.profiles to authenticated;
revoke update, insert, delete on public.profiles from authenticated;
grant update (name, birthday_mmdd) on public.profiles to authenticated;
