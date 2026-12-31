-- STP-3 (#2171): the designs of an organisation for the emails that people outside get (apps/platform-api/src/studio/mail-designs,
-- docs/agents/mail-designs.md).
--
-- studio_mail_designs: one design. `name` is what a package says (`design: suppliers`) and never changes. `draft` is what somebody has changed and not
-- taken into use yet, as JSON; null: nothing. `revision` counts every step, so that nobody overwrites or sends out what they did not see. `title`,
-- the two colours and `front` (the page of the organisation before ours) are of the draft, else of the version in use, so a list reads no pictures.
--
-- studio_mail_design_versions: each version that was taken into use, with its file. While `signed_at` is null it waits for the signature of a key that
-- stays with the customer; whoever takes it back deletes it, and its number is free again. A signed one never changes. `revision`: of the design, when it was taken.
-- `digest`: the SHA-256 of what was signed, by which a Runtime names the version.
--
-- studio_mail_fronts: the pages that may stand before ours, and why somebody has allowed each.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies,
-- keys and indexes starting with org_id. Expand only: three new tables.
create table studio_mail_designs (
  org_id uuid not null references organizations(id) on delete cascade,
  id uuid not null,
  name text not null check (name ~ '^[a-z][a-z0-9-]{0,63}$'),
  title text not null check (length(title) between 1 and 80),
  header_colour text not null check (header_colour ~ '^#[0-9a-fA-F]{6}$'),
  button_colour text not null check (button_colour ~ '^#[0-9a-fA-F]{6}$'),
  front text check (length(front) between 1 and 500),
  draft json check (octet_length(draft::text) <= 1000000),
  back_to integer check (back_to is null or (draft is not null and back_to between 1 and 1000000000)),
  revision integer not null default 1 check (revision >= 1),
  changed_by uuid references users(id) on delete set null,
  changed_at timestamptz not null,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null,
  primary key (org_id, id),
  unique (org_id, name)
);

create table studio_mail_design_versions (
  org_id uuid not null,
  design_id uuid not null,
  number integer not null check (number between 1 and 1000000000),
  revision integer not null check (revision >= 1),
  title text not null check (length(title) between 1 and 80),
  front text check (length(front) between 1 and 500),
  design json not null check (octet_length(design::text) <= 1000000),
  file bytea not null check (octet_length(file) <= 1000000),
  taken_by uuid references users(id) on delete set null,
  taken_at timestamptz not null,
  signed_by uuid references users(id) on delete set null,
  signed_at timestamptz,
  signed_with uuid,
  digest text check (digest ~ '^[0-9a-f]{64}$'),
  primary key (org_id, design_id, number),
  check ((signed_at is null) = (digest is null)),
  foreign key (org_id, design_id) references studio_mail_designs (org_id, id) on delete cascade,
  foreign key (org_id, signed_with) references studio_signing_keys (org_id, id)
);
create unique index studio_mail_design_versions_waiting on studio_mail_design_versions (org_id, design_id) where signed_at is null;
create index studio_mail_design_versions_digest on studio_mail_design_versions (org_id, digest) where digest is not null;

create table studio_mail_fronts (
  org_id uuid not null references organizations(id) on delete cascade,
  address text not null check (length(address) between 1 and 500),
  reason text not null check (length(reason) between 1 and 200),
  added_by uuid references users(id) on delete set null,
  added_at timestamptz not null,
  primary key (org_id, address)
);

do $$
declare name text;
begin
  foreach name in array array['studio_mail_designs', 'studio_mail_design_versions', 'studio_mail_fronts'] loop
    execute format('alter table %I enable row level security', name);
    execute format('alter table %I force row level security', name);
    execute format($p$create policy org_isolation on %I using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid)$p$, name);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', name);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', name);
    execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open()))', name);
  end loop;
end $$;
