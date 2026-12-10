-- SPC-05: threaded comments on spec documents (apps/platform-api/src/specs/comments.ts). Comments are stored outside
-- the document: commenting needs no write access and adds no CRDT change. A thread points at a range of the
-- document (CRDT relative positions plus a text quote, as SPC-04's suggestions do) or at the whole document.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation policy, indexes starting with
-- org_id. Rows go with their document and their project (SPC-01's purge, through the foreign keys' cascades). An
-- author or resolver who deletes their account is set to null (OPS-07: shown as "Deleted user"); the comment stays
-- with the organisation.

create table spec_comment_threads (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  document_id uuid not null,
  -- `{ "type": "range", "start": …, "end": …, "quote": { "exact", "prefix", "suffix" } }` (Yjs relative positions and
  -- the quoted text: at most 4,000, 64 and 64 characters) or `{ "type": "document" }`.
  anchor jsonb not null check (jsonb_typeof(anchor) = 'object' and anchor->>'type' in ('range', 'document') and pg_column_size(anchor) <= 65536),
  status text not null default 'open' check (status in ('open', 'resolved')),
  -- When the anchored text was found gone (the thread stays listed and can still be resolved); null again when it
  -- comes back (an undo).
  orphaned_at timestamptz,
  resolved_by uuid references users(id) on delete set null,
  resolved_at timestamptz,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status = 'resolved') = (resolved_at is not null)),
  unique (org_id, id),
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
-- The Comments panel and the orphan check: a document's threads by status; the per-document limit.
create index spec_comment_threads_document_idx on spec_comment_threads (org_id, document_id, status, created_at);
create index spec_comment_threads_project_idx on spec_comment_threads (org_id, project_id);
alter table spec_comment_threads enable row level security;
alter table spec_comment_threads force row level security;
create policy org_isolation on spec_comment_threads
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

create table spec_comments (
  id uuid primary key,
  org_id uuid not null,
  thread_id uuid not null,
  -- The order the comments of a thread arrived in (two replies at the same moment keep their order).
  seq bigint generated always as identity,
  -- The person, or the person the source acts for (an agent's, the MCP user, the token's owner).
  author_user_id uuid references users(id) on delete set null,
  source text not null check (source in ('person', 'agent', 'automation', 'mcp', 'api')),
  -- Agent run and model, MCP client, API token (SPC-04's badge details): from the authenticated caller, never a body.
  source_ref jsonb check (source_ref is null or (jsonb_typeof(source_ref) = 'object' and pg_column_size(source_ref) <= 2048)),
  -- Markdown, mentions written `@[Display Name](user:<uuid>)`. A deleted comment keeps its row (author and time) with
  -- an empty body and no mentions: nothing of its text is kept.
  body text not null check (length(body) <= 4000),
  mentions uuid[] not null default '{}' check (cardinality(mentions) <= 10),
  edited_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  check (deleted_at is null or (body = '' and cardinality(mentions) = 0)),
  foreign key (org_id, thread_id) references spec_comment_threads (org_id, id) on delete cascade
);
create index spec_comments_thread_idx on spec_comments (org_id, thread_id, seq);
-- A person's comments (their personal export, OPS-07).
create index spec_comments_author_idx on spec_comments (org_id, author_user_id);
alter table spec_comments enable row level security;
alter table spec_comments force row level security;
create policy org_isolation on spec_comments
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

-- When each person last opened a thread: its unread dot.
create table spec_comment_reads (
  org_id uuid not null,
  thread_id uuid not null,
  user_id uuid not null references users(id) on delete cascade,
  last_read_at timestamptz not null,
  primary key (org_id, thread_id, user_id),
  foreign key (org_id, thread_id) references spec_comment_threads (org_id, id) on delete cascade
);
alter table spec_comment_reads enable row level security;
alter table spec_comment_reads force row level security;
create policy org_isolation on spec_comment_reads
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
