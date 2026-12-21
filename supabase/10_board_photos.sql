-- Quiet Log: add photos jsonb column to board_posts
alter table public.board_posts
  add column if not exists photos jsonb not null default '[]'::jsonb;
