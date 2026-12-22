-- migrate: no-transaction
-- DSI-6: the two partial indexes of the personal data jobs, built concurrently on their existing tables so that writes
-- go on during the build. Each is dropped concurrently first, because a failed build leaves an invalid index and the
-- file runs again from the top.
--
-- The versions nobody looked at yet (`knowledge.personal_data_review`), empty once the job went through them; an image has
-- no text to look at.
drop index concurrently if exists knowledge_versions_personal_data_unchecked;
create index concurrently knowledge_versions_personal_data_unchecked
  on knowledge_versions (file_id, version) where personal_data is null and content_type not like 'image/%';
-- The held versions, for the deletion after 7 days.
drop index concurrently if exists knowledge_versions_held;
create index concurrently knowledge_versions_held
  on knowledge_versions (personal_data_at) where personal_data = 'held';
