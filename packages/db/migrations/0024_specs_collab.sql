-- SPC-02: live co-editing of spec documents (apps/platform-api/src/specs/collab). The CRDT (Yjs) updates of each
-- document, the snapshots that compaction writes, which CRDT client id belongs to which person, and the single-use
-- tickets that open a collaboration socket.
--
-- Every table follows the tenant convention (org_id, row-level security enabled and forced, the org_isolation policy,
-- an index starting with org_id) and points at its document with a foreign key on (org_id, document_id), so rows go
-- with their document (SPC-01's purge) and can never name another organisation's document.

-- Append-only until compaction: a snapshot covers every update up to `upto_update_id`, and the compaction
-- transaction deletes those updates.
create table spec_document_updates (
  id bigint generated always as identity primary key,
  org_id uuid not null,
  document_id uuid not null,
  "update" bytea not null check (octet_length("update") between 1 and 8388608),
  actor_user_id uuid references users(id),
  source text not null check (source in ('person', 'server')),
  source_ref jsonb check (source_ref is null or jsonb_typeof(source_ref) = 'object'),
  created_at timestamptz not null default now(),
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade
);
create index spec_document_updates_document_idx on spec_document_updates (org_id, document_id, id);
alter table spec_document_updates enable row level security;
alter table spec_document_updates force row level security;
create policy org_isolation on spec_document_updates
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

-- The latest row of a document (highest upto_update_id) is the one a room loads.
create table spec_document_snapshots (
  id bigint generated always as identity primary key,
  org_id uuid not null,
  document_id uuid not null,
  -- 0: the first snapshot, seeded from the Markdown before any update.
  upto_update_id bigint not null check (upto_update_id >= 0),
  state bytea not null check (octet_length(state) <= 16777216),
  created_at timestamptz not null default now(),
  unique (document_id, upto_update_id),
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade
);
create index spec_document_snapshots_document_idx on spec_document_snapshots (org_id, document_id, upto_update_id desc);
alter table spec_document_snapshots enable row level security;
alter table spec_document_snapshots force row level security;
create policy org_isolation on spec_document_snapshots
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

-- Which person each CRDT client id of a document belongs to (SPC-06 shows authors from it).
create table spec_doc_clients (
  org_id uuid not null,
  document_id uuid not null,
  client_id bigint not null check (client_id >= 0),
  user_id uuid not null references users(id),
  first_seen_at timestamptz not null default now(),
  primary key (document_id, client_id),
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade
);
create index spec_doc_clients_org_id_document_idx on spec_doc_clients (org_id, document_id);
alter table spec_doc_clients enable row level security;
alter table spec_doc_clients force row level security;
create policy org_isolation on spec_doc_clients
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

-- Single use, 60 s: the SHA-256 of the ticket, never the ticket. Rows older than a day are deleted hourly.
create table spec_collab_tickets (
  ticket_hash text primary key check (ticket_hash ~ '^[0-9a-f]{64}$'),
  org_id uuid not null,
  document_id uuid not null,
  user_id uuid not null references users(id),
  session_id uuid not null,
  access text not null check (access in ('write', 'read')),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade
);
create index spec_collab_tickets_org_id_document_idx on spec_collab_tickets (org_id, document_id);
create index spec_collab_tickets_created_at_idx on spec_collab_tickets (created_at);
alter table spec_collab_tickets enable row level security;
alter table spec_collab_tickets force row level security;
create policy org_isolation on spec_collab_tickets
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
