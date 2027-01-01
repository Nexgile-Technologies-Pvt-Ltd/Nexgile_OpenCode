-- DOR-8 (#2313): a label that somebody puts on an issue in Linear starts the coding agent too (CWK-6), so the tracker in which it was
-- asked may be `linear`.
--
-- Expand only: the release before this one writes no such row.
alter table work_item_label_starts drop constraint if exists work_item_label_starts_asked_in_check;
alter table work_item_label_starts
  add constraint work_item_label_starts_asked_in_check check (asked_in in ('jira_cloud', 'jira_datacenter', 'azure_devops', 'github_issues', 'gitlab_issues', 'linear')) not valid;
alter table work_item_label_starts validate constraint work_item_label_starts_asked_in_check;
