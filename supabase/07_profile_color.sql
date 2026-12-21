-- 멤버별 대표 색(color) 컬럼 추가, 1인 1색 유니크 제약 및 본인 수정 권한 부여
alter table public.profiles add column if not exists color text;
grant update (name, birthday_mmdd, color) on public.profiles to authenticated;
create unique index if not exists profiles_color_unique on public.profiles (color) where color is not null;
update public.profiles set color = '#9333EA' where name like '%수호%';
