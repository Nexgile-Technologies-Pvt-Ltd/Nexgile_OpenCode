-- migrate: no-transaction
-- SCP-6: finds what a guest was given of a question set. org_guest_grants has rows already, so the index is built
-- concurrently, and dropped concurrently first, because a failed build leaves an invalid index and the file runs again
-- from the top.
drop index concurrently if exists org_guest_grants_question_person_idx;
create index concurrently org_guest_grants_question_person_idx on org_guest_grants (org_id, question_person_id) where question_person_id is not null;
