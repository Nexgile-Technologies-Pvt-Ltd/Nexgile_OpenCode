-- A frozen release may record the lists of controls again (SCP-7.2, #1058).
--
-- 0276 allowed the sections `controlLists` and `controls` in `spec_release_records`. 0284 (SCP-11) replaced that check to
-- allow `requirementScope` and named only the sections from before 0276, so a release of a project with controls could not
-- be frozen. This is the check with all nine sections. It allows more than the one before it, so no row is refused.
--
-- Rollback: delete the rows of the two sections, set the check of 0284 again.
alter table spec_release_records drop constraint spec_release_records_section_check;
alter table spec_release_records add constraint spec_release_records_section_check
  check (section in ('specs', 'workItems', 'testCases', 'featureLinks', 'sources', 'openPoints', 'controlLists', 'controls', 'requirementScope')) not valid;
alter table spec_release_records validate constraint spec_release_records_section_check;
