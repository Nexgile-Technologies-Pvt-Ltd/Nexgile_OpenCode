-- RPL-9: what has to be done to close the old system of a parity plan (apps/platform-api/src/specs/parity/closing,
-- docs/specs/close-old-system.md): its data, accounts, jobs, interfaces and so on, each with a proof, and what has to be done
-- years later.
--
-- parity_closings: one for a plan. read_only_project_id: the project of the old system when it is another one than the
-- plan's; while closed_at is set, everybody has at most the rights of a Viewer there (specs/authz.ts). switched_off_on: the
-- day people are told. open_reason: why it was closed although a point had no proof. proposal: the points the agent proposes,
-- until a person answers.
--
-- parity_closing_points: one thing to do. details: how long, why and where data is kept, who can read it, and who is on the
-- other side of an interface. sources: the passages it was found in (`{ documentId, quote }`). proof: a sentence, a link or a
-- file (`spec_attachments`, target `closing_point`); second_by: another person who looked at it.
--
-- parity_closing_dates: what has to be done later, asked of a role and not of a person. made_by: whether closing the system
-- made it, or a person. told_on: the last day its people were reminded. parity_closing_checks: each time it was done.
--
-- Expand only.
create table parity_closings (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  plan_id uuid not null,
  read_only_project_id uuid,
  version integer not null default 1 check (version >= 1),
  switched_off_on date,
  closed_at timestamptz,
  closed_by uuid references users(id) on delete set null,
  open_reason text check (char_length(open_reason) between 1 and 1000),
  proposal jsonb check (jsonb_typeof(proposal) = 'object'),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, plan_id),
  check ((closed_at is null) = (switched_off_on is null)),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, plan_id) references parity_plans (org_id, id) on delete cascade,
  foreign key (org_id, read_only_project_id) references spec_projects (org_id, id) on delete set null (read_only_project_id)
);
create index parity_closings_project_idx on parity_closings (org_id, project_id);
create index parity_closings_read_only_idx on parity_closings (org_id, read_only_project_id) where read_only_project_id is not null;
create index parity_closings_closed_by_idx on parity_closings (closed_by) where closed_by is not null;
create index parity_closings_created_by_idx on parity_closings (created_by) where created_by is not null;
alter table parity_closings enable row level security;
alter table parity_closings force row level security;
create policy org_isolation on parity_closings
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on parity_closings as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on parity_closings as permissive for select to nexgile_backup using (true);

create table parity_closing_points (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  closing_id uuid not null,
  version integer not null default 1 check (version >= 1),
  kind text not null check (kind in ('data_keep', 'data_delete', 'account', 'job', 'interface', 'certificate', 'licence', 'monitoring', 'document', 'test_system', 'other')),
  made_by text not null check (made_by in ('template', 'project', 'agent', 'person')),
  name text not null check (char_length(name) between 1 and 200),
  note text check (char_length(note) between 1 and 2000),
  unknown text check (char_length(unknown) between 1 and 1000),
  details jsonb not null default '{}' check (jsonb_typeof(details) = 'object'),
  sources jsonb not null default '[]' check (jsonb_typeof(sources) = 'array'),
  owner_id uuid references users(id) on delete set null,
  item_id uuid,
  proof_kind text check (proof_kind in ('text', 'link', 'file')),
  proof text check (char_length(proof) between 1 and 2000),
  proof_by uuid references users(id) on delete set null,
  proof_at timestamptz,
  second_by uuid references users(id) on delete set null,
  second_at timestamptz,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  check ((proof_kind is null) = (proof is null) and (proof_kind is null) = (proof_at is null) and (second_at is null or proof_at is not null)),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, closing_id) references parity_closings (org_id, id) on delete cascade,
  foreign key (org_id, item_id) references work_items (org_id, id) on delete set null (item_id)
);
create index parity_closing_points_closing_idx on parity_closing_points (org_id, closing_id, created_at, id);
create index parity_closing_points_project_idx on parity_closing_points (org_id, project_id);
create index parity_closing_points_item_idx on parity_closing_points (org_id, item_id) where item_id is not null;
create index parity_closing_points_owner_idx on parity_closing_points (owner_id) where owner_id is not null;
create index parity_closing_points_proof_by_idx on parity_closing_points (proof_by) where proof_by is not null;
create index parity_closing_points_second_by_idx on parity_closing_points (second_by) where second_by is not null;
create index parity_closing_points_created_by_idx on parity_closing_points (created_by) where created_by is not null;
alter table parity_closing_points enable row level security;
alter table parity_closing_points force row level security;
create policy org_isolation on parity_closing_points
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on parity_closing_points as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on parity_closing_points as permissive for select to nexgile_backup using (true);

create table parity_closing_dates (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  closing_id uuid not null,
  point_id uuid,
  version integer not null default 1 check (version >= 1),
  kind text not null check (kind in ('read_sample', 'delete', 'other')),
  made_by text not null check (made_by in ('closing', 'person')),
  name text not null check (char_length(name) between 1 and 200),
  due_on date not null,
  every_years smallint check (every_years between 1 and 10),
  role text not null check (role in ('owner', 'admin', 'editor')),
  told_on date,
  done_on date,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, closing_id) references parity_closings (org_id, id) on delete cascade,
  foreign key (org_id, point_id) references parity_closing_points (org_id, id) on delete set null (point_id)
);
create index parity_closing_dates_closing_idx on parity_closing_dates (org_id, closing_id);
create index parity_closing_dates_project_idx on parity_closing_dates (org_id, project_id);
create index parity_closing_dates_point_idx on parity_closing_dates (org_id, point_id) where point_id is not null;
create index parity_closing_dates_due_idx on parity_closing_dates (due_on, org_id, id) where done_on is null;
create index parity_closing_dates_created_by_idx on parity_closing_dates (created_by) where created_by is not null;
alter table parity_closing_dates enable row level security;
alter table parity_closing_dates force row level security;
create policy org_isolation on parity_closing_dates
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on parity_closing_dates as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on parity_closing_dates as permissive for select to nexgile_backup using (true);

create table parity_closing_checks (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  date_id uuid not null,
  due_on date not null,
  worked boolean not null,
  note text not null check (char_length(note) between 1 and 1000),
  done_by uuid references users(id) on delete set null,
  done_at timestamptz not null,
  second_by uuid references users(id) on delete set null,
  second_at timestamptz,
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, date_id) references parity_closing_dates (org_id, id) on delete cascade
);
create index parity_closing_checks_date_idx on parity_closing_checks (org_id, date_id, done_at desc);
create index parity_closing_checks_project_idx on parity_closing_checks (org_id, project_id);
create index parity_closing_checks_done_by_idx on parity_closing_checks (done_by) where done_by is not null;
create index parity_closing_checks_second_by_idx on parity_closing_checks (second_by) where second_by is not null;
alter table parity_closing_checks enable row level security;
alter table parity_closing_checks force row level security;
create policy org_isolation on parity_closing_checks
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on parity_closing_checks as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on parity_closing_checks as permissive for select to nexgile_backup using (true);

-- SPC-17's attachments take a point as their target (the file that proves it; no document of its own, like a work item's).
alter table spec_attachments drop constraint spec_attachments_target_type_check;
alter table spec_attachments add constraint spec_attachments_target_type_check check (target_type in ('document', 'comment', 'work_item', 'test_case', 'test_execution', 'test_bug', 'control_proof', 'closing_point'));
alter table spec_attachments drop constraint spec_attachments_check;
alter table spec_attachments add constraint spec_attachments_check check ((target_type in ('work_item', 'test_case', 'test_execution', 'test_bug', 'control_proof', 'closing_point')) = (document_id is null));

-- SGN-2's guests read a project that is read only, as its people do (packages/db/migrations/0211_guests.sql has the function's rules).
create or replace function guest_documents_of(p_org uuid, p_user uuid)
  returns table (org_id uuid, document_id uuid, project_id uuid, spec_id uuid, kind text, role text, guest_id uuid, email_domain text, ends_at timestamptz)
language sql stable security definer set search_path = pg_catalog, public as $$
  select distinct on (d.id) d.org_id, d.id, d.project_id, d.spec_id, d.kind,
    case when exists (select 1 from public.parity_closings c where c.org_id = gr.org_id and c.read_only_project_id = gr.project_id and c.closed_at is not null) then 'viewer' else gr.role end,
    g.guest_id, g.email_domain, gr.ends_at
  from public.guest_stays_of(p_org, p_user) g
  join public.org_guest_grants gr on gr.org_id = g.org_id and gr.guest_id = g.guest_id and gr.ended_at is null and gr.ends_at > now()
  join public.spec_projects p on p.org_id = gr.org_id and p.id = gr.project_id and p.archived_at is null
  -- two index reads a grant, not one join with `or`: that one reads every document of the project for every grant
  cross join lateral (
    select x.* from public.spec_documents x where x.org_id = gr.org_id and x.id = gr.document_id
    union all
    select x.* from public.spec_documents x where x.org_id = gr.org_id and x.spec_id = gr.spec_id) d
  left join public.specs s on s.org_id = d.org_id and s.id = d.spec_id
  where d.project_id = gr.project_id and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)
  order by d.id, case gr.role when 'approver' then 3 when 'commenter' then 2 else 1 end desc, gr.ends_at desc
$$;
