-- AUTO-2.1: an automation added from the Recommended catalogue records the entry and the entry's version then.
--
-- automations.recommended_id: the entry's id (`detect-code-drift`, RECOMMENDED_AUTOMATIONS of
-- packages/spec-model/src/automations/recommended.ts); null for an automation made from scratch.
-- automations.recommended_version: the entry's version the automation's action came from (an update to a newer version
-- of the entry raises it). Both set, or both null.
--
-- An entry's version rising past it is what shows Update available. Nothing here is customer content.
--
-- Expand only: two nullable columns with their checks.
alter table automations
  add column recommended_id text,
  add column recommended_version integer,
  add constraint automations_recommended_id_check check (recommended_id ~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*$' and char_length(recommended_id) <= 64),
  add constraint automations_recommended_version_check check (recommended_version > 0),
  add constraint automations_recommended_check check ((recommended_id is null) = (recommended_version is null));
