-- DFT-6: the offer to tell a project when its code and its documents say different things (docs/specs/drift-checks.md, "Switching the checks
-- on") comes once for each repository. checks_asked_at: when a person last answered it while this repository was connected; null: nobody was
-- asked about it yet.
alter table spec_project_repositories add column checks_asked_at timestamptz;
