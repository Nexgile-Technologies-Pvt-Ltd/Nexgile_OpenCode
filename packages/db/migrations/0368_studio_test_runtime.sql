-- STU-10 (#1411): a test Runtime of ours, for people who have none (apps/platform-api/src/studio/runtimes/ours.ts, docs/agents/try-a-draft.md).
-- It is an ordinary Runtime, paired with an organisation of ours, and an operator says that every organisation may try drafts in it
-- (`bun run admin studio test-runtime`). At its settings it has one area for tests, with made-up business systems.
--
-- studio_runtimes.is_ours: it is this one. There is one at most.
-- studio_runtimes.stands_for: this row is no Runtime. It holds the place of the one of ours in an organisation that has used it, so that the
-- orders of the organisation stay in the organisation and go with it. It never has a key or a code. The column is no foreign key: the Runtime
-- is a row of another organisation, and what was tried stays when it goes.
--
-- studio_test_runtime(): how the one of ours is, for every organisation: its name, its version, when it was heard and what it said. A request
-- of an organisation cannot read the row itself.
--
-- Expand only: two new columns, with a default or empty.
alter table studio_runtimes
  add column is_ours boolean not null default false,
  add column stands_for uuid,
  add constraint studio_runtimes_stand_in check (stands_for is null or (not is_ours and public_key is null and code_hash is null));
create unique index studio_runtimes_ours on studio_runtimes (is_ours) where is_ours;
create unique index studio_runtimes_stands_for on studio_runtimes (org_id, stands_for) where stands_for is not null;
create index studio_runtimes_stand_ins on studio_runtimes (stands_for) where stands_for is not null;

create function studio_test_runtime() returns table (
  id uuid, name text, created_at timestamptz, public_key text, paired_at timestamptz, taken_back_at timestamptz, version text, link integer, last_seen_at timestamptz, said jsonb, clock_behind_ms bigint, clock_wrong_at timestamptz)
language sql stable security definer set search_path = pg_catalog, public as $$
  select r.id, r.name, r.created_at, r.public_key, r.paired_at, r.taken_back_at, r.version, r.link, r.last_seen_at, r.said, r.clock_behind_ms, r.clock_wrong_at
  from public.studio_runtimes r join public.organizations o on o.id = r.org_id where r.is_ours and o.deleted_at is null and o.suspended_at is null
$$;
revoke all on function studio_test_runtime() from public;
grant execute on function studio_test_runtime() to nexgile_app;
