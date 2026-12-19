-- AUTO-3: several triggers per automation, and Test runs.
--
-- automations.triggers: the automation's triggers in the order the person set them, one to five, each the shape of
-- AutomationTrigger (packages/platform-client/src/automations.ts), checked by the service before it is stored. The
-- service writes `trigger` as the first of them, so a release from before AUTO-3 reads the automation as it did. Null,
-- or a first trigger other than `trigger` (that older release changed `trigger` since), means `[trigger]`: the
-- service reads `AUTOMATION_TRIGGERS_SQL` (apps/platform-api/src/automations/store.ts), never the column alone.
--
-- automation_runs.test: a person's Test of the automation on a real record. It does not count towards the automation's
-- runs per day, and what it writes says "Test run".
--
-- Nothing here is customer content beyond what `trigger` holds already (ids, kinds, statuses, a cron expression).
--
-- Expand only: a nullable column with its check, and a column with a default.
alter table automations
  add column triggers jsonb,
  add constraint automations_triggers_check check (
    triggers is null
    or (jsonb_typeof(triggers) = 'array' and jsonb_array_length(triggers) between 1 and 5 and octet_length(triggers::text) <= 40960)
  );

alter table automation_runs
  add column test boolean not null default false;
