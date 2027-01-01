-- Quiet Log v1.1.5 · 30) profiles — 1/4 레이드 SD 보스 장식 저장 권한·누락 컬럼 보완
-- 추가형(ADD ONLY): 기존 컬럼·행·정책 변경 없음. 컬럼 2개 추가 + UPDATE 권한 4개만 연다.
--
-- [배경] (v1.1.4 6e0a72f 실DB 점검)
--   1) public.profiles 에 boss_decor · "bossDecorLevelByBoss" 컬럼은 있으나(28번 SQL)
--      authenticated GRANT UPDATE 가 빠져 있어 PATCH 가 403 (42501 permission denied) 이 났다.
--   2) dealingWinsByBoss · finishingWinsByBoss 컬럼 자체가 없어 raidGrantBossDecorLevel() 이
--      획득 장부를 저장하지 못했다.
--
-- [app.js 실측 형태]
--   boss_decor            : text   — 장착한 보스 ID ('leoric' | 'butcher' | '' → null)
--   bossDecorLevelByBoss  : jsonb  — { "<bossId>": <표시 단계> }  (사용자가 고른 표시 단계)
--   dealingWinsByBoss     : jsonb  — { "<bossId>": <딜링도르 승수 0..4> }  (획득 장부 · raidGrantDealingSword)
--   finishingWinsByBoss   : jsonb  — { "<bossId>": <최후의 일격 승수 0..4> }  (획득 장부 · raidGrantFinishingArms)
--   두 장부 모두 raidGrantBossDecorLevel() 이 (p[field] && typeof p[field] === 'object') ? … : {} 로 읽어
--   bossId 키를 숫자로 올리고 BOSS_DECOR_MAX_LV 로 클램프한다 → jsonb 객체 { bossId: count }.

alter table public.profiles
  add column if not exists "dealingWinsByBoss" jsonb not null default '{}'::jsonb,
  add column if not exists "finishingWinsByBoss" jsonb not null default '{}'::jsonb;

-- 행 접근은 기존 profiles RLS 정책을 그대로 따른다. SELECT 는 기존 테이블 단위 grant 에 이미 포함.
grant update (boss_decor, "bossDecorLevelByBoss", "dealingWinsByBoss", "finishingWinsByBoss")
  on public.profiles to authenticated;

notify pgrst, 'reload schema';
