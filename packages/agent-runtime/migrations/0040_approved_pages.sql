-- 0040_approved_pages: the pages of a company that may be used for decisions (KDL-5, #1400).

-- One version of one document that its owner has approved. A withdrawal deletes the row; the record of the area says who did it.
create table approved_pages (
  area_id text not null references areas (id),
  connection text not null,                        -- through which the document is read
  page text not null,                              -- the number of the document in its system: another name or place does not change it
  version text not null,
  title text not null,                             -- both as they were when it was approved
  address text not null,
  owner text not null,                             -- a role
  valid_from date not null,
  valid_until date not null,                       -- the last day
  holds_for jsonb not null,                        -- {"country": ["DE"]}: for these cases only, by the input of the step; {} for every one
  note text,
  approved_by text not null,                       -- the id of a person
  approved_at timestamptz not null,
  newer_version text,                              -- somebody has seen another version: the page is not used until its owner has looked
  newer_at timestamptz,
  message_id text,                                 -- of the emails that say so
  primary key (area_id, connection, page),
  check (valid_until >= valid_from),
  check ((newer_version is null) = (newer_at is null))
);
create index approved_pages_message_idx on approved_pages (area_id, message_id) where message_id is not null;

grant select, insert, update, delete on approved_pages to nexgile_agents;

alter table approved_pages enable row level security;
alter table approved_pages force row level security;
create policy one_area on approved_pages
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

-- The email to the owners of a page that has a newer version.
alter table notices drop constraint notices_about_check;
alter table notices add constraint notices_about_check check (about in ('approval', 'question', 'stop', 'map', 'page'));
