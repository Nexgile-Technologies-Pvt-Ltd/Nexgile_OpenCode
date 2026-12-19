-- DOC-1.2 (#695): a finished spec updates its features. apps/platform-api/src/specs/feature-updates.ts.
--
-- `specs.finished_at` is when the spec was last found finished (every phase approved, every work item Done or
-- Canceled, one Done at least: `specFinished`), null while it is not; `specs.finish_count` counts the times it was
-- (a reopened and finished again spec gets a new number). The `features.finish` subscriber of the spec's activity
-- sets them under the spec's row lock and, on each new finish, queues one `specs.feature_update` job per linked
-- feature (dedupe key `feature-update:<spec>:<feature>:<finish>`), so the same finish never updates a feature twice.
--
-- On `spec_feature_links`, what the latest finish did to the feature: `update_finish` (the finish it is for),
-- `update_state` (`queued`: its job is queued; `started`: the agent job `update_job_id` was made, its status is the
-- job's; `not_updated`: no agent job ran, `update_reason` says why, such as `feature_disabled`) and `update_at`.
-- `update_job_id` has no foreign key: the job row goes after a year (`specs.agent_job.retention`) and the link keeps
-- saying the feature was updated.
--
-- New nullable columns and a `not null default 0` integer are metadata only (no rewrite). Their checks allow every
-- existing row, so they are added `not valid` and validated afterwards (a scan that lets reads and writes go on).
-- The release before this one never reads or writes them. Expand only.
alter table specs add column if not exists finished_at timestamptz;
alter table specs add column if not exists finish_count integer not null default 0;
alter table specs drop constraint if exists specs_finish_count_check;
alter table specs add constraint specs_finish_count_check check (finish_count >= 0 and (finished_at is null or finish_count > 0)) not valid;
alter table specs validate constraint specs_finish_count_check;

alter table spec_feature_links add column if not exists update_finish integer;
alter table spec_feature_links add column if not exists update_state text;
alter table spec_feature_links add column if not exists update_reason text;
alter table spec_feature_links add column if not exists update_job_id uuid;
alter table spec_feature_links add column if not exists update_at timestamptz;
alter table spec_feature_links drop constraint if exists spec_feature_links_update_check;
alter table spec_feature_links add constraint spec_feature_links_update_check check (
  (update_finish is null or update_finish > 0)
  and (update_state is null or update_state in ('queued', 'started', 'not_updated'))
  and ((update_state is null) = (update_finish is null))
  and ((update_state is null) = (update_at is null))
  and (update_reason is null or (update_state = 'not_updated' and update_reason ~ '^[a-z][a-z0-9_]{0,39}$'))
  and (update_job_id is null or update_state = 'started')
) not valid;
alter table spec_feature_links validate constraint spec_feature_links_update_check;
