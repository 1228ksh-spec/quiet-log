-- Quiet Log v1.0.0 hotfix (v110) · 28) profiles — 레이드 보스 장식 선택 저장 컬럼 2개 추가
-- 추가형(ADD ONLY): 기존 데이터·정책 변경 없음. 컬럼 2개만 추가한다.
--
-- [배경]
--   내 정보 → 보스 장식 선택(saveBossDecorPref)이 profiles에
--     boss_decor            : 장착한 보스 ID ('leoric' | 'butcher' | '' → null)
--     bossDecorLevelByBoss  : { "<bossId>": <표시 단계> }  (선택 단계만 저장 · 획득 장부 dealingWinsByBoss와 분리)
--   를 쓰는데 운영 public.profiles 에 두 컬럼이 없었다. 보스 장식 UI는 raidRevealedOk() 게이트(2027-01-04 00:00 KST 공개)로
--   그 전에는 렌더되지 않아 아직 장애가 없지만, 공개 후 첫 선택에서 저장 실패가 나지 않도록 미리 추가한다.

alter table public.profiles add column if not exists boss_decor text;
alter table public.profiles add column if not exists "bossDecorLevelByBoss" jsonb;
notify pgrst, 'reload schema';
