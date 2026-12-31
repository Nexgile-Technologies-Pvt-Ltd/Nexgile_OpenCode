-- migrate: no-transaction
-- WHL-3 (#2246): the names of 0608, each once in its run, and one page and one design of each feature. Built while runs go on; a build that
-- failed leaves an index that is not valid, so it goes first.
drop index concurrently if exists recovery_features_page_key;
create unique index concurrently recovery_features_page_key on recovery_features (org_id, run_id, page_name) where page_name is not null;
drop index concurrently if exists recovery_documents_feature_key;
create unique index concurrently recovery_documents_feature_key on recovery_documents (org_id, feature_id, kind) where feature_id is not null;
