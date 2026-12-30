-- migrate: no-transaction
-- FIN (#1979): six indexes on tables that people write to. The first copies of 0511, 0539, 0543, 0544 and 0565 built them inside their
-- transactions, which holds up every write to the table for the whole build, and the check before a release refuses that. No release had run
-- those copies. A developer's database that did has the indexes already, and a build that failed leaves one that is not valid: so each goes
-- first, and is built anew while people go on writing.
--
-- 0511: whose meetings are looked for next.
drop index concurrently if exists connected_system_people_look_idx;
create index concurrently connected_system_people_look_idx on connected_system_people (next_look_at) where next_look_at is not null;
-- 0539: a release that is signed again, for the release that it names.
drop index concurrently if exists studio_releases_again;
create index concurrently studio_releases_again on studio_releases (org_id, again_of) where again_of is not null;
-- 0539: one open request for the next version of a project, and beside it one to sign something again. Until here the index of 0365 holds,
-- which knows only the first kind.
drop index concurrently if exists studio_releases_open;
create unique index concurrently studio_releases_open on studio_releases (org_id, project_id, for_tests, (again_of is not null)) where state in ('asked', 'approved');
-- 0543: the tries that used an example of a right answer.
drop index concurrently if exists studio_tries_examples;
create index concurrently studio_tries_examples on studio_tries (org_id, project_id) where examples <> '{}';
-- 0544: the projects that came out of a project of another organisation's.
drop index concurrently if exists studio_project_origins_given;
create index concurrently studio_project_origins_given on studio_project_origins (given_id) where given_id is not null;
-- 0565: the organisations that use no AI, which every instance reads with the feature flags every 10 seconds.
drop index concurrently if exists org_ai_policies_without_ai;
create index concurrently org_ai_policies_without_ai on org_ai_policies (org_id) where not uses_ai;
