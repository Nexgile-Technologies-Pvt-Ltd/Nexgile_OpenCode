-- DGN-2 (#2257): the pages of the system's design that a long recovery run writes after its areas (docs/specs/recovery-runs.md, "The pages of the design"):
-- one for each part that runs, one for each piece that parts share, and the overview.
--
-- A page is a row of recovery_areas, so that it has what an area has: its place in the run, its chat, its tries, what it cost, what it proposed.
-- - page: which kind of page it is; null: an area of code, as every row from before.
-- - page_key: the part on the run's map (`recovery_runs.map`, `parts[].key`); 'overview' for the overview. A part has one page in a run.
-- - page_name: the file name of its document in this project. It is fixed when the row is made, so that other pages can link to it before it is written.
-- - suggested: what its answers suggested in a document that existed before.
--
-- Expand only: new columns. The index over them is in 0610.

alter table recovery_areas
  add column page text check (page in ('overview', 'part', 'piece')),
  add column page_key text check (char_length(page_key) between 1 and 300),
  add column page_name text check (page_name ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  add column suggested integer not null default 0 check (suggested >= 0),
  add constraint recovery_areas_page_whole check ((page is null) = (page_key is null) and (page is null) = (page_name is null));
