-- migrate: no-transaction
-- 0188_severities_index: what judges found within the last hours, for the alerts that ask it four times a minute (EVA-2, #2187).
drop index concurrently if exists quality_scores_bad_idx;
create index concurrently quality_scores_bad_idx on quality_scores (area_id, at) where severity is not null;
