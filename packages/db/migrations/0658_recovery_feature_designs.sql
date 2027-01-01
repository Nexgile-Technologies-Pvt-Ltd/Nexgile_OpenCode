-- DGN-3 (#2258): a long recovery run writes a design for each feature after its areas (docs/specs/recovery-runs.md, "The designs of the features").
--
-- recovery_areas.page `features`: the row writes the designs of the features that one area of the run proposed. Its page_key names that area, and its
-- page_name is the file name of no document: each design is named after its feature. It takes the places of that area, and an area of features that are
-- only planned, or of a product without code, has none.
--
-- Expand only: one more word for a kind, and one more row that may have no places.

alter table recovery_areas drop constraint recovery_areas_page_check;
alter table recovery_areas add constraint recovery_areas_page_check check (page in ('overview', 'part', 'piece', 'features')) not valid;
alter table recovery_areas validate constraint recovery_areas_page_check;

alter table recovery_areas drop constraint recovery_areas_paths_check;
alter table recovery_areas add constraint recovery_areas_paths_check
  check (jsonb_typeof(paths) = 'array' and jsonb_array_length(paths) between (case when branch is null and page is distinct from 'features' then 1 else 0 end) and 1000 and octet_length(paths::text) <= 4194304) not valid;
alter table recovery_areas validate constraint recovery_areas_paths_check;
