-- migrate: no-transaction
-- SCP-6: finds what a guest was given of a question set, and keeps a guest to one access to a whole project (0301) without
-- counting one to somebody's questions as such. org_guest_grants has rows already, so the indexes are built concurrently, and
-- dropped concurrently first, because a failed build leaves an invalid index and the file runs again from the top. The old
-- index goes last, so that no moment is without one of the two.
drop index concurrently if exists org_guest_grants_question_person_idx;
create index concurrently org_guest_grants_question_person_idx on org_guest_grants (org_id, question_person_id) where question_person_id is not null;
drop index concurrently if exists org_guest_grants_project_key;
create unique index concurrently org_guest_grants_project_key on org_guest_grants (org_id, guest_id, project_id)
  where ended_at is null and guest_id is not null and spec_id is null and document_id is null and question_person_id is null;
drop index concurrently if exists org_guest_grants_whole_key;
