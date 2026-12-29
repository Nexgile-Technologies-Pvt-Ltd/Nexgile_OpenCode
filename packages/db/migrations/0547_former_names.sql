-- QAL (#1865): an address of before leads to a thing that has another name now (docs/specs/getting-started.md, "Rename, delete and restore").
--
-- The short name of a feature, a design, a product document or a skill, and the key of a project, stand in addresses: in a mail, in a bookmark, in a
-- chat; an automation names a skill by it. former_names and former_keys hold what the thing was called before, the last one at the end, at most 20.
-- What is called so now always comes first, so a name is free again as soon as it was given up.
--
-- Expand only: two columns with a constant default. The release before this one does not write them, so what is renamed by it is not remembered.
alter table spec_documents add column former_names text[] not null default '{}';
alter table spec_projects add column former_keys text[] not null default '{}';
alter table spec_documents add constraint spec_documents_former_names_check check (cardinality(former_names) <= 20) not valid;
alter table spec_projects add constraint spec_projects_former_keys_check check (cardinality(former_keys) <= 20) not valid;
alter table spec_documents validate constraint spec_documents_former_names_check;
alter table spec_projects validate constraint spec_projects_former_keys_check;
