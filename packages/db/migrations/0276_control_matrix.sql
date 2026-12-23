-- SCP-7.2 (docs/specs/controls.md): what a proposed requirement rests on, and the controls of a frozen release.
--
-- demand_requirements.quote: the sentence of a requirement or of a section that led the agent to the demand, in the
--   document's own words of that moment. Null for a criterion or a rule (`anchor_text` is that sentence), and for a
--   requirement a person linked. Null for the rows from before this change: they were proposed without one.
-- spec_release_records.section: 'controlLists' are the lists of controls of the project when the release was frozen, and
--   'controls' their controls with the state, the requirements with their tests, the proofs and the people (by id). Each
--   row of 'controls' holds controls of one list. An older release has none.
--
-- Rollback: delete the rows of the two sections, set the old check again, drop the column.
alter table demand_requirements add column quote text check (char_length(quote) between 1 and 1000);

alter table spec_release_records drop constraint spec_release_records_section_check;
alter table spec_release_records add constraint spec_release_records_section_check
  check (section in ('specs', 'workItems', 'testCases', 'featureLinks', 'sources', 'openPoints', 'controlLists', 'controls'));
