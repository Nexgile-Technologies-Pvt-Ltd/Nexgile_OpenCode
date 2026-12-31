-- EVA-6 (#2191): test sets out of many real runs, as a connected Runtime sends them (apps/platform-api/src/studio/tests/runs,
-- docs/agents/test-sets.md). Two people of the Runtime have agreed to each set, and made-up data stands in the place of everybody's.
--
-- studio_test_sets: `tests_kind` may be `runs`: the cases are whole runs of the package, and `tests_id` is its name. sent_id: the set as the
-- Runtime has it, so that a part that comes twice is known again; null for a set of a file and for the copy of a branch. sent: where it comes
-- from and what was replaced there (`{runtimeId, runtime, package, replaced, moved, tests}`). is_whole: false while parts of it still come; no
-- page shows it before. asked_for, asked_by, asked_at: somebody proposes to take the cases that are decided into the project, as rows of the set
-- or as files of the package; null when nothing waits. answered, answered_by, answered_at, answered_cases, answered_version: what became of the
-- last proposal.
--
-- studio_test_cases: `because` may be `to_look_at` (nobody has said whether the run was right) and `was_wrong` (it was not, and nobody has said
-- yet what would have been). run: of a real run (`{test, says, version, digest, note, made}`); its input is in `input`, and in `test` too when it is
-- longer than what `input` shows. waits: nobody has taken the case into the project yet, so it is no test of it. path: it was taken over
-- as this file of the package.
--
-- Expand only: columns that are null, or a constant, in every row of before, and two checks that allow more, added `not valid` and validated.
alter table studio_test_sets
  add column sent_id uuid,
  add column sent json check (octet_length(sent::text) <= 65536),
  add column is_whole boolean not null default true,
  add column asked_for text check (asked_for in ('rows', 'files')),
  add column asked_by uuid references users(id) on delete set null,
  add column asked_at timestamptz,
  add column answered text check (answered in ('accepted', 'declined')),
  add column answered_by uuid references users(id) on delete set null,
  add column answered_at timestamptz,
  add column answered_cases integer check (answered_cases between 0 and 10000),
  add column answered_version integer check (answered_version between 1 and 5000),
  drop constraint studio_test_sets_tests_kind_check,
  add constraint studio_test_sets_tests_kind_check check (tests_kind in ('rule', 'agent', 'workflow', 'runs')) not valid,
  add constraint studio_test_sets_proposal_check check ((asked_for is null) = (asked_at is null) and (asked_for is not null or asked_by is null)) not valid,
  add constraint studio_test_sets_answer_check check ((answered is null) = (answered_at is null)) not valid,
  add constraint studio_test_sets_whole_check check (is_whole or sent_id is not null) not valid;
alter table studio_test_sets validate constraint studio_test_sets_tests_kind_check;
alter table studio_test_sets validate constraint studio_test_sets_proposal_check;
alter table studio_test_sets validate constraint studio_test_sets_answer_check;
alter table studio_test_sets validate constraint studio_test_sets_whole_check;

alter table studio_test_cases
  add column run json check (octet_length(run::text) <= 8388608),
  add column waits boolean not null default false,
  add column path text check (length(path) between 1 and 255),
  drop constraint studio_test_cases_because_check,
  add constraint studio_test_cases_because_check check (because in ('two_decisions', 'rule_differs', 'to_look_at', 'was_wrong')) not valid,
  add constraint studio_test_cases_of_runs_check check (run is not null or (not waits and path is null)) not valid,
  add constraint studio_test_cases_as_file_check check (path is null or (not waits and state = 'ready' and not locked)) not valid;
alter table studio_test_cases validate constraint studio_test_cases_because_check;
alter table studio_test_cases validate constraint studio_test_cases_of_runs_check;
alter table studio_test_cases validate constraint studio_test_cases_as_file_check;
