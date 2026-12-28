-- migrate: no-transaction
-- MAP-4 (#1938): the indexes of 0483's column design_feature_id: one live design for each feature, and the foreign key's, deleted designs
-- too. Built concurrently, so that writes go on during the build, and dropped first, because a failed build leaves an invalid index.
drop index concurrently if exists spec_documents_design_feature_key;
create unique index concurrently spec_documents_design_feature_key on spec_documents (org_id, design_feature_id) where design_feature_id is not null and deleted_at is null;
drop index concurrently if exists spec_documents_design_feature_idx;
create index concurrently spec_documents_design_feature_idx on spec_documents (org_id, design_feature_id) where design_feature_id is not null;
