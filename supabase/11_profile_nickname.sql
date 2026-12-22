-- Add optional comma-separated nicknames for @mention aliases
alter table public.profiles
  add column if not exists nickname text not null default '';
