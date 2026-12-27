-- migrate: no-transaction
-- The first page after a sign-in asks which organisations have invited the person's address (me.company.get), across organisations.
-- The unique index of open invitations starts with org_id, so it does not help. Built concurrently so that writes go on during the
-- build, and dropped concurrently first, because a failed build leaves an invalid index and the file runs again from the top.
drop index concurrently if exists invitations_open_by_email_idx;
create index concurrently invitations_open_by_email_idx on invitations (email) where accepted_at is null and revoked_at is null;
