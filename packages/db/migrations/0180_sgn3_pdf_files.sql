-- SGN-3.2: a PDF of documents (apps/platform-api/src/doc-files/pdf.ts) can fail for one more reason: `no_font`, when the
-- text has letters that no font of the PDF has, such as Korean ones. The format itself is part of `request`.
--
-- Expand only.
alter table spec_document_files drop constraint spec_document_files_failure_check;
alter table spec_document_files add constraint spec_document_files_failure_check
  check (failure in ('gone', 'too_large', 'timeout', 'no_font', 'failed')) not valid;
alter table spec_document_files validate constraint spec_document_files_failure_check;
