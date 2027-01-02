-- GRF-1 (#2451): where the boxes of the graph of the company map stand (docs/cloud/company-map-graph.md), for everybody in the organisation.
--
-- company_map_places: one box in one way to group the graph. view: none, or by what it is grouped. key: the entry (`object/order`), or a group (`group/Sales`), whose x is its
--   place in the order of the groups. x, y: its middle in the picture; in a group, counted from the corner of the group. A place says that there is an entry or a group with
--   this name, so whoever reads the table gives out only those of entries that the person may see (apps/platform-api/src/company-map/graph/places.ts).
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys starting with org_id.
-- Without a reference to the entry: a group is none, and a place without its entry is given to nobody. Expand only: a new table that the release before this one does not know.
create table company_map_places (
  org_id uuid not null references organizations (id) on delete cascade,
  view text not null check (view in ('none', 'source', 'area', 'owner')),
  key text not null check (char_length(key) between 1 and 300),
  x integer not null check (abs(x) <= 1000000),
  y integer not null check (abs(y) <= 1000000),
  updated_at timestamptz not null default now(),
  primary key (org_id, view, key)
);

alter table company_map_places enable row level security;
alter table company_map_places force row level security;
create policy org_isolation on company_map_places using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on company_map_places as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on company_map_places as permissive for select to nexgile_backup using (true);
create policy guest_limit on company_map_places as restrictive for select to nexgile_app using ((select public.guest_open()));
