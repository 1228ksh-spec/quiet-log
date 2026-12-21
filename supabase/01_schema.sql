-- Quiet Log: schema, functions, RLS
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null,
  birthday_mmdd text,
  role text not null default 'member',
  created_at timestamptz not null default now()
);

create table if not exists public.workspace_settings (
  id int primary key default 1,
  group_name text not null default 'Quiet Log',
  notice_text text,
  invite_code text
);

insert into public.workspace_settings (id, group_name, notice_text, invite_code)
values (1, 'Quiet Log', '승우 불 127일째 🔥', 'CHANGE_ME')
on conflict (id) do nothing;

create table if not exists public.meetups (
  id text primary key,
  title text not null,
  date text,
  time text,
  place text,
  note text,
  author_id uuid,
  author_name text,
  rsvp jsonb not null default '{}'::jsonb,
  settle jsonb not null default '{"done":false}'::jsonb,
  comments jsonb not null default '[]'::jsonb,
  created_at bigint not null default (extract(epoch from now())*1000)::bigint
);

create table if not exists public.trips (
  id text primary key,
  title text not null,
  date text,
  duration text,
  place text,
  budget text,
  body text,
  author_id uuid,
  author_name text,
  members jsonb not null default '[]'::jsonb,
  photos jsonb not null default '[]'::jsonb,
  packing jsonb not null default '[]'::jsonb,
  settle jsonb not null default '{"done":false}'::jsonb,
  comments jsonb not null default '[]'::jsonb,
  created_at bigint not null default (extract(epoch from now())*1000)::bigint
);

create table if not exists public.board_posts (
  id text primary key,
  title text not null,
  tag text,
  body text,
  author_id uuid,
  author_name text,
  date text,
  poll_options jsonb not null default '[]'::jsonb,
  packing jsonb not null default '[]'::jsonb,
  comments jsonb not null default '[]'::jsonb,
  created_at bigint not null default (extract(epoch from now())*1000)::bigint
);

create table if not exists public.bucket_items (
  id text primary key,
  title text not null,
  category text,
  author_id uuid,
  author_name text,
  votes jsonb not null default '[]'::jsonb,
  done boolean not null default false,
  comments jsonb not null default '[]'::jsonb,
  created_at bigint not null default (extract(epoch from now())*1000)::bigint
);

create table if not exists public.tab_reads (
  user_id uuid not null references auth.users(id) on delete cascade,
  tab text not null,
  last_seen bigint not null default 0,
  primary key (user_id, tab)
);

create or replace function public.is_member() returns boolean
language sql security definer set search_path = public stable as $$
  select exists(select 1 from public.profiles where id = auth.uid());
$$;

create or replace function public.is_admin() returns boolean
language sql security definer set search_path = public stable as $$
  select exists(select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;

create or replace function public.join_workspace(p_invite text, p_name text, p_birthday text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_code text; v_admin boolean;
begin
  if auth.uid() is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  select invite_code into v_code from public.workspace_settings where id = 1;
  if v_code is null or upper(trim(coalesce(p_invite,''))) <> upper(trim(v_code)) then
    return jsonb_build_object('ok', false, 'error', 'invite');
  end if;
  select exists(select 1 from public.profiles where role = 'admin') into v_admin;
  insert into public.profiles (id, name, birthday_mmdd, role)
  values (auth.uid(), coalesce(nullif(trim(coalesce(p_name,'')),''), '멤버'), nullif(trim(coalesce(p_birthday,'')),''), case when v_admin then 'member' else 'admin' end)
  on conflict (id) do update set name = excluded.name, birthday_mmdd = coalesce(excluded.birthday_mmdd, public.profiles.birthday_mmdd);
  return jsonb_build_object('ok', true, 'role', (select role from public.profiles where id = auth.uid()));
end $$;

grant execute on function public.join_workspace(text, text, text) to authenticated;
grant execute on function public.is_member() to authenticated;
grant execute on function public.is_admin() to authenticated;

alter table public.profiles enable row level security;
alter table public.workspace_settings enable row level security;
alter table public.meetups enable row level security;
alter table public.trips enable row level security;
alter table public.board_posts enable row level security;
alter table public.bucket_items enable row level security;
alter table public.tab_reads enable row level security;

create policy profiles_select on public.profiles for select to authenticated using (id = auth.uid() or public.is_member());
create policy profiles_update on public.profiles for update to authenticated using (id = auth.uid() or public.is_admin()) with check (id = auth.uid() or public.is_admin());
create policy profiles_delete on public.profiles for delete to authenticated using (public.is_admin());
revoke update on public.profiles from authenticated;
grant update (name, birthday_mmdd) on public.profiles to authenticated;

create policy ws_select on public.workspace_settings for select to authenticated using (public.is_member());
create policy ws_update on public.workspace_settings for update to authenticated using (public.is_admin()) with check (public.is_admin());

create policy meetups_select on public.meetups for select to authenticated using (public.is_member());
create policy meetups_insert on public.meetups for insert to authenticated with check (public.is_member() and author_id = auth.uid());
create policy meetups_update on public.meetups for update to authenticated using (public.is_member()) with check (public.is_member());
create policy meetups_delete on public.meetups for delete to authenticated using (author_id = auth.uid() or public.is_admin());

create policy trips_select on public.trips for select to authenticated using (public.is_member());
create policy trips_insert on public.trips for insert to authenticated with check (public.is_member() and author_id = auth.uid());
create policy trips_update on public.trips for update to authenticated using (public.is_member()) with check (public.is_member());
create policy trips_delete on public.trips for delete to authenticated using (author_id = auth.uid() or public.is_admin());

create policy board_select on public.board_posts for select to authenticated using (public.is_member());
create policy board_insert on public.board_posts for insert to authenticated with check (public.is_member() and author_id = auth.uid());
create policy board_update on public.board_posts for update to authenticated using (public.is_member()) with check (public.is_member());
create policy board_delete on public.board_posts for delete to authenticated using (author_id = auth.uid() or public.is_admin());

create policy bucket_select on public.bucket_items for select to authenticated using (public.is_member());
create policy bucket_insert on public.bucket_items for insert to authenticated with check (public.is_member() and author_id = auth.uid());
create policy bucket_update on public.bucket_items for update to authenticated using (public.is_member()) with check (public.is_member());
create policy bucket_delete on public.bucket_items for delete to authenticated using (author_id = auth.uid() or public.is_admin());

create policy tab_reads_all on public.tab_reads for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
