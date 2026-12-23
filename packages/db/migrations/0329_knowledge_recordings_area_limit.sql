-- The policy `area_limit` (SGN-7, the migration project_area_policies) on the two tables of recorded meetings (DRD-14), which came without it: somebody
-- with a role on a part of a project, or a guest of a project, reads the recording and its lines of a file they are shown, and of no other,
-- as `knowledge_versions` and `knowledge_parts` have it. Expand only: new policies.
create policy area_limit on knowledge_recordings as restrictive for select to nexgile_app
  using ((select public.area_open()) or exists (select 1 from public.knowledge_files parent where parent.org_id = knowledge_recordings.org_id and parent.id = knowledge_recordings.file_id));
create policy area_limit on knowledge_recording_parts as restrictive for select to nexgile_app
  using ((select public.area_open()) or exists (select 1 from public.knowledge_files parent where parent.org_id = knowledge_recording_parts.org_id and parent.id = knowledge_recording_parts.file_id));
