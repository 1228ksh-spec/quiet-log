-- Quiet Log: storage bucket + policies
-- public 버킷: 공개 URL(storage/v1/object/public/...) 읽기는 SELECT 정책 없이 동작.
-- 목록 조회(list)는 막기 위해 SELECT 정책은 두지 않는다.
insert into storage.buckets (id, name, public)
values ('quiet-log-photos', 'quiet-log-photos', true)
on conflict (id) do update set public = true;

create policy ql_photos_insert on storage.objects for insert to authenticated with check (bucket_id = 'quiet-log-photos');
create policy ql_photos_update on storage.objects for update to authenticated using (bucket_id = 'quiet-log-photos' and owner = auth.uid());
create policy ql_photos_delete on storage.objects for delete to authenticated using (bucket_id = 'quiet-log-photos' and (owner = auth.uid() or public.is_admin()));
