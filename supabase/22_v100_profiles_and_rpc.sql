-- Quiet Log v1.0.0 · 22) profiles 신규 컬럼 18개 + set_member_badges RPC
-- 추가형(ADD ONLY): 기존 컬럼·행·created_at 변경 0.
alter table public.profiles
  add column if not exists show_birthday boolean not null default true,
  add column if not exists phone text,
  add column if not exists email text,
  add column if not exists badges jsonb not null default '[]'::jsonb,               -- [{id,text,tier,wins?}]
  add column if not exists featured_badge_id text,                                   -- 댓글 이름표 전용 1개
  add column if not exists showcase_badge_ids jsonb not null default '[]'::jsonb,    -- 프로필 뱃지 최대 4
  add column if not exists achievements jsonb not null default '{}'::jsonb,          -- {id:{tier,unlocked_at}}
  add column if not exists achievements_revoked jsonb not null default '{}'::jsonb,  -- {id:ts}
  add column if not exists featured_achievements jsonb not null default '[]'::jsonb, -- 대표 트로피 최대 4
  add column if not exists easter_eggs jsonb not null default '[]'::jsonb,           -- [1..102]
  add column if not exists easter_egg_progress jsonb not null default '{}'::jsonb,   -- 진행도 + pending_season_eggs
  add column if not exists last_login_date text,                                     -- 'YYYY-MM-DD'
  add column if not exists attendance_days integer not null default 0,
  add column if not exists current_streak integer not null default 0,
  add column if not exists streak integer not null default 0,
  add column if not exists max_streak integer not null default 0,
  add column if not exists night_days integer not null default 0,
  add column if not exists last_night_date text;

grant update (show_birthday, phone, email, badges, featured_badge_id, showcase_badge_ids,
              achievements, achievements_revoked, featured_achievements,
              easter_eggs, easter_egg_progress,
              last_login_date, attendance_days, current_streak, streak, max_streak, night_days, last_night_date)
  on public.profiles to authenticated;
-- 기존 grants 유지: update(name, birthday_mmdd, color) [07], update(avatar_url) [17], select(nickname) [12]
-- role · pending_alert 는 grant 대상 아님(RPC/기존 정책 유지).

-- 관리자 전용: 멤버 뱃지 목록 저장 (tier 8등급 · text 1~40자 · wins 양의 정수만 유지)
create or replace function public.set_member_badges(target_id uuid, new_badges jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  arr jsonb := coalesce(new_badges, '[]'::jsonb);
  clean jsonb := '[]'::jsonb;
  b jsonb; tier text; txt text; item jsonb; i int;
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role = 'admin') then
    raise exception 'admin only';
  end if;
  if jsonb_typeof(arr) <> 'array' then raise exception 'invalid badges'; end if;
  for b in select value from jsonb_array_elements(arr) loop
    tier := coalesce(b->>'tier', '');
    txt := btrim(coalesce(b->>'text', ''));
    if tier not in ('bronze','silver','gold','platinum','diamond','master','grandmaster','champion') or txt = '' then
      raise exception 'invalid badge';
    end if;
    item := jsonb_build_object(
      'id', coalesce(nullif(b->>'id', ''), 'bd-' || substr(md5(random()::text), 1, 8)),
      'text', left(txt, 40),
      'tier', tier
    );
    if (b ? 'wins') and (b->>'wins') ~ '^[0-9]+$' and (b->>'wins')::int > 0 then
      item := item || jsonb_build_object('wins', (b->>'wins')::int);
    end if;
    clean := clean || jsonb_build_array(item);
  end loop;
  update public.profiles set badges = clean where id = target_id;
end $$;
grant execute on function public.set_member_badges(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';
