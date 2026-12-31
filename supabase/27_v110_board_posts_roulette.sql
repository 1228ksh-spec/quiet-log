-- Quiet Log v1.0.0 hotfix (v110) · 27) board_posts — 게시판 돌림판 저장 컬럼(roulette jsonb) 추가
-- 추가형(ADD ONLY): 기존 데이터·정책 변경 없음. 컬럼 1개만 추가한다.
--
-- [배경]
--   v104에서 모임 탭 돌림판을 제거하면서 meetups insert payload에 roulette: null 이 남았는데
--   public.meetups 에는 roulette 컬럼이 없어 "Could not find the 'roulette' column of 'meetups' in the schema cache"
--   오류로 모임 등록이 실패했다 → app.js(v110)에서 meetups payload의 roulette 키를 제거.
--   게시판 돌림판(운명론자 · 글쓰기 돌림판 · saveRouletteSpin)은 board_posts.roulette 에 저장하도록 설계돼
--   있으나 운영 public.board_posts 에도 roulette 컬럼이 없어 같은 오류가 날 상태 → 컬럼을 추가한다.
--   저장 형태: {"options":[...], "winnerIndex":n, "seedAngle":n, "spins":n, "spunBy":{"<uid>":<ms>}, "createdAt":<ms>}

alter table public.board_posts add column if not exists roulette jsonb;

notify pgrst, 'reload schema';
