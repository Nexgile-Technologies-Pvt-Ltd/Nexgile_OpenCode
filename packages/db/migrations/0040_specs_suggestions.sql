-- SPC-04: tracked suggestions (apps/platform-api/src/specs/suggestions.ts). One row per suggestion; the change itself
-- is marks in the document's CRDT (`suggestionInsert` and `suggestionDelete` with `suggestionId` = `id`), so the
-- Markdown copy holds the text as if every pending suggestion were rejected.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation policy, indexes starting with
-- org_id. Rows go with their document and their project (SPC-01's purge, through the foreign keys' cascades). The
-- author and the decider are set to null when the person is deleted (OPS-07); the suggestion stays.

create table spec_suggestions (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  document_id uuid not null,
  -- The person, or the person the source acts for (an agent's, an automation's run-as person, the MCP user, the
  -- token's owner).
  author_user_id uuid references users(id) on delete set null,
  source text not null check (source in ('person', 'agent', 'automation', 'mcp', 'api')),
  -- Agent run and model (SAG-01), automation and run (SAG-04), MCP client name and version (HND-01), API token id
  -- and name (PLT-14): set from the authenticated caller, never from a request body.
  source_ref jsonb check (source_ref is null or (jsonb_typeof(source_ref) = 'object' and pg_column_size(source_ref) <= 2048)),
  -- `<source>:<what the source is>` (the token, the MCP client, the agent run, the automation): the hourly pause of a
  -- source in a document counts by it.
  source_key text not null check (length(source_key) between 1 and 300),
  kind text not null check (kind in ('insert', 'delete', 'replace')),
  -- CRDT relative positions of the start and end, and a text quote (exact, prefix, suffix: at most 4,000, 64 and 64
  -- characters).
  anchor jsonb not null check (jsonb_typeof(anchor) = 'object' and pg_column_size(anchor) <= 65536),
  -- For the panel, history and notifications: the first 16 KB of each (`truncated` when either was cut); the
  -- document holds the full text. after_sha256 is the SHA-256 of the whole proposed text, for the bulk check of
  -- "changed after it was proposed".
  before_text text not null default '' check (octet_length(before_text) <= 16384),
  after_text text not null default '' check (octet_length(after_text) <= 16384),
  after_sha256 text check (after_sha256 ~ '^[0-9a-f]{64}$'),
  truncated boolean not null default false,
  note text check (length(note) <= 2000),
  -- What the person who accepted or rejected it wrote (at most 2,000 characters).
  decision_note text check (length(decision_note) <= 2000),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'rejected', 'outdated', 'withdrawn')),
  -- When the suggestion's marks were first seen in the document: a suggestion whose marks were never seen is not
  -- outdated yet (a writer's marks can arrive after its record).
  marks_seen_at timestamptz,
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status in ('pending', 'outdated')) = (decided_at is null)),
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
-- The panel and the materialize handler: a document's pending suggestions; the pending-count limit.
create index spec_suggestions_document_idx on spec_suggestions (org_id, document_id, status, created_at);
-- The hourly pause: what one source created in a document.
create index spec_suggestions_source_idx on spec_suggestions (org_id, document_id, source_key, created_at);
create index spec_suggestions_project_idx on spec_suggestions (org_id, project_id);
alter table spec_suggestions enable row level security;
alter table spec_suggestions force row level security;
create policy org_isolation on spec_suggestions
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
