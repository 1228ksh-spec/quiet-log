-- v207: 프로필 사진(avatar_url) 컬럼 추가 + 본인 프로필 사진 수정 권한 부여
-- 값: Storage 공개 URL(quiet-log-photos 버킷) · 월간 보스 아바타 URL · NULL(기본 글자 아바타)
alter table public.profiles add column if not exists avatar_url text;
grant update (avatar_url) on public.profiles to authenticated;
notify pgrst, 'reload schema';
