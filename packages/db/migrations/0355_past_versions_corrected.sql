-- What a person changed in an entry of a document's history from before Nexgile (JSY-5, docs/specs/past-versions.md) before
-- they took it over. Before, a name or a day that the person had typed was said to stand in the original.
--
-- `corrected`: the fields the person changed (`version`, `datedOn`, `author`, `approvedBy`, `approvedOn`, `meaning`), empty when none.
alter table spec_past_versions add column corrected text[] not null default '{}';
alter table spec_past_versions add constraint spec_past_versions_corrected_check
  check (corrected <@ array['version', 'datedOn', 'author', 'approvedBy', 'approvedOn', 'meaning']) not valid;
alter table spec_past_versions validate constraint spec_past_versions_corrected_check;

-- Entries of before: a connected source names who made a version, never who approved it. A person wrote each approval.
update spec_past_versions
set corrected = array_remove(array[
  case when approved_by is not null then 'approvedBy' end,
  case when approved_on is not null then 'approvedOn' end,
  case when meaning is not null then 'meaning' end
], null)
where state = 'taken_over' and origin = 'source' and (approved_by is not null or approved_on is not null or meaning is not null);
