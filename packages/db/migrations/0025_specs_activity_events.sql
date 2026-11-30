-- SPC-02 step 11: the project event stream (GET …/spec-projects/:projectId/events) reads spec_activity. Two columns
-- recordSpecsEvent fills from now on:
-- - event_type: the stream's `type` when the change names one (SPC-06's `document.restored`); null gives
--   `<object type>.changed`.
-- - document_id: the document an event is about (a document change, a comment or suggestion on it), so the stream
--   leaves out events of documents the person cannot read.
-- Both are additive and null for older rows.
alter table spec_activity
  add column event_type text check (event_type ~ '^[a-z][a-z_]{0,40}\.[a-z][a-z_]{0,40}$'),
  add column document_id uuid;
