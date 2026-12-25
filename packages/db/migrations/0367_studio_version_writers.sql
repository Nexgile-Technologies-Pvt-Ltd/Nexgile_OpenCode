-- Whose words came into a version from outside the package (STU-8, #1481; docs/agents/studio-releases.md, "The second person").
--
-- An entry of the business map can wait outside the package while people write it. Its approval makes the version, so `created_by` is who
-- approved it and not who wrote it.
--
-- written_by: everybody else whose words this version brought in: who wrote the entry outside, and who put in what a program found. None of
-- them approves the release. Null in it: somebody whose account is deleted.
alter table studio_versions add column written_by uuid[] not null default '{}';

-- Approvals of before: who had changed, taken, given or brought back the entry outside, and who approved it, because nobody knows who put in
-- what a program found. An approval brought its entry in when the version before it had no such file.
update studio_versions v set written_by = came.people
from (
  select d.org_id, d.project_id, d.version, array_agg(distinct w.person_id) as people
  from studio_map_decisions d
  join studio_files f on f.org_id = d.org_id and f.project_id = d.project_id and f.from_version = d.version and f.path = 'ontology/' || d.kind || 's/' || d.entry_id || '.yaml'
  join studio_map_decisions w on w.org_id = d.org_id and w.project_id = d.project_id and w.kind = d.kind and w.entry_id = d.entry_id and w.person_id is not null
    and (w.id = d.id or (w.version is null and w.decision in ('approve', 'change', 'give', 'take', 'bring_back') and (w.decided_at, w.id) < (d.decided_at, d.id)))
  where d.decision = 'approve' and d.version is not null
    and not exists (select 1 from studio_files b where b.org_id = f.org_id and b.project_id = f.project_id and b.path = f.path and b.to_version = f.from_version)
  group by d.org_id, d.project_id, d.version
) came
where v.org_id = came.org_id and v.project_id = came.project_id and v.version = came.version;
