-- A refused file of a feedback item keeps its row, and with it its reason, until the daily `feedback.attachments.sweep` takes
-- it after a day (apps/platform-api/src/feedback/attachments.ts, docs/specs/feedback.md). 0067 let the row go with its
-- object, and a refusal deletes the object at once: the person who sent the file read why for some seconds only.
--
-- `object_id` is null once the object is gone, as in `spec_attachments` and `file_transfers`. A `ready` file without one
-- answers that it is no longer available. Rows still go with their item, their project and their organisation.
alter table feedback_attachments alter column object_id drop not null;
alter table feedback_attachments drop constraint feedback_attachments_object_id_fkey;
alter table feedback_attachments add constraint feedback_attachments_object_id_fkey
  foreign key (object_id) references objects(id) on delete set null not valid;
alter table feedback_attachments validate constraint feedback_attachments_object_id_fkey;
