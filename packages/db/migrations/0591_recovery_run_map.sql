-- DGN-1 (#2256): the map of the system that a long recovery run draws before it writes (docs/specs/recovery-runs.md, "The map of the system").
--
-- recovery_runs.map: what the run knows of the parts of the system and how far it is with them: the parts that the build and start files of the
-- repositories show (`parts`: names, kinds, folders, what uses what), what may be missing (`notRead`, `hidden`, `broken`), what the agent answered
-- (`said`: with the lines that it quotes as evidence, until they are looked up) and what became of it (`drawn`). It holds no address. Null: a run
-- from before, one that only checks rules, and one of an organisation without `specs.full_depth`.
--
-- recovery_jobs.kind `map`: the answer that looks for the parts which no build file shows.
--
-- Expand only: a new column, and one more word for a kind.

alter table recovery_runs add column map jsonb check (jsonb_typeof(map) = 'object' and octet_length(map::text) <= 4194304);

alter table recovery_jobs drop constraint recovery_jobs_kind_check;
alter table recovery_jobs add constraint recovery_jobs_kind_check check (kind in ('area', 'merge', 'sources', 'map')) not valid;
alter table recovery_jobs validate constraint recovery_jobs_kind_check;
