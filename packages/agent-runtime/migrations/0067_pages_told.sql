-- 0067_pages_told: the owner of an approved page hears 14 days before its last day, and once more when it is over (KDL-5, #1680).

-- What the emails of `message_id` said: another version was seen, the last day is near, or it is over. Null: nobody was told anything since it
-- was approved, also when there was nobody to tell.
alter table approved_pages add column told text check (told in ('newer', 'ends', 'over'));

select set_config('agent_runtime.area_id', '*', true);
update approved_pages set told = 'newer' where message_id is not null;
