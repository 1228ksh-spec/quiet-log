-- 08_push_and_alerts.sql
-- 1) Web Push subscriptions per user device
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  enabled boolean not null default true,
  updated_at timestamptz not null default now()
);

alter table public.push_subscriptions enable row level security;

drop policy if exists "push_sub_own_all" on public.push_subscriptions;
create policy "push_sub_own_all" on public.push_subscriptions
  for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 2) Member warning/notice popup column on profiles
alter table public.profiles add column if not exists pending_alert text;

-- Admin sends a popup alert to a specific member
create or replace function public.send_member_alert(target_id uuid, msg text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.profiles where id = auth.uid() and role = 'admin'
  ) then
    raise exception 'admin only';
  end if;
  update public.profiles set pending_alert = nullif(trim(msg), '') where id = target_id;
end;
$$;

-- Logged-in member clears their own popup alert after acknowledging
create or replace function public.clear_my_alert()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.profiles set pending_alert = null where id = auth.uid();
end;
$$;

grant execute on function public.send_member_alert(uuid, text) to authenticated;
grant execute on function public.clear_my_alert() to authenticated;

-- 3) Table privileges (new tables created in SQL Editor get no DML grants by default)
grant select, insert, update, delete on public.push_subscriptions to authenticated;
grant select, delete on public.push_subscriptions to service_role;
