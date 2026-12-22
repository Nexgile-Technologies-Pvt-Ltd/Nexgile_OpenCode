-- DSI-3: a design document's ```integration block, the sheet of an outside system, is a third kind of the project's
-- registry (apps/platform-api/src/specs/design-docs/registry.ts), beside a component and a data model (0102). Its
-- `details` hold what the sheet says: customer content like the text it comes from, never a credential (a sheet with
-- one is not indexed).
--
-- Expand only: every row there is passes the new check, which is added `not valid` and validated afterwards. The
-- release before writes the two kinds it knows.
alter table spec_design_components drop constraint if exists spec_design_components_kind_check;
alter table spec_design_components add constraint spec_design_components_kind_check
  check (kind in ('component', 'model', 'integration')) not valid;
alter table spec_design_components validate constraint spec_design_components_kind_check;
