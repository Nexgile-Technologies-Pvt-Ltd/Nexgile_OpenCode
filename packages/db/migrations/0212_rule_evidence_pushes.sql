-- RUL-1.2 (#994): evidence follows its code through pushes (apps/platform-api/src/specs/rule-evidence/pushes.ts,
-- docs/specs/rule-evidence.md).
--
-- requirement_source_code:
-- - seen_commit_sha: the newest head of the default branch at which the row was known to be right. A push compares with it,
--   so that a file nobody touched is not looked at. Null: `commit_sha` was not known to be on the default branch yet.
-- - now_*: of a row whose state is `changed`, what stands in the place of its lines: file, lines, commit and the lines
--   themselves (at most 20, credentials masked). `path`, `line_from`, `line_to`, `commit_sha` and `lines` stay as they were.
-- - changed_at: when a push changed them last, or took them away.
-- - commit_gone: a forced push took `commit_sha` out of the default branch: `lines` is all that is left of it.
--
-- Expand only: new columns, empty in every row.
alter table requirement_source_code
  add column seen_commit_sha text check (seen_commit_sha ~ '^(?:[0-9a-f]{40}|[0-9a-f]{64})$'),
  add column now_path text check (char_length(now_path) between 1 and 1024),
  add column now_commit_sha text check (now_commit_sha ~ '^(?:[0-9a-f]{40}|[0-9a-f]{64})$'),
  add column now_line_from integer check (now_line_from >= 1),
  add column now_line_to integer check (now_line_to >= now_line_from and now_line_to - now_line_from < 20),
  add column now_lines text check (char_length(now_lines) between 1 and 5000),
  add column changed_at timestamptz,
  add column commit_gone boolean not null default false;

alter table requirement_source_code add constraint requirement_source_code_now_with_changed
  check ((state = 'changed') = (now_lines is not null) and num_nonnulls(now_path, now_commit_sha, now_line_from, now_line_to, now_lines) in (0, 5)) not valid;
alter table requirement_source_code validate constraint requirement_source_code_now_with_changed;
