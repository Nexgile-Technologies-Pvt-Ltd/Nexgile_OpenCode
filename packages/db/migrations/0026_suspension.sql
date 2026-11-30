-- OPS-13 step 7: suspension of a person, an organisation or a workspace by an operator (`bun run admin suspend`,
-- apps/platform-api/src/admin/suspension.ts, docs/runbooks/abuse.md).
--
-- Each of the three gets when it was suspended, the operator's reason and the operator (an email address, kept with
-- the audit event as a security record, OPS-07's inventory). All three are set together and cleared together by
-- `unsuspend`; nothing is deleted. While `suspended_at` is set:
-- - a person cannot sign in (`/sign-in?error=account_suspended`), and their sessions were revoked when suspended;
-- - an organisation's routes answer 403 `org_suspended`, its gateway connections are closed and its runners stopped,
--   and none of its workspaces starts;
-- - a workspace's start and wake answer 403 `workspace_suspended`, and its runner was stopped.

alter table users
  add column suspended_at timestamptz,
  add column suspended_reason text check (length(suspended_reason) between 1 and 500),
  add column suspended_by text check (length(suspended_by) between 3 and 320),
  add constraint users_suspended_together check ((suspended_at is null) = (suspended_reason is null) and (suspended_at is null) = (suspended_by is null));

alter table organizations
  add column suspended_at timestamptz,
  add column suspended_reason text check (length(suspended_reason) between 1 and 500),
  add column suspended_by text check (length(suspended_by) between 3 and 320),
  add constraint organizations_suspended_together check ((suspended_at is null) = (suspended_reason is null) and (suspended_at is null) = (suspended_by is null));

alter table workspaces
  add column suspended_at timestamptz,
  add column suspended_reason text check (length(suspended_reason) between 1 and 500),
  add column suspended_by text check (length(suspended_by) between 3 and 320),
  add constraint workspaces_suspended_together check ((suspended_at is null) = (suspended_reason is null) and (suspended_at is null) = (suspended_by is null));
