-- WHL-6 (#2249): whoever starts a long recovery run says which documents of Knowledge it does not read (docs/specs/recovery-runs.md, "The start").
--
-- recovery_runs.left_out: `{"files": [ids], "sources": [ids]}`, the files, and the sources with every file that is copied from them, now and while the
-- run goes on. None of its agents gets them. Null: nobody left anything out.
--
-- Expand only: a column that a program from before does not know.

alter table recovery_runs add column left_out jsonb;
alter table recovery_runs add constraint recovery_runs_left_out_check
  check (left_out is null or (jsonb_typeof(left_out -> 'files') = 'array' and jsonb_typeof(left_out -> 'sources') = 'array' and octet_length(left_out::text) <= 65536)) not valid;
alter table recovery_runs validate constraint recovery_runs_left_out_check;
