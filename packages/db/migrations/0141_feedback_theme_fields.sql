-- FB-2 (#778): a theme ready to plan from (apps/platform-api/src/feedback/). Besides its title, description and status
-- a theme now says what kind of ask it is (`type`: bug, feature request, enhancement or other; null until someone sets
-- it), how important it is (`priority`, the work item priorities, `none` until set), which feature document of the
-- project it concerns (`feature_id`, DOC-1), who owns it (`assignee_id`, a project member who may triage feedback; the
-- API checks it), its labels (the project's work item labels, `feedback_theme_labels`), and a short brief of the
-- evidence (`brief`, Markdown, at most 8 KB of UTF-8, which FB-3's skills update as suggestions).
--
-- A deleted person leaves the theme unassigned (`set null`); a feature document removed for good leaves it without a
-- feature (`set null (feature_id)`; a feature moved to the trash stays set and is not shown); a deleted label leaves
-- its themes (`cascade` on the link). Tenant convention: org_id, row-level security enabled and forced, the
-- org_isolation, platform_roles and backup_read policies, keys starting with org_id. Expand only: nullable columns or a
-- constant default that nothing before this release reads, a new table; the foreign key is added `not valid` and
-- validated afterwards.
alter table feedback_themes add column type text check (type in ('bug', 'feature_request', 'enhancement', 'other'));
alter table feedback_themes add column priority text not null default 'none' check (priority in ('urgent', 'high', 'medium', 'low', 'none'));
alter table feedback_themes add column feature_id uuid;
alter table feedback_themes add column assignee_id uuid references users (id) on delete set null;
alter table feedback_themes add column brief text check (octet_length(brief) between 1 and 8192);
alter table feedback_themes
  add constraint feedback_themes_feature_fk foreign key (org_id, feature_id) references spec_documents (org_id, id) on delete set null (feature_id) not valid;
alter table feedback_themes validate constraint feedback_themes_feature_fk;
-- A feature's themes (its Connected tab, the themes list's Feature filter).
create index feedback_themes_feature on feedback_themes (org_id, feature_id) where feature_id is not null;

create table feedback_theme_labels (
  org_id uuid not null,
  theme_id uuid not null,
  label_id uuid not null,
  primary key (org_id, theme_id, label_id),
  foreign key (org_id, theme_id) references feedback_themes (org_id, id) on delete cascade,
  foreign key (org_id, label_id) references work_item_labels (org_id, id) on delete cascade
);
-- The themes of a label (the themes list's Label filter, and a label's deletion).
create index feedback_theme_labels_label_idx on feedback_theme_labels (org_id, label_id);
alter table feedback_theme_labels enable row level security;
alter table feedback_theme_labels force row level security;
create policy org_isolation on feedback_theme_labels
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feedback_theme_labels as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on feedback_theme_labels as permissive for select to nexgile_backup using (true);
