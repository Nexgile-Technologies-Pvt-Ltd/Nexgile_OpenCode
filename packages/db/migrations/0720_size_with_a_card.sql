-- MCH-10 (#2335): the size `gpu`, a workspace with one graphics card for itself (docs/cloud/workspaces-and-runners.md, "Sizes"): on a machine of the organisation
-- that has one, or in our cloud where the plan of the organisation names it (`cloud.gpu_size`).
--
-- Only checks that allow more: the release before never writes the word, and it comes only once somebody chose that size. Environments keep the three sizes without
-- a card.
alter table workspaces drop constraint workspaces_resource_class_check;
alter table workspaces add constraint workspaces_resource_class_check check (resource_class in ('small', 'medium', 'large', 'gpu')) not valid;
alter table workspaces validate constraint workspaces_resource_class_check;

alter table runner_instances drop constraint runner_instances_resource_class_check;
alter table runner_instances add constraint runner_instances_resource_class_check check (resource_class in ('small', 'medium', 'large', 'gpu')) not valid;
alter table runner_instances validate constraint runner_instances_resource_class_check;
