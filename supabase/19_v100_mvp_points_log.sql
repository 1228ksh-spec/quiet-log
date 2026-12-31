-- Quiet Log v1.0.0 · 19) mvp_points_log — 월간 MVP 점수 원장(append-only)
-- id = 'mvp:{uid}:{kind}:{ref}' 로 중복 지급 방지(PK), 하트 토글 같은 변동분은 ':ts:rand' 꼬리.
create table if not exists public.mvp_points_log (
  id text primary key,
  month text not null,                          -- 'YYYY-MM' (KST)
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null,                           -- login|post|comment|meetup_rsvp|trip_rating|achievement|badge|easter_egg|birthday_dm|bucket_heart|board_poll_vote
  ref text not null default '',
  points integer not null,
  note text not null default '',
  created_at bigint not null default (extract(epoch from now())*1000)::bigint
);
create index if not exists mvp_points_month_user_idx on public.mvp_points_log (month, user_id);
create index if not exists mvp_points_user_kind_ref_idx on public.mvp_points_log (user_id, kind, ref);
alter table public.mvp_points_log enable row level security;

drop policy if exists mvp_points_select on public.mvp_points_log;
create policy mvp_points_select on public.mvp_points_log for select to authenticated
  using (public.is_member());

-- 앱은 다른 멤버의 업적·뱃지 변화도 원장에 적립한다(친구 그룹 폐쇄 공간 · 중복은 PK로 차단).
drop policy if exists mvp_points_insert on public.mvp_points_log;
create policy mvp_points_insert on public.mvp_points_log for insert to authenticated
  with check (public.is_member());

-- 원장은 append-only (update/delete grant 없음)
grant select, insert on public.mvp_points_log to authenticated;
grant all on public.mvp_points_log to service_role;

notify pgrst, 'reload schema';
