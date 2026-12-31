-- WHL-7 (#2250): the branches of a long recovery run about a product without code (apps/platform-api/src/specs/recovery, docs/specs/recovery-runs.md,
-- "A product without code").
--
-- recovery_documents.kind: `product` is a page of the product itself (its problem, its users, its measures, its limits). One answer writes these before any
-- feature. Such a page is of no feature, so its feature_id is null; its name is that of the starter document.
--
-- recovery_areas.repository_name: empty for a branch of a product that has no repository.
--
-- Expand only: both checks allow more than before.
alter table recovery_documents drop constraint recovery_documents_kind_check;
alter table recovery_documents add constraint recovery_documents_kind_check check (kind in ('feature', 'system_design', 'product')) not valid;
alter table recovery_documents validate constraint recovery_documents_kind_check;
alter table recovery_areas drop constraint recovery_areas_repository_name_check;
alter table recovery_areas add constraint recovery_areas_repository_name_check check (char_length(repository_name) <= 300) not valid;
alter table recovery_areas validate constraint recovery_areas_repository_name_check;
