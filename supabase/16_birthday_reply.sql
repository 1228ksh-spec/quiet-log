-- 16_birthday_reply.sql
-- v199: 생일 축하 DM 1:1 비공개 답장
-- · 받은 생일 축하 원본(reply_to_id is null)에 한해, 원본을 받은 사람(to_user_id = auth.uid())이
--   원래 보낸 사람(orig.from_user_id = nickname.to_user_id)에게 같은 해·1:1로 답장을 insert 할 수 있다.
-- · 최초 축하 DM 정책(birthday_messages_insert_sender)은 그대로 유지 → 최초 축하는 여전히 생일 당일에만.
-- · 정책 식에서 birthday_messages 를 직접 조회하면 RLS 재귀(infinite recursion detected in policy)가 나므로
--   SECURITY DEFINER 헬퍼 함수로 원본 행을 검증한다.

alter table public.birthday_messages
  add column if not exists reply_to_id uuid references public.birthday_messages(id) on delete cascade;

create index if not exists birthday_messages_reply_to_idx
  on public.birthday_messages (reply_to_id);

create or replace function public.is_valid_birthday_reply(
  p_orig_id uuid,
  p_replier uuid,
  p_recipient uuid,
  p_year integer
) returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1
    from public.birthday_messages orig
    where orig.id = p_orig_id
      and orig.to_user_id = p_replier        -- 원본을 받은 사람만 답장 가능
      and orig.from_user_id = p_recipient    -- 원래 보낸 사람에게만 1:1
      and orig.bday_year = p_year
      and orig.reply_to_id is null           -- 최초 축하 원본에만 (답장의 답장 불가)
  );
$$;

revoke all on function public.is_valid_birthday_reply(uuid, uuid, uuid, integer) from public;
grant execute on function public.is_valid_birthday_reply(uuid, uuid, uuid, integer) to authenticated;

drop policy if exists "birthday_messages_insert_reply" on public.birthday_messages;
create policy "birthday_messages_insert_reply" on public.birthday_messages
  for insert to authenticated
  with check (
    reply_to_id is not null
    and from_user_id = auth.uid()
    and to_user_id <> from_user_id
    and public.is_member()
    and char_length(message) between 1 and 300
    and public.is_valid_birthday_reply(reply_to_id, from_user_id, to_user_id, bday_year)
  );

-- select / update(is_read) 정책은 13_birthday_messages.sql 그대로:
-- 보낸 사람·받은 사람 모두 자기 대화(원본·답장)를 읽고, 받은 사람만 is_read 를 true 로 표시한다.
notify pgrst, 'reload schema';
