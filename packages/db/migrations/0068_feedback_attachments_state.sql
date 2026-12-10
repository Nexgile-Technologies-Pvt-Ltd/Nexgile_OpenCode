-- SAG-05 M2: the state of a feedback attachment (apps/platform-api/src/feedback/attachments.ts). An item's file is a
-- PLT-17 object of the class `feedback_attachment`; 0067 made the row, this adds what the inspection decides, so a
-- file shows only after its bytes were checked:
--
-- `status`: `uploading` from the create route until `feedback.attachments.inspect` has read the bytes; `ready` once
-- they are the declared type (an image's width and height within SPC-17's bounds, and a text file without a
-- credential); `refused` with `refuse_reason` (`type_not_allowed`, `secret_in_attachment`, `image_too_large`, or
-- `upload_rejected` when PLT-17's own check refused the object), and its object deleted. `refuse_rule` is the rule a
-- credential matched (never the value). `width` and `height` come from an image's header; `ready_at` is when the
-- checks passed. `token_id` is the PLT-14 token an upload through the API came with (for its audit row; no foreign
-- key, like the submitter's token id on the item). No row existed before this migration (0067's routes made none),
-- so `uploading` is the default.
--
-- The row goes with its object (0067's foreign key), so PLT-17's purge of a refused file takes its row along; the
-- daily `feedback.attachments.sweep` removes uploads given up for a day and refused rows whose object stays.
alter table feedback_attachments
  add column status text not null default 'uploading' check (status in ('uploading', 'ready', 'refused')),
  add column refuse_reason text check (refuse_reason in ('type_not_allowed', 'secret_in_attachment', 'image_too_large', 'upload_rejected')),
  add column refuse_rule text check (char_length(refuse_rule) <= 100),
  add column width integer check (width > 0),
  add column height integer check (height > 0),
  add column ready_at timestamptz,
  add column token_id uuid,
  add constraint feedback_attachments_refused_reason check ((status = 'refused') = (refuse_reason is not null)),
  add constraint feedback_attachments_size_positive check (size_bytes > 0);

-- The indexes of these columns are built concurrently in 0069 (feedback_attachments exists since 0067).
