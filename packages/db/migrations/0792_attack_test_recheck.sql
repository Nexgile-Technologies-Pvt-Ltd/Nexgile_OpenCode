-- SCN-6 (#2361): a run can re-check the holes of an earlier run after a repair — "run only that test again". recheck_findings: the findings in the list this run
-- re-checks; a hole of one that the run no longer gets in by closes as repaired. Empty for an ordinary run, which never closes a finding. Expand only.
alter table attack_tests add column recheck_findings uuid[] not null default '{}';
