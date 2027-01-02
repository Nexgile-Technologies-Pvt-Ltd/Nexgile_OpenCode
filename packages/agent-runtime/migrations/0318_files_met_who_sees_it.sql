-- 0318_files_met_who_sees_it: which files over there a run has met (0309) is seen by whoever sees the run, as everything else that names one (0257, GRD-3).
-- There are digests alone in it, and no route shows them: this is the second wall.
create policy who_sees_it on files_met as restrictive for select
  using (not (case when (select current_setting('agent_runtime.hidden', true) <> '') then hides_run(area_id, run_id) else 0 end = 1));
