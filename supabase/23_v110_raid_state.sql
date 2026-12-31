-- Quiet Log v1.1.0 · 23) 협동 레이드 공유 저장소 — raid_state(월별 보스) · raid_player_state(유저별) + 원자적 RPC
-- 추가형(ADD ONLY): DROP · RENAME · 기존 테이블 변경 0. 새 테이블 2개 + 새 함수 5개 + RLS 정책.
--
-- [설계]
--   raid_state        : 월별 1행 (id = 'YYYY-MM' KST). 보스 HP·레벨·딜 기록·알림·격파 연대기.
--                       → 직접 INSERT/UPDATE 정책 없음(읽기만). 쓰기는 전부 SECURITY DEFINER RPC 안에서만.
--   raid_player_state : 유저별 1행 (user_id = profiles.id). 포인트·무기·스탯·주문서·퀘스트·알림 읽음.
--                       → 본인 행만 select/insert/update 허용 (RLS: user_id = auth.uid() and is_member()).
--
--   dealing_by   : {"<level>": {"uid": "<uuid>", "dmg": <int>, "at": <epoch ms>}}   레벨별 딜링도르(그 보스 누적 딜 1위)
--   finishing_by : {"<level>": {"uid": "<uuid>", "at": <epoch ms>}}                레벨별 최후의 일격(마지막 타격자)
--   log          : {"clears": [ {level, at, maxHp, dealingBy, lastHitBy, dealingName, lastHitName, damage, participants, allSeven, bossId} ],
--                   "combat": {startedAt, level, entries:[...]},   ← 클라이언트 raid_patch_state 로만 갱신(합집합)
--                   "lastAward": {...}}
--   month_hp_table: {"1":<int>,"2":<int>,"3":<int>, mode, priorKey, K, T, avgE}  이번 달 Lv.1~3 HP 산정 표(서버 권위 · raid_summon_next 가 해당 레벨 HP 를 이 값으로 정한다)
--   raid_player_state.meta : {fails, failCounts, stats, daily, bonus, earnMonthly, earnLog, eventClaims, encounters, milestones}
--
-- [동시성]
--   raid_apply_hit 이 raid_state 행을 SELECT ... FOR UPDATE 로 잠그고, 그 안에서
--   HP 차감(남은 HP 로 상한) · damage_by 합산 · Lv.1→2→3 격파 판정 · 참전 전원 +30P · 최후의 일격 주문서 +1 ·
--   7인 전원 참전 보너스 · 딜링도르/최후의 일격 기록 · 격파 알림 을 하나의 트랜잭션으로 처리한다.
--   친구 5~7명이 동시에 공격해도 증가분이 유실(덮어쓰기)되지 않는다. 두 번째 요청은 잠금 해제 뒤 최신 HP 를 보고 차감한다.
--   격파 뒤 Lv.1→2→3 전환은 raid_summon_next 가 hp<=0 · level+1 조건을 확인한 뒤 행을 잠그고 원자적으로 올린다(먼저 누른 한 명만 반영).
--
-- [날짜 게이트] 2027-01-04 00:00 KST 이전에는 클라이언트가 이 테이블/RPC 를 전혀 호출하지 않는다(app.js raidDbActive()).
-- [MVP 기준선 메모] mvp_baseline 은 지금도 localStorage 기준선이라 서버 공유가 아니다. 후속 후보:
--   mvp_baseline(user_id uuid pk, data jsonb, updated_at timestamptz) + mvpSyncFromProfiles 를 기준선 조회/갱신 RPC 로 치환.
--   (이번 23번 파일 범위에서는 다루지 않는다.)

-- 1) 월별 공유 보스 상태 -------------------------------------------------------------------
create table if not exists public.raid_state (
  id text primary key,                                       -- 'YYYY-MM' (KST 월별 예: '2027-01')
  boss_id text not null default 'leoric',                    -- 'leoric' | 'butcher' | 'kulle'
  level integer not null default 1 check (level between 1 and 3),
  hp bigint not null default 0 check (hp >= 0),
  max_hp bigint not null default 0 check (max_hp >= 0),
  month_hp_table jsonb not null default '{}'::jsonb,         -- {"1":hp,"2":hp,"3":hp, mode, priorKey, K, T, avgE}
  log jsonb not null default '{}'::jsonb,                    -- {clears:[], combat:{startedAt,level,entries:[]}, lastAward:{}}
  alerts jsonb not null default '[]'::jsonb,                 -- [{id,kind,bossId,level,at,text,actor}] 최대 30
  damage_by jsonb not null default '{}'::jsonb,              -- {uid: 현재 보스 누적 피해}
  dealing_by jsonb not null default '{}'::jsonb,             -- {level: {uid,dmg,at}} 딜링도르
  finishing_by jsonb not null default '{}'::jsonb,           -- {level: {uid,at}} 최후의 일격
  participants jsonb not null default '{}'::jsonb,           -- {uid: 첫 참전 epoch ms}
  ended boolean not null default false,                      -- Lv.3 고행 최종 격파 여부
  updated_at timestamptz not null default now()
);

-- 2) 유저별 레이드 상태 ---------------------------------------------------------------------
create table if not exists public.raid_player_state (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  points integer not null default 0 check (points >= 0),     -- 공격 포인트
  weapon_lv integer not null default 0 check (weapon_lv between 0 and 20),
  stat_atk integer not null default 0 check (stat_atk between 0 and 30),     -- S 공격력
  stat_crit integer not null default 0 check (stat_crit between 0 and 15),   -- R 크리 확률
  stat_cdmg integer not null default 0 check (stat_cdmg between 0 and 15),   -- D 크리 데미지
  scrolls integer not null default 0 check (scrolls >= 0),   -- 무기 강화 주문서
  blessed_scrolls integer not null default 0 check (blessed_scrolls >= 0),   -- 축복받은 무기 강화 주문서
  quests jsonb not null default '{}'::jsonb,                 -- {day,week,dPosts,dComments,wPosts,wComments,dVisit,...,c* 수령}
  daily_visit_date text,                                     -- 'YYYY-MM-DD'
  return_bonus_month text,                                   -- 'YYYY-MM'
  alert_seen jsonb not null default '{}'::jsonb,             -- {alertId: seen epoch ms}
  meta jsonb not null default '{}'::jsonb,                   -- {fails,failCounts,stats,daily,bonus,earnMonthly,earnLog,eventClaims,encounters,milestones}
  updated_at timestamptz not null default now()
);

-- 3) RLS ------------------------------------------------------------------------------------
alter table public.raid_state enable row level security;
alter table public.raid_player_state enable row level security;

do $$
begin
  -- raid_state: 멤버 읽기만. 직접 쓰기 정책 없음(RPC SECURITY DEFINER 전용) → 클라이언트가 HP 를 덮어쓸 수 없다.
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'raid_state' and policyname = 'raid_state_select_member') then
    create policy raid_state_select_member on public.raid_state
      for select to authenticated using (public.is_member());
  end if;

  -- raid_player_state: 멤버 읽기 + 본인 행 insert/update 만
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'raid_player_state' and policyname = 'raid_player_select_member') then
    create policy raid_player_select_member on public.raid_player_state
      for select to authenticated using (public.is_member());
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'raid_player_state' and policyname = 'raid_player_insert_self') then
    create policy raid_player_insert_self on public.raid_player_state
      for insert to authenticated with check (user_id = auth.uid() and public.is_member());
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'raid_player_state' and policyname = 'raid_player_update_self') then
    create policy raid_player_update_self on public.raid_player_state
      for update to authenticated using (user_id = auth.uid() and public.is_member())
      with check (user_id = auth.uid() and public.is_member());
  end if;
end $$;

grant select on public.raid_state to authenticated;
grant select, insert, update on public.raid_player_state to authenticated;
grant all on public.raid_state, public.raid_player_state to service_role;

-- 4) raid_state_ensure — 월 행 1회 생성(멱등) + 내 플레이어 행 1회 생성 + 전체 플레이어 상태 반환 --------
create or replace function public.raid_state_ensure(p_id text, p_seed jsonb default '{}'::jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_seed jsonb := coalesce(p_seed, '{}'::jsonb);
  v_row public.raid_state;
  v_points integer;
begin
  if v_uid is null or not public.is_member() then raise exception 'forbidden'; end if;
  if p_id is null or p_id !~ '^[0-9]{4}-[0-9]{2}$' then raise exception 'invalid id'; end if;
  if jsonb_typeof(v_seed) <> 'object' then v_seed := '{}'::jsonb; end if;

  insert into public.raid_state (id, boss_id, level, hp, max_hp, month_hp_table, log)
  values (
    p_id,
    coalesce(nullif(v_seed->>'boss_id', ''), 'leoric'),
    greatest(1, least(3, coalesce((v_seed->>'level')::int, 1))),
    greatest(0, coalesce((v_seed->>'hp')::bigint, 0)),
    greatest(0, coalesce((v_seed->>'max_hp')::bigint, 0)),
    case when jsonb_typeof(v_seed->'month_hp_table') = 'object' then v_seed->'month_hp_table' else '{}'::jsonb end,
    case when jsonb_typeof(v_seed->'log') = 'object' then v_seed->'log' else '{}'::jsonb end
  )
  on conflict (id) do nothing;

  v_points := greatest(0, least(100000, coalesce((v_seed->>'seed_points')::int, 0)));
  insert into public.raid_player_state (user_id, points)
  values (v_uid, v_points)
  on conflict (user_id) do nothing;

  select * into v_row from public.raid_state where id = p_id;

  return jsonb_build_object(
    'ok', true,
    'state', to_jsonb(v_row),
    'player', (select to_jsonb(ps) from public.raid_player_state ps where ps.user_id = v_uid),
    'players', (select coalesce(jsonb_agg(to_jsonb(ps) order by ps.user_id), '[]'::jsonb) from public.raid_player_state ps)
  );
end $$;

-- 5) raid_apply_hit — 공격 1배치 원자 반영 (행 잠금 FOR UPDATE · 동시 공격 안전) ---------------
--    p_dmg  : 이번 배치의 실제 가해 피해 합(크리·더블어택 포함, 클라이언트가 남은 HP 로 상한해 보냄)
--    p_hits : 이번 배치에서 소모한 공격 포인트 수 (= 타격 수, 1~100)
--    p_meta : {"encounters": {"gold_goblin": n, "lucky_goblin": n, "hephasto": n}}
--             황금 고블린 +10P · 행운의 고블린 주문서 +1 · 헤파이스토 축복 주문서 +1 (같은 트랜잭션에서 지급)
create or replace function public.raid_apply_hit(
  p_id text,
  p_dmg bigint,
  p_hits integer default 1,
  p_meta jsonb default '{}'::jsonb
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_now_ms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  v_rs public.raid_state;
  v_ps public.raid_player_state;
  v_meta jsonb := case when jsonb_typeof(coalesce(p_meta, '{}'::jsonb)) = 'object' then coalesce(p_meta, '{}'::jsonb) else '{}'::jsonb end;
  v_hits integer := greatest(1, least(100, coalesce(p_hits, 1)));
  v_dmg_in bigint := greatest(0, least(1000000000, coalesce(p_dmg, 0)));
  v_applied bigint := 0;
  v_damage jsonb;
  v_prev bigint;
  v_participants jsonb;
  v_gold integer := 0;
  v_lucky integer := 0;
  v_heph integer := 0;
  v_lv integer;
  v_dealing_uid text := '';
  v_dealing_dmg bigint := 0;
  v_dealing_name text := '';
  v_my_name text := '';
  v_dealing_short text := '';
  v_last_short text := '';
  v_boss_name text := '';
  v_clear jsonb := null;
  v_alert jsonb := null;
  v_alert_id text := '';
  v_alert_text text := '';
  v_alerts jsonb;
  v_log jsonb;
  v_clears jsonb;
  v_dealing_by jsonb;
  v_finishing_by jsonb;
  v_ended boolean;
  v_seen jsonb;
  v_member_cnt integer := 0;
  v_part_cnt integer := 0;
  v_allseven boolean := false;
begin
  if v_uid is null or not public.is_member() then raise exception 'forbidden'; end if;

  -- 보스 행 잠금: 동시에 들어온 공격은 여기서 직렬화된다.
  select * into v_rs from public.raid_state where id = p_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'no_state');
  end if;

  insert into public.raid_player_state (user_id) values (v_uid) on conflict (user_id) do nothing;
  select * into v_ps from public.raid_player_state where user_id = v_uid for update;

  if coalesce(v_ps.points, 0) < v_hits then
    return jsonb_build_object('ok', false, 'error', 'not_enough_points', 'state', to_jsonb(v_rs), 'player', to_jsonb(v_ps));
  end if;
  if coalesce(v_rs.ended, false) or coalesce(v_rs.hp, 0) <= 0 then
    return jsonb_build_object('ok', false, 'error', 'boss_down', 'state', to_jsonb(v_rs), 'player', to_jsonb(v_ps));
  end if;

  -- ① 피해 반영(남은 HP 상한) · damage_by 합산 · participants
  v_applied := least(v_rs.hp, v_dmg_in);
  v_damage := case when jsonb_typeof(coalesce(v_rs.damage_by, '{}'::jsonb)) = 'object' then v_rs.damage_by else '{}'::jsonb end;
  v_prev := coalesce((v_damage ->> v_uid::text)::bigint, 0);
  v_damage := jsonb_set(v_damage, array[v_uid::text], to_jsonb(v_prev + v_applied), true);
  v_participants := case when jsonb_typeof(coalesce(v_rs.participants, '{}'::jsonb)) = 'object' then v_rs.participants else '{}'::jsonb end;
  if v_applied > 0 and not (v_participants ? v_uid::text) then
    v_participants := jsonb_set(v_participants, array[v_uid::text], to_jsonb(v_now_ms), true);
  end if;

  -- ② 특별 조우 보상(같은 트랜잭션)
  if jsonb_typeof(v_meta->'encounters') = 'object' then
    v_gold := greatest(0, least(100, coalesce((v_meta->'encounters'->>'gold_goblin')::int, 0)));
    v_lucky := greatest(0, least(100, coalesce((v_meta->'encounters'->>'lucky_goblin')::int, 0)));
    v_heph := greatest(0, least(100, coalesce((v_meta->'encounters'->>'hephasto')::int, 0)));
  end if;

  update public.raid_player_state
     set points = coalesce(v_ps.points, 0) - v_hits + (v_gold * 10),
         scrolls = coalesce(v_ps.scrolls, 0) + v_lucky,
         blessed_scrolls = coalesce(v_ps.blessed_scrolls, 0) + v_heph,
         updated_at = now()
   where user_id = v_uid;

  v_alerts := case when jsonb_typeof(coalesce(v_rs.alerts, '[]'::jsonb)) = 'array' then v_rs.alerts else '[]'::jsonb end;
  v_log := case when jsonb_typeof(coalesce(v_rs.log, '{}'::jsonb)) = 'object' then v_rs.log else '{}'::jsonb end;
  v_clears := case when jsonb_typeof(coalesce(v_log->'clears', '[]'::jsonb)) = 'array' then v_log->'clears' else '[]'::jsonb end;
  v_dealing_by := case when jsonb_typeof(coalesce(v_rs.dealing_by, '{}'::jsonb)) = 'object' then v_rs.dealing_by else '{}'::jsonb end;
  v_finishing_by := case when jsonb_typeof(coalesce(v_rs.finishing_by, '{}'::jsonb)) = 'object' then v_rs.finishing_by else '{}'::jsonb end;
  v_ended := coalesce(v_rs.ended, false);
  v_lv := greatest(1, least(3, coalesce(v_rs.level, 1)));

  -- ③ 격파 판정
  if v_rs.hp - v_applied <= 0 then
    -- 딜링도르 = 이번 보스 누적 피해 1위(동점이면 먼저 참전한 사람)
    select d.key, (d.value)::bigint into v_dealing_uid, v_dealing_dmg
      from jsonb_each_text(v_damage) as d(key, value)
     where (d.value)::bigint > 0
     order by (d.value)::bigint desc, coalesce((v_participants ->> d.key)::bigint, 0) asc, d.key asc
     limit 1;
    if v_dealing_uid is null then v_dealing_uid := ''; end if;

    select coalesce(max(name), '') into v_dealing_name from public.profiles where v_dealing_uid <> '' and id::text = v_dealing_uid;
    select coalesce(max(name), '') into v_my_name from public.profiles where id = v_uid;
    v_dealing_short := case when v_dealing_name ~ '^[가-힣]{3,4}$' then right(v_dealing_name, 2) when v_dealing_name = '' then '-' else v_dealing_name end;
    v_last_short := case when v_my_name ~ '^[가-힣]{3,4}$' then right(v_my_name, 2) when v_my_name = '' then '-' else v_my_name end;
    v_boss_name := case coalesce(v_rs.boss_id, 'leoric')
                     when 'leoric' then '레오릭' when 'butcher' then '도살자' when 'kulle' then '졸툰 쿨레'
                     else coalesce(v_rs.boss_id, '보스') end;

    -- 참전자 전원 행 보장 + 참전 보상 +30P (레벨 격파마다 · 이번 보스에서 피해 1 이상 입힌 전원)
    insert into public.raid_player_state (user_id)
    select p.id from public.profiles p
     where coalesce((v_damage ->> p.id::text)::bigint, 0) > 0
    on conflict (user_id) do nothing;

    update public.raid_player_state
       set points = points + 30, updated_at = now()
     where user_id in (select p.id from public.profiles p where coalesce((v_damage ->> p.id::text)::bigint, 0) > 0);

    -- 최후의 일격 = 공격자: 무기 강화 주문서 +1장
    update public.raid_player_state
       set scrolls = scrolls + 1, updated_at = now()
     where user_id = v_uid;

    -- 7인(멤버 전원 · 2명 이상) 전원 참전 협동 보너스: 전원 무기 강화 주문서 +1장
    select count(*) into v_member_cnt from public.profiles;
    if v_member_cnt >= 2 then
      select count(*) into v_part_cnt from public.profiles p where coalesce((v_damage ->> p.id::text)::bigint, 0) > 0;
      if v_part_cnt = v_member_cnt then
        v_allseven := true;
        update public.raid_player_state
           set scrolls = scrolls + 1, updated_at = now()
         where user_id in (select id from public.profiles);
      end if;
    end if;

    -- 격파 연대기(log.clears) · 딜링도르/최후의 일격 기록
    v_clear := jsonb_build_object(
      'level', v_lv,
      'at', v_now_ms,
      'maxHp', v_rs.max_hp,
      'dealingBy', v_dealing_uid,
      'lastHitBy', v_uid::text,
      'dealingName', v_dealing_short,
      'lastHitName', v_last_short,
      'damage', v_damage,
      'participants', v_part_cnt,
      'allSeven', v_allseven,
      'bossId', coalesce(v_rs.boss_id, 'leoric')
    );
    v_clears := v_clears || jsonb_build_array(v_clear);
    v_log := jsonb_set(v_log, '{clears}', v_clears, true);

    v_dealing_by := jsonb_set(v_dealing_by, array[v_lv::text],
      jsonb_build_object('uid', v_dealing_uid, 'dmg', v_dealing_dmg, 'at', v_now_ms), true);
    v_finishing_by := jsonb_set(v_finishing_by, array[v_lv::text],
      jsonb_build_object('uid', v_uid::text, 'at', v_now_ms), true);

    -- 격파 전체 알림(모든 멤버 인앱 알림함 · id 중복 방지 · 최대 30)
    v_alert_id := 'clear:' || coalesce(v_rs.boss_id, 'leoric') || ':' || v_now_ms::text;
    if not exists (select 1 from jsonb_array_elements(v_alerts) x where coalesce(x->>'id', '') = v_alert_id) then
      v_alert_text := v_boss_name || ' Lv.' || v_lv::text || ' 격파 · 딜링도르 ' || v_dealing_short || ' · 최후의 일격 ' || v_last_short;
      v_alert := jsonb_build_object(
        'id', v_alert_id, 'kind', 'raid_clear', 'bossId', coalesce(v_rs.boss_id, 'leoric'),
        'level', v_lv, 'at', v_now_ms, 'text', v_alert_text, 'actor', v_uid::text);
      v_alerts := v_alerts || jsonb_build_array(v_alert);
      while jsonb_array_length(v_alerts) > 30 loop
        v_alerts := v_alerts - 0;
      end loop;
      -- 격파자 본인은 이미 읽음 처리 (raidAlertPushKind 와 동일 규칙)
      select alert_seen into v_seen from public.raid_player_state where user_id = v_uid;
      v_seen := case when jsonb_typeof(coalesce(v_seen, '{}'::jsonb)) = 'object' then v_seen else '{}'::jsonb end;
      v_seen := jsonb_set(v_seen, array[v_alert_id], to_jsonb(v_now_ms), true);
      update public.raid_player_state set alert_seen = v_seen where user_id = v_uid;
    end if;

    if v_lv >= 3 then v_ended := true; end if;
  end if;

  update public.raid_state
     set hp = v_rs.hp - v_applied,
         damage_by = v_damage,
         participants = v_participants,
         log = v_log,
         alerts = v_alerts,
         dealing_by = v_dealing_by,
         finishing_by = v_finishing_by,
         ended = v_ended,
         updated_at = now()
   where id = p_id;

  select * into v_rs from public.raid_state where id = p_id;
  select * into v_ps from public.raid_player_state where user_id = v_uid;

  return jsonb_build_object(
    'ok', true,
    'applied', v_applied,
    'state', to_jsonb(v_rs),
    'player', to_jsonb(v_ps),
    'clear', v_clear,
    'alert', v_alert
  );
end $$;

-- 6) raid_summon_next — 격파된 보스 다음 레벨 소환 (hp<=0 일 때만 · 멱등) ----------------------
create or replace function public.raid_summon_next(
  p_id text,
  p_level integer,
  p_max_hp bigint default 0,
  p_table jsonb default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_now_ms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  v_rs public.raid_state;
  v_lv integer := greatest(2, least(3, coalesce(p_level, 2)));
  v_max bigint;
  v_log jsonb;
begin
  if v_uid is null or not public.is_member() then raise exception 'forbidden'; end if;
  select * into v_rs from public.raid_state where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'no_state'); end if;

  -- 이미 다른 멤버가 소환했거나 최종 격파됨 → 현재 상태만 돌려준다(멱등)
  if coalesce(v_rs.ended, false) then
    return jsonb_build_object('ok', false, 'error', 'ended', 'state', to_jsonb(v_rs));
  end if;
  if coalesce(v_rs.level, 1) >= v_lv then
    return jsonb_build_object('ok', true, 'already', true, 'state', to_jsonb(v_rs));
  end if;
  if coalesce(v_rs.hp, 0) > 0 then
    return jsonb_build_object('ok', false, 'error', 'boss_alive', 'state', to_jsonb(v_rs));
  end if;
  if v_lv <> coalesce(v_rs.level, 1) + 1 then
    return jsonb_build_object('ok', false, 'error', 'bad_level', 'state', to_jsonb(v_rs));
  end if;

  -- HP 는 월 산정 표(month_hp_table · 서버 권위)를 우선 사용
  if jsonb_typeof(v_rs.month_hp_table) = 'object' and coalesce(v_rs.month_hp_table ->> v_lv::text, '') ~ '^[0-9]+$' then
    v_max := greatest(100, (v_rs.month_hp_table ->> v_lv::text)::bigint);
  else
    v_max := greatest(100, least(1000000000, coalesce(p_max_hp, 0)));
  end if;
  if v_max < 100 then v_max := 100; end if;

  v_log := case when jsonb_typeof(coalesce(v_rs.log, '{}'::jsonb)) = 'object' then v_rs.log else '{}'::jsonb end;
  v_log := jsonb_set(v_log, '{combat}', jsonb_build_object('startedAt', v_now_ms, 'level', v_lv, 'entries', '[]'::jsonb), true);

  update public.raid_state
     set level = v_lv,
         max_hp = v_max,
         hp = v_max,
         damage_by = '{}'::jsonb,
         log = v_log,
         month_hp_table = case when jsonb_typeof(coalesce(p_table, 'null'::jsonb)) = 'object' then p_table else month_hp_table end,
         updated_at = now()
   where id = p_id;

  select * into v_rs from public.raid_state where id = p_id;
  return jsonb_build_object('ok', true, 'state', to_jsonb(v_rs));
end $$;

-- 7) raid_patch_state — 알림·전투 로그·참전 시각만 안전하게 합치기 (HP·격파 기록은 건드리지 않음) -----
create or replace function public.raid_patch_state(
  p_id text,
  p_alerts jsonb default '[]'::jsonb,
  p_log jsonb default '{}'::jsonb,
  p_participants jsonb default '{}'::jsonb
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_rs public.raid_state;
  v_alerts jsonb;
  v_in_alerts jsonb;
  v_el jsonb;
  v_log jsonb;
  v_combat jsonb;
  v_in jsonb;
  v_entries jsonb;
  v_trim jsonb;
  v_part jsonb;
begin
  if v_uid is null or not public.is_member() then raise exception 'forbidden'; end if;
  select * into v_rs from public.raid_state where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'no_state'); end if;

  -- alerts: id 기준 합집합(dedupe) · at 순 · 최대 30
  v_alerts := case when jsonb_typeof(coalesce(v_rs.alerts, '[]'::jsonb)) = 'array' then v_rs.alerts else '[]'::jsonb end;
  v_in_alerts := case when jsonb_typeof(coalesce(p_alerts, '[]'::jsonb)) = 'array' then p_alerts else '[]'::jsonb end;
  for v_el in select value from jsonb_array_elements(v_in_alerts) loop
    if jsonb_typeof(v_el) = 'object' and coalesce(v_el->>'id', '') <> ''
       and not exists (select 1 from jsonb_array_elements(v_alerts) x where coalesce(x->>'id', '') = v_el->>'id') then
      v_alerts := v_alerts || jsonb_build_array(v_el);
    end if;
  end loop;
  while jsonb_array_length(v_alerts) > 30 loop
    v_alerts := v_alerts - 0;
  end loop;

  -- log: clears·dealing 등은 서버 권위 유지. combat(전투 로그)만 같은 보스 레벨일 때 id 합집합.
  v_log := case when jsonb_typeof(coalesce(v_rs.log, '{}'::jsonb)) = 'object' then v_rs.log else '{}'::jsonb end;
  if p_log is not null and jsonb_typeof(p_log) = 'object' and (p_log ? 'combat') then
    v_in := p_log->'combat';
    if jsonb_typeof(v_in) = 'object' and coalesce((v_in->>'level')::int, v_rs.level) = v_rs.level then
      v_combat := case when jsonb_typeof(coalesce(v_log->'combat', '{}'::jsonb)) = 'object' then v_log->'combat' else '{}'::jsonb end;
      select coalesce(jsonb_agg(e order by coalesce((e->>'at')::bigint, 0)), '[]'::jsonb) into v_entries
        from (
          select distinct on (coalesce(e->>'id', md5(e::text))) e
            from (
              select jsonb_array_elements(case when jsonb_typeof(coalesce(v_combat->'entries', '[]'::jsonb)) = 'array' then v_combat->'entries' else '[]'::jsonb end) as e
              union all
              select jsonb_array_elements(case when jsonb_typeof(coalesce(v_in->'entries', '[]'::jsonb)) = 'array' then v_in->'entries' else '[]'::jsonb end) as e
            ) u
           order by coalesce(e->>'id', md5(e::text)), coalesce((e->>'at')::bigint, 0) desc
        ) d;
      if jsonb_array_length(v_entries) > 80 then
        select coalesce(jsonb_agg(z.e order by z.ord), '[]'::jsonb) into v_trim
          from (select e, ord from jsonb_array_elements(v_entries) with ordinality as t(e, ord) order by ord desc limit 80) z;
        v_entries := v_trim;
      end if;
      v_log := v_log || jsonb_build_object('combat', jsonb_build_object(
        'startedAt', coalesce((v_in->>'startedAt')::bigint, (v_combat->>'startedAt')::bigint, 0),
        'level', v_rs.level,
        'entries', v_entries));
    end if;
  end if;
  if p_log is not null and jsonb_typeof(p_log) = 'object' and (p_log ? 'lastAward') then
    v_log := v_log || jsonb_build_object('lastAward', p_log->'lastAward');
  end if;

  v_part := case when jsonb_typeof(coalesce(v_rs.participants, '{}'::jsonb)) = 'object' then v_rs.participants else '{}'::jsonb end;
  if p_participants is not null and jsonb_typeof(p_participants) = 'object' then
    v_part := v_part || p_participants;
  end if;

  update public.raid_state
     set alerts = v_alerts, log = v_log, participants = v_part, updated_at = now()
   where id = p_id;

  select * into v_rs from public.raid_state where id = p_id;
  return jsonb_build_object('ok', true, 'state', to_jsonb(v_rs));
end $$;

-- 8) raid_sync_player — 내 플레이어 행 저장(본인만). 포인트·주문서는 **증감분(delta)** 으로 반영한다.
--    → 공격 RPC 가 다른 멤버에게 지급한 +30P / 7인 전원 주문서 +1장을 뒤따라온 클라이언트의 낡은 절대값이 덮어쓰지 않는다.
--    → 응답에 최신 raid_state 행도 함께 반환해, 다른 멤버의 격파를 내 화면에 바로 반영할 수 있다.
create or replace function public.raid_sync_player(
  p_id text,
  p_row jsonb default '{}'::jsonb,
  p_points_delta integer default 0,
  p_scrolls_delta integer default 0,
  p_blessed_delta integer default 0
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_row jsonb := case when jsonb_typeof(coalesce(p_row, '{}'::jsonb)) = 'object' then coalesce(p_row, '{}'::jsonb) else '{}'::jsonb end;
  v_ps public.raid_player_state;
  v_rs public.raid_state;
  v_meta jsonb;
  v_quests jsonb;
  v_seen jsonb;
begin
  if v_uid is null or not public.is_member() then raise exception 'forbidden'; end if;

  insert into public.raid_player_state (user_id) values (v_uid) on conflict (user_id) do nothing;
  select * into v_ps from public.raid_player_state where user_id = v_uid for update;

  v_meta := case when jsonb_typeof(v_row->'meta') = 'object' then v_row->'meta' else coalesce(v_ps.meta, '{}'::jsonb) end;
  v_quests := case when jsonb_typeof(v_row->'quests') = 'object' then v_row->'quests' else coalesce(v_ps.quests, '{}'::jsonb) end;
  v_seen := case when jsonb_typeof(v_row->'alert_seen') = 'object'
                 then coalesce(v_ps.alert_seen, '{}'::jsonb) || (v_row->'alert_seen')
                 else coalesce(v_ps.alert_seen, '{}'::jsonb) end;

  update public.raid_player_state
     set points = greatest(0, coalesce(v_ps.points, 0) + least(100000, greatest(-100000, coalesce(p_points_delta, 0)))),
         scrolls = greatest(0, coalesce(v_ps.scrolls, 0) + least(1000, greatest(-1000, coalesce(p_scrolls_delta, 0)))),
         blessed_scrolls = greatest(0, coalesce(v_ps.blessed_scrolls, 0) + least(1000, greatest(-1000, coalesce(p_blessed_delta, 0)))),
         weapon_lv = case when v_row ? 'weapon_lv' then greatest(0, least(20, coalesce((v_row->>'weapon_lv')::int, 0))) else v_ps.weapon_lv end,
         stat_atk = case when v_row ? 'stat_atk' then greatest(0, least(30, coalesce((v_row->>'stat_atk')::int, 0))) else v_ps.stat_atk end,
         stat_crit = case when v_row ? 'stat_crit' then greatest(0, least(15, coalesce((v_row->>'stat_crit')::int, 0))) else v_ps.stat_crit end,
         stat_cdmg = case when v_row ? 'stat_cdmg' then greatest(0, least(15, coalesce((v_row->>'stat_cdmg')::int, 0))) else v_ps.stat_cdmg end,
         quests = v_quests,
         daily_visit_date = coalesce(nullif(v_row->>'daily_visit_date', ''), v_ps.daily_visit_date),
         return_bonus_month = coalesce(nullif(v_row->>'return_bonus_month', ''), v_ps.return_bonus_month),
         alert_seen = v_seen,
         meta = v_meta,
         updated_at = now()
   where user_id = v_uid;

  select * into v_ps from public.raid_player_state where user_id = v_uid;
  select * into v_rs from public.raid_state where id = p_id;

  return jsonb_build_object(
    'ok', true,
    'player', to_jsonb(v_ps),
    'state', case when v_rs.id is null then null else to_jsonb(v_rs) end
  );
end $$;

grant execute on function public.raid_state_ensure(text, jsonb) to authenticated;
grant execute on function public.raid_apply_hit(text, bigint, integer, jsonb) to authenticated;
grant execute on function public.raid_summon_next(text, integer, bigint, jsonb) to authenticated;
grant execute on function public.raid_patch_state(text, jsonb, jsonb, jsonb) to authenticated;
grant execute on function public.raid_sync_player(text, jsonb, integer, integer, integer) to authenticated;

notify pgrst, 'reload schema';
