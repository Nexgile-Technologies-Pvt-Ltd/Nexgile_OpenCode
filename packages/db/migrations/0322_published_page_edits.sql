-- SRC-18 (#921): what somebody changed in a page that we published comes back as suggestions (apps/platform-api/src/specs/publishing,
-- docs/specs/publishing.md).
--
-- published_page_edits: one change of the text of a page. edit_key: a hash of what was changed on which version of ours, so that
--   the same change is told once. It is open as long as its suggestion waits for a decision, or, where it is a comment, the
--   comment is open; the texts are there and not here. A change without either was deleted by somebody, which decides it too.
--   The rows go when the page is written again, and with the page.
--
-- published_pages.seen_version: the version of the page there whose text was compared last.
--
-- spec_publications.state `edited`: somebody has to decide what was changed there; nothing is written before that, or before
--   due_at. look_at: when the pages are looked at next, though nothing is to be published. Specs that are published already are
--   looked at in the course of a day.
--
-- Expand only: one new table on the tenant convention, two columns, one more word in a check.
create table published_page_edits (
  id uuid primary key,
  org_id uuid not null references organizations (id) on delete cascade,
  page_id uuid not null references published_pages (id) on delete cascade,
  edit_key text not null check (edit_key ~ '^[0-9a-f]{64}$'),
  suggestion_id uuid,
  thread_id uuid,
  found_at timestamptz not null,
  unique (org_id, page_id, edit_key),
  foreign key (org_id, suggestion_id) references spec_suggestions (org_id, id) on delete set null (suggestion_id),
  foreign key (org_id, thread_id) references spec_comment_threads (org_id, id) on delete set null (thread_id)
);
create index published_page_edits_page_idx on published_page_edits (page_id);
create index published_page_edits_suggestion_idx on published_page_edits (org_id, suggestion_id) where suggestion_id is not null;
create index published_page_edits_thread_idx on published_page_edits (org_id, thread_id) where thread_id is not null;
alter table published_page_edits enable row level security;
alter table published_page_edits force row level security;
create policy org_isolation on published_page_edits
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on published_page_edits as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on published_page_edits as permissive for select to nexgile_backup using (true);

alter table published_pages add column seen_version text;
alter table published_pages add constraint published_pages_seen_version_check check (char_length(seen_version) between 1 and 100) not valid;
alter table published_pages validate constraint published_pages_seen_version_check;

alter table spec_publications add column look_at timestamptz;
alter table spec_publications drop constraint spec_publications_state_check;
alter table spec_publications add constraint spec_publications_state_check check (state in ('nothing', 'waiting', 'published', 'edited', 'asks', 'failed')) not valid;
alter table spec_publications validate constraint spec_publications_state_check;

update spec_publications set look_at = now() + random() * interval '24 hours' where published_at is not null;
