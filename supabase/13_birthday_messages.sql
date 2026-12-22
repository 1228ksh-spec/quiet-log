-- 13_birthday_messages.sql
-- 생일 축하 DM (생일 당일에만 멤버끼리 주고받는 비공개 축하 메시지)
-- · 보낸 사람(from_user_id)만 자기 이름으로 insert
-- · 받는 사람(to_user_id)과 보낸 사람만 select
-- · 받는 사람만 is_read 를 true 로 표시 가능
-- · DB에서도 "오늘(KST)이 받는 사람의 생일인지"를 강제해 생일 당일에만 보낼 수 있다.
create table if not exists public.birthday_messages (
  id uuid primary key default gen_random_uuid(),
  bday_year integer not null,
  from_user_id uuid not null references public.profiles(id) on delete cascade,
  from_name text not null,
  to_user_id uuid not null references public.profiles(id) on delete cascade,
  message text not null check (char_length(message) between 1 and 300),
  is_read boolean not null default false,
  created_at bigint not null default (extract(epoch from now()) * 1000)::bigint
);

create index if not exists birthday_messages_to_year_idx
  on public.birthday_messages (to_user_id, bday_year, created_at);
create index if not exists birthday_messages_from_year_idx
  on public.birthday_messages (from_user_id, bday_year, created_at);

alter table public.birthday_messages enable row level security;

-- 1) Send: only as yourself, today must be the recipient's birthday (Asia/Seoul)
drop policy if exists "birthday_messages_insert_sender" on public.birthday_messages;
create policy "birthday_messages_insert_sender" on public.birthday_messages
  for insert to authenticated
  with check (
    from_user_id = auth.uid()
    and to_user_id <> from_user_id
    and public.is_member()
    and char_length(message) between 1 and 300
    and bday_year = extract(year from (now() at time zone 'Asia/Seoul'))::int
    and exists (
      select 1 from public.profiles p
      where p.id = to_user_id
        and p.birthday_mmdd = to_char(now() at time zone 'Asia/Seoul', 'MM-DD')
    )
  );

-- 2) Read: recipient or sender only (strictly private — other members cannot read)
drop policy if exists "birthday_messages_select_own" on public.birthday_messages;
create policy "birthday_messages_select_own" on public.birthday_messages
  for select to authenticated
  using (to_user_id = auth.uid() or from_user_id = auth.uid());

-- 3) Mark read: only the recipient (column-level grant below limits changes to is_read)
drop policy if exists "birthday_messages_update_recipient_read" on public.birthday_messages;
create policy "birthday_messages_update_recipient_read" on public.birthday_messages
  for update to authenticated
  using (to_user_id = auth.uid())
  with check (to_user_id = auth.uid());

-- Table privileges (new tables created in SQL Editor get no DML grants by default)
grant select, insert on public.birthday_messages to authenticated;
grant update (is_read) on public.birthday_messages to authenticated;
grant all on public.birthday_messages to service_role;

notify pgrst, 'reload schema';
