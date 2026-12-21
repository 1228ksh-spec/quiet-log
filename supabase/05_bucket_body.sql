-- 버킷리스트 항목 본문(내용) 컬럼 추가
alter table public.bucket_items add column if not exists body text;
