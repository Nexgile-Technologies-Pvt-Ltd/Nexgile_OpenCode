-- SPC-12 on every host: pull requests of GitLab, Azure DevOps and Bitbucket move work items as GitHub's do, and the history
-- of an item and of its project says which of them did. The constraints are added without a look at the rows that are there and
-- checked after it, so neither table is held while it is read.

alter table work_item_events drop constraint work_item_events_source_check;
alter table work_item_events add constraint work_item_events_source_check
  check (source in ('person', 'agent', 'automation', 'mcp', 'api', 'tasks_md', 'github', 'gitlab', 'azure_devops', 'bitbucket', 'system', 'tracker')) not valid;
alter table work_item_events validate constraint work_item_events_source_check;

alter table spec_activity drop constraint spec_activity_source_check;
alter table spec_activity add constraint spec_activity_source_check
  check (source in ('person', 'agent', 'automation', 'mcp', 'api', 'github', 'gitlab', 'azure_devops', 'bitbucket', 'system')) not valid;
alter table spec_activity validate constraint spec_activity_source_check;
