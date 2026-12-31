-- Quiet Log v1.0.0 · 18) badge_awards — 월간/분기 자동 뱃지 수여식 기록 + 관리자 레플리카(수동) 수여 기록
-- 추가형(ADD ONLY): 기존 테이블/데이터 변경 0. 실행 전 백업 권장.
create table if not exists public.badge_awards (
  id text primary key,                          -- 'aw-…' / 'aw-manual-…'
  badge_id text not null default '',
  badge_text text not null,
  tier text not null,                           -- bronze~champion
  winners jsonb not null default '[]'::jsonb,   -- [{id,name}]
  period_label text not null default '',
  source text not null default '',              -- 'manual' = 레플리카(0점)
  created_at bigint not null default (extract(epoch from now())*1000)::bigint
);
create index if not exists badge_awards_created_idx on public.badge_awards (created_at desc);
create index if not exists badge_awards_badge_idx on public.badge_awards (badge_id, created_at desc);
alter table public.badge_awards enable row level security;

drop policy if exists badge_awards_select on public.badge_awards;
create policy badge_awards_select on public.badge_awards for select to authenticated
  using (public.is_member());

-- 수동(레플리카) 기록은 관리자만. 자동 수여/선정·초기화 예약은 service_role(RLS 우회)로 기록.
drop policy if exists badge_awards_admin_write on public.badge_awards;
create policy badge_awards_admin_write on public.badge_awards for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

grant select, insert, update, delete on public.badge_awards to authenticated;
grant all on public.badge_awards to service_role;

notify pgrst, 'reload schema';
