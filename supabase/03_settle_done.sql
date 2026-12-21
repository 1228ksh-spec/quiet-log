-- 정산은 단일 체크(정산 완료 여부)만 저장: settle = {"done": bool, "by": string}
alter table public.meetups alter column settle set default '{"done":false}'::jsonb;
alter table public.trips alter column settle set default '{"done":false}'::jsonb;
update public.meetups set settle = '{"done":false}'::jsonb where settle ? 'paid' and not (settle ? 'done');
update public.trips set settle = '{"done":false}'::jsonb where settle ? 'paid' and not (settle ? 'done');
