-- 07_calendar_feed.sql: Read-only calendar feed RPC for Google/Apple Calendar .ics subscription
create or replace function public.get_calendar_feed(feed_key text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  expected text;
  mt jsonb;
  tr jsonb;
begin
  select invite_code into expected from public.workspace_settings where id = 1;
  if feed_key is null or expected is null or upper(feed_key) <> upper(expected) then
    raise exception 'invalid_feed_key';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', id,
    'title', title,
    'date', date,
    'time', coalesce(time, ''),
    'place', coalesce(place, ''),
    'note', coalesce(note, ''),
    'created_at', created_at
  )), '[]'::jsonb) into mt from public.meetups;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', id,
    'title', title,
    'date', date,
    'duration', coalesce(duration, '당일'),
    'place', coalesce(place, ''),
    'created_at', created_at
  )), '[]'::jsonb) into tr from public.trips;

  return jsonb_build_object('meetups', mt, 'trips', tr);
end;
$$;

grant execute on function public.get_calendar_feed(text) to anon, authenticated;
