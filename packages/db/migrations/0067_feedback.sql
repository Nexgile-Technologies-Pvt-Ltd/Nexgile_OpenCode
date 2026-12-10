-- SAG-05: feedback and themes (apps/platform-api/src/feedback). One inbox per spec project for what people say after
-- a release: from a public web form, from a team's product through the API (a PLT-14 token with `feedback:write`),
-- from coding agents through MCP (`submit_feedback`), and from members in the app. Themes group the items and turn
-- into work items or specs; the `group_feedback` agent job proposes the grouping and a person accepts it.
--
-- feedback_items: `FB-<number>` per project, numbered in the order they arrive (feedback_counters). title 1 to 200
-- characters, body 1 to 10,000. source: web_form, api, mcp or member. submitter (who sent it):
--   { kind: 'member', userId } | { kind: 'external', name?, email? } | { kind: 'api_token', tokenId, userId }
--   | { kind: 'mcp_client', clientName, userId }
-- An outsider's name and email are personal data: shown only to people who may triage, never sent to a model, never
-- logged or audited, and removed by the daily `feedback.retention` job after FEEDBACK_SUBMITTER_RETENTION_DAYS (365).
-- The sender's IP address is never stored. metadata: a flat object of string, number and boolean values the sending
-- product knows (at most 4 KB as JSON; the handler checks it, the column allows twice that). status: new, triaged,
-- planned, done, declined or duplicate (duplicate_of names the item it repeats, in the same project).
--
-- feedback_themes: `THM-<number>` per project; status open, planned, shipped or archived.
--
-- feedback_counters: the next FB and THM number of each project. A number is taken with an upsert that returns the
-- previous value in the insert's transaction, so concurrent inserts never share a number.
--
-- feedback_links: an item or a theme linked to a spec or a work item (both ids, no foreign key: a link to something
-- deleted shows as deleted until someone removes it).
--
-- feedback_forms: a project's public form. token: 32 random bytes, base64url (the link `/f/<orgId>/<token>`);
-- Rotate link replaces it at once. Off until someone turns it on; anonymous posts allowed by default.
--
-- feedback_attachments: files of an item (at most 5), PLT-17 objects of their own class `feedback_attachment` (owner_ref
-- `feedback_item:<item id>`; not SPC-17's `spec_attachment`, whose sweep removes objects without a spec_attachments
-- row); a row goes with its object and its item.
--
-- theme_proposals: what a `group_feedback` agent job proposed for each item: an existing theme (theme_id) or a new one
-- (new_theme `{ ref, title, description }`, shared by the proposals of one job that name the same ref); open until a
-- person accepts or rejects it, stale when the item was triaged meanwhile.
--
-- People: created_by, updated_by and decided_by become null when the person is deleted (OPS-07 keeps the feedback
-- with the organisation; a member submitter whose account is gone shows as "Deleted user"). Tenant convention: org_id,
-- row-level security enabled and forced, the org_isolation and platform_roles policies, indexes starting with org_id.
-- Everything goes with its organisation and project.

create table feedback_themes (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  number integer not null check (number >= 1),
  title text not null check (char_length(title) between 1 and 200),
  description text check (char_length(description) <= 1000),
  status text not null default 'open' check (status in ('open', 'planned', 'shipped', 'archived')),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, project_id, number),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
alter table feedback_themes enable row level security;
alter table feedback_themes force row level security;
create policy org_isolation on feedback_themes
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feedback_themes as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);

create table feedback_items (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  number integer not null check (number >= 1),
  title text not null check (char_length(title) between 1 and 200),
  body text not null check (char_length(body) between 1 and 10000),
  source text not null check (source in ('web_form', 'api', 'mcp', 'member')),
  submitter jsonb not null check (jsonb_typeof(submitter) = 'object' and submitter->>'kind' in ('member', 'external', 'api_token', 'mcp_client') and octet_length(submitter::text) <= 2048),
  metadata jsonb not null default '{}' check (jsonb_typeof(metadata) = 'object' and octet_length(metadata::text) <= 8192),
  status text not null default 'new' check (status in ('new', 'triaged', 'planned', 'done', 'declined', 'duplicate')),
  theme_id uuid,
  duplicate_of uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (duplicate_of is null or status = 'duplicate'),
  check (duplicate_of is null or duplicate_of <> id),
  unique (org_id, id),
  unique (org_id, project_id, number),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, theme_id) references feedback_themes (org_id, id) on delete set null (theme_id),
  foreign key (org_id, duplicate_of) references feedback_items (org_id, id) on delete set null (duplicate_of)
);
-- The inbox, newest first, and its status filter (the issue's `(org_id, project_id, status)`).
create index feedback_items_org_id_project_id_number_idx on feedback_items (org_id, project_id, number desc);
create index feedback_items_org_id_project_id_status_idx on feedback_items (org_id, project_id, status, number desc);
-- A theme's items and counts.
create index feedback_items_theme_idx on feedback_items (org_id, theme_id) where theme_id is not null;
-- The form's daily count (web_form items of a project since midnight UTC).
create index feedback_items_web_form_idx on feedback_items (org_id, project_id, created_at) where source = 'web_form';
-- The retention job: outsiders' items that still hold a name or an email.
create index feedback_items_external_idx on feedback_items (org_id, created_at) where submitter->>'kind' = 'external' and (submitter ? 'name' or submitter ? 'email');
alter table feedback_items enable row level security;
alter table feedback_items force row level security;
create policy org_isolation on feedback_items
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feedback_items as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);

create table feedback_counters (
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  kind text not null check (kind in ('item', 'theme')),
  next_number integer not null default 1 check (next_number >= 1),
  primary key (org_id, project_id, kind),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
alter table feedback_counters enable row level security;
alter table feedback_counters force row level security;
create policy org_isolation on feedback_counters
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feedback_counters as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);

create table feedback_links (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  from_kind text not null check (from_kind in ('item', 'theme')),
  from_id uuid not null,
  to_kind text not null check (to_kind in ('spec', 'work_item')),
  to_id uuid not null,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, from_kind, from_id, to_kind, to_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
-- The items and themes that link to a spec or a work item.
create index feedback_links_to_idx on feedback_links (org_id, to_kind, to_id);
alter table feedback_links enable row level security;
alter table feedback_links force row level security;
create policy org_isolation on feedback_links
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feedback_links as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);

create table feedback_forms (
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  token text not null check (token ~ '^[A-Za-z0-9_-]{43}$'),
  enabled boolean not null default false,
  allow_anonymous boolean not null default true,
  intro text check (char_length(intro) <= 2000),
  updated_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, project_id),
  unique (org_id, token),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
alter table feedback_forms enable row level security;
alter table feedback_forms force row level security;
create policy org_isolation on feedback_forms
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feedback_forms as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);

create table feedback_attachments (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  item_id uuid not null,
  name text not null check (char_length(name) between 1 and 255),
  content_type text not null check (length(content_type) between 1 and 255),
  size_bytes integer not null check (size_bytes between 0 and 10485760),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  object_id uuid not null references objects(id) on delete cascade,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, item_id) references feedback_items (org_id, id) on delete cascade
);
create index feedback_attachments_item_idx on feedback_attachments (org_id, item_id, created_at);
alter table feedback_attachments enable row level security;
alter table feedback_attachments force row level security;
create policy org_isolation on feedback_attachments
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feedback_attachments as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);

create table theme_proposals (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  job_id uuid not null,
  item_id uuid not null,
  theme_id uuid,
  new_theme jsonb check (new_theme is null or (jsonb_typeof(new_theme) = 'object' and octet_length(new_theme::text) <= 8192)),
  state text not null default 'open' check (state in ('open', 'accepted', 'rejected', 'stale')),
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  check (theme_id is not null or new_theme is not null),
  unique (org_id, id),
  foreign key (org_id, job_id) references agent_jobs (org_id, id) on delete cascade,
  foreign key (org_id, item_id) references feedback_items (org_id, id) on delete cascade,
  foreign key (org_id, theme_id) references feedback_themes (org_id, id) on delete cascade
);
-- A job's proposals (the panel, Accept all), and an item's open ones.
create index theme_proposals_job_idx on theme_proposals (org_id, job_id);
create index theme_proposals_item_idx on theme_proposals (org_id, item_id) where state = 'open';
alter table theme_proposals enable row level security;
alter table theme_proposals force row level security;
create policy org_isolation on theme_proposals
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on theme_proposals as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
