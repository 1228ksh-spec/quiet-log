-- Quiet Log v1.0.0 · 20) mvp_history — 월별 MVP 선정 스냅샷(예약 스크립트가 기록, 앱이 읽어 왕관·한 줄 공지 표시)
create table if not exists public.mvp_history (
  id text primary key,                          -- 'YYYY-MM'
  month text not null,
  totals jsonb not null default '{}'::jsonb,    -- { uid: points }
  winners jsonb not null default '[]'::jsonb,   -- [ uid | {id,name,score} ] (앱은 둘 다 판독)
  selected_at bigint,
  reset_at bigint                               -- 이 달의 MVP 점수 잔액 계산 기준(이후 created_at만 잔액)
);
alter table public.mvp_history enable row level security;

drop policy if exists mvp_history_select on public.mvp_history;
create policy mvp_history_select on public.mvp_history for select to authenticated
  using (public.is_member());

-- 쓰기(선정·초기화 스냅샷)는 예약(service_role) 또는 관리자만
drop policy if exists mvp_history_admin_write on public.mvp_history;
create policy mvp_history_admin_write on public.mvp_history for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

grant select, insert, update on public.mvp_history to authenticated;
grant all on public.mvp_history to service_role;

notify pgrst, 'reload schema';
