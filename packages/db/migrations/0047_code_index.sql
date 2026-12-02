-- SAG-07: the hosted code index of each repository a workspace checks out (apps/platform-api/src/code-index). The
-- runner keeps the index itself, on the workspace volume; platform-api keeps only what its status route and push
-- refresh need, on PLT-07's workspace_repositories row (org_id, row-level security and the org_isolation policy
-- already there, so the new columns need nothing more). The values are operational: no file path, no code, and an
-- error is a code with a fixed sentence (OPS-07). They go with the row, that is with the workspace.

alter table workspace_repositories
  -- The commit the runner's index answers from, as its last status said (40 or 64 lower-case hex).
  add column index_commit text check (index_commit ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  -- The newest commit pushed to the default branch while the runner was stopped; cleared once a status shows it.
  add column index_pending_commit text check (index_pending_commit ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  -- Pushes since the runner stopped (the status line's "2 pushes since"); 0 once the pending commit is cleared.
  add column index_pending_pushes int not null default 0 check (index_pending_pushes >= 0),
  -- The runner's last status of the repository's index (state, counts, commit, lastError code and sentence), with
  -- the runner's folder and Git's own text left out; at most 4 KB.
  add column index_status jsonb check (index_status is null or (jsonb_typeof(index_status) = 'object' and pg_column_size(index_status) <= 4096)),
  add column index_updated_at timestamptz;
