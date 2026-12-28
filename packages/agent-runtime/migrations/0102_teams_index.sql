-- migrate: no-transaction
-- 0101_teams_index: who has a number in the directory of the company, and what changes a message of a chat program (CHN-2, #1990)
drop index concurrently if exists people_directory_idx;
create index concurrently people_directory_idx on people (directory_id) where directory_id is not null;
drop index concurrently if exists channel_events_about_idx;
create index concurrently channel_events_about_idx on channel_events (area_id, kind, about) where about is not null;
