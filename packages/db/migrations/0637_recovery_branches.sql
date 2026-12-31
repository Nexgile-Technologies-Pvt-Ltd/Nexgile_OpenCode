-- WHL-3 (#2246): up to six branches of a long recovery run write at the same time (docs/specs/recovery-runs.md#branches,
-- apps/platform-api/src/specs/recovery/course.ts).
--
-- recovery_features.page_name: what the page of the feature is called, settled before any branch writes, so that no two branches take one name
-- and a page can link to one that is not written yet; its design is `<page_name>-design`. Null: nobody writes it, or it has a page already.
--
-- recovery_documents.feature_id: the feature of the tree that the page is of. Each has one page and one design (the index of 0638). Null: a run without a
-- tree, or one from before this.
--
-- recovery_areas.max_cost_usd: what the whole branch may cost, when a person said so. Null: the budget of the run is its limit.
--
-- Expand only: nullable columns without a default.
alter table recovery_features add column page_name text check (page_name ~ '^[a-z0-9][a-z0-9-]{0,56}$');
alter table recovery_areas add column max_cost_usd numeric(12, 6) check (max_cost_usd > 0);
alter table recovery_documents add column feature_id uuid;
alter table recovery_documents add constraint recovery_documents_feature_fkey foreign key (org_id, feature_id) references recovery_features (org_id, id) on delete set null (feature_id) not valid;
alter table recovery_documents validate constraint recovery_documents_feature_fkey;
