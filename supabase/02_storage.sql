-- Quiet Log: storage bucket + policies
insert into storage.buckets (id, name, public)
values ('quiet-log-photos', 'quiet-log-photos', true)
on conflict (id) do update set public = true;

create policy ql_photos_read on storage.objects for select using (bucket_id = 'quiet-log-photos');
create policy ql_photos_insert on storage.objects for insert to authenticated with check (bucket_id = 'quiet-log-photos');
create policy ql_photos_update on storage.objects for update to authenticated using (bucket_id = 'quiet-log-photos' and owner = auth.uid());
create policy ql_photos_delete on storage.objects for delete to authenticated using (bucket_id = 'quiet-log-photos' and (owner = auth.uid() or public.is_admin()));
