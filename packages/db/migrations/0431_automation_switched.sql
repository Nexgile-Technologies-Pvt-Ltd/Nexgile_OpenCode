-- LRN-1 (#1930): who switched an automation on or off last, and when (apps/platform-api/src/automations/service.ts,
-- docs/specs/automations.md). Everybody on the project sees it beside the switch.
--
-- switched_at is null for an automation that nobody switched since this is kept; switched_by is null as well once the
-- person's account is gone. A pause that the service sets by itself (a failing automation) changes neither.
--
-- Expand only: two columns without a default; the release before this one writes neither.
alter table automations add column switched_by uuid references users(id) on delete set null;
alter table automations add column switched_at timestamptz;
