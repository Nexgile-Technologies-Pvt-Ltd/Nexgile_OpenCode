-- ONE-4 (#2444): what people say about doubtful pairs of a match (docs/agents/matching.md). Two records stand beside each other, somebody says "the same" or "two things", and that holds
-- in every later match.
--
-- company_match_answers: one pair that somebody has decided. keys_encrypted: the two keys, encrypted with the key of the organisation and bound to the match and to this row, and
--   nothing else of a record. lists: a digest of the two tables with their keys, so that an answer is never used for other lists. was, sure and pattern: how the program had seen the
--   pair, in numbers that say nothing of a record. asks: how it sees the two now, when that speaks against the answer; then somebody is asked once more, and the answer holds until then.
--   There is no digest of a key, because the keys of customers are easy to guess one after the other.
-- company_match_keeps.lessons: what the program has learned from the answers about these two lists, in numbers. taught_at: when. answers_since: so many answers since then.
--
-- The answers go with the kept pairs when somebody switches those off, and with the source and the organisation. When a person is deleted, the answer stays without their name.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys starting with org_id.
-- Expand only: a new table and new columns that the release before this one does not know. That release writes the pairs of a night without the answers, and the next night has them again.
create table company_match_answers (
  org_id uuid not null references organizations (id) on delete cascade,
  id uuid not null,
  entry_id text not null check (char_length(entry_id) between 1 and 64),
  lists text not null check (char_length(lists) = 64),
  from_connection_id uuid not null,
  to_connection_id uuid not null,
  answer text not null check (answer in ('same', 'other')),
  was text not null check (was in ('same', 'look')),
  sure double precision not null check (sure between 0 and 1),
  pattern integer not null check (pattern >= 0),
  person_id uuid references users (id) on delete set null,
  answered_at timestamptz not null,
  asks jsonb check (jsonb_typeof(asks) = 'object'),
  keys_encrypted bytea not null,
  primary key (org_id, id),
  foreign key (org_id, from_connection_id) references data_connections (org_id, id) on delete cascade,
  foreign key (org_id, to_connection_id) references data_connections (org_id, id) on delete cascade
);
create index company_match_answers_entry_idx on company_match_answers (org_id, entry_id, id desc);
create index company_match_answers_from_idx on company_match_answers (org_id, from_connection_id);
create index company_match_answers_to_idx on company_match_answers (org_id, to_connection_id);
create index company_match_answers_person_idx on company_match_answers (person_id) where person_id is not null;

alter table company_match_answers enable row level security;
alter table company_match_answers force row level security;
create policy org_isolation on company_match_answers using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on company_match_answers as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on company_match_answers as permissive for select to nexgile_backup using (true);
create policy guest_limit on company_match_answers as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table company_match_keeps add column lessons jsonb check (jsonb_typeof(lessons) = 'object');
alter table company_match_keeps add column taught_at timestamptz;
alter table company_match_keeps add column answers_since integer not null default 0 check (answers_since >= 0);
