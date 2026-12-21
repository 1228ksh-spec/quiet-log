-- 여행 아카이브 별점/평점 컬럼 추가
alter table public.trips add column if not exists ratings jsonb not null default '{}'::jsonb;
