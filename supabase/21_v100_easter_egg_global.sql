-- Quiet Log v1.0.0 · 21) easter_egg_global — 성흔 전역 상태(최초 발현 · 비밀의 문) 2행 저장소
-- id = 'arcana_state' | 'secret_door', 실제 필드는 data jsonb 안에 들어간다.
create table if not exists public.easter_egg_global (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
-- arcana_state: { revealed bool, first_user_id text, first_user_name text, revealed_at bigint }
-- secret_door : { unlocked, opener_id, opened_at, jangheung_cleared, jangheung_by, jangheung_at,
--                 hongje_cleared, hongje_by, hongje_at, cleared, cleared_at, closed,
--                 notices:[{id,at,seen_by[],…}] }
alter table public.easter_egg_global enable row level security;

drop policy if exists ee_global_select on public.easter_egg_global;
create policy ee_global_select on public.easter_egg_global for select to authenticated
  using (public.is_member());
drop policy if exists ee_global_insert on public.easter_egg_global;
create policy ee_global_insert on public.easter_egg_global for insert to authenticated
  with check (public.is_member());
drop policy if exists ee_global_update on public.easter_egg_global;
create policy ee_global_update on public.easter_egg_global for update to authenticated
  using (public.is_member()) with check (public.is_member());

grant select, insert, update on public.easter_egg_global to authenticated;
grant all on public.easter_egg_global to service_role;

notify pgrst, 'reload schema';
