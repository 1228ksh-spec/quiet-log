-- Quiet Log v1.1.0 · 29) profiles.birth_year (출생 연도) 추가형 마이그레이션
-- · 기존 컬럼(birthday_mmdd)·생일 잠금 트리거(24)는 그대로 둔다. 추가만 한다.
-- · 오늘의 운세(v116)가 띠·오행을 계산할 때만 읽는다. birthday_mmdd(MM-DD)는 생일 D-day·DM·룰렛 등 기존 기능이 계속 사용.
alter table public.profiles
  add column if not exists birth_year smallint;

comment on column public.profiles.birth_year is '출생 연도(양력 4자리). 앱의 띠·60갑자 계산은 birthday_mmdd(월·일)와 함께 입춘 기준으로 보정한다.';

-- 본인 행의 birth_year를 본인이 저장할 수 있게 열어 둔다 (행 접근은 기존 profiles RLS 정책을 그대로 따른다).
-- SELECT 는 기존 테이블 단위 grant(authenticated)에 그대로 포함된다.
grant update (birth_year) on public.profiles to authenticated;

notify pgrst, 'reload schema';

-- 운영 DB에 1회 적용한 값 (참고 · 위 ALTER와 함께 실행됨):
--   update public.profiles set birth_year = case when name like '%영진%' then 1989 else 1988 end where birth_year is null;
--   결과: 김수호 12-28 1988 · 변승우 07-23 1988 · 김선구 04-20 1988 · 김영진 01-19 1989 · 김성우 12-02 1988 · 김정태 11-26 1988
