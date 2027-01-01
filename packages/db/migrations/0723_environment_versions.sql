-- MCH-4 (#2329): the version that new workspaces keep to, and what each build holds (apps/platform-api/src/environments, docs/cloud/environments.md).
--
-- environments.pinned_number: "use this version again". New workspaces start from that build, however many newer ones are good, until somebody takes the
-- pin out; its copy is never cleaned up while it is pinned. The key holds the pin to a build of the same environment.
-- environment_builds.packages: the packages of a good build as [ecosystem, name, version, 1 when the project itself asks for it], for the comparison of two
-- versions; null for a build of before, or of an older image of the machines.
--
-- Expand only: columns that are null in every row of before. The key is added without a check of the rows and checked afterwards.
alter table environments add column pinned_number integer;
alter table environments add column pinned_by uuid references users (id) on delete set null;
alter table environments add column pinned_at timestamptz;
alter table environments add constraint environments_pinned_check check ((pinned_number is null) = (pinned_at is null) and (pinned_by is null or pinned_number is not null)) not valid;
alter table environments validate constraint environments_pinned_check;
alter table environments add constraint environments_pinned_fkey
  foreign key (org_id, id, pinned_number) references environment_builds (org_id, environment_id, number) not valid;
alter table environments validate constraint environments_pinned_fkey;

alter table environment_builds add column packages jsonb;
alter table environment_builds add constraint environment_builds_packages_check check (packages is null or jsonb_typeof(packages) = 'array') not valid;
alter table environment_builds validate constraint environment_builds_packages_check;
