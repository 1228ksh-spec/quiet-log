-- 멤버별 대표 색(color) 컬럼 추가 및 본인 수정 권한 부여
alter table public.profiles add column if not exists color text;
grant update (name, birthday_mmdd, color) on public.profiles to authenticated;
