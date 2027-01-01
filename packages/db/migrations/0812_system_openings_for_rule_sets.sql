-- MCH-12 (#2337), with the sets of rules of CTL-6 (#2386): a system of the company's own network is opened for a set of rules, besides for workspaces and repositories
-- (docs/cloud/inner-systems.md). Then it is open for each workspace that has this set, itself or through one of its repositories.
--
-- relay_system_openings.rule_set_id: the set. The opening goes with it, so a system that was open for a deleted set alone is closed.
--
-- 0813 builds the index.
--
-- Expand only: the release before this one makes rows with a workspace or a repository as before, and reads one with a set as open for nobody.
alter table relay_system_openings
  add column rule_set_id uuid,
  add constraint relay_system_openings_rule_set_fkey foreign key (org_id, rule_set_id) references org_rule_sets (org_id, id) on delete cascade,
  drop constraint relay_system_openings_check,
  add constraint relay_system_openings_for_one check (num_nonnulls(workspace_id, repository_id, rule_set_id) = 1);
