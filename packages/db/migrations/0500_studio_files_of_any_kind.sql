-- LIB-2 (#2077): a skill can have a picture or a Word file beside its text (0357, docs/agents/skills.md).
--
-- studio_files.content: the text of a file, or its bytes as Base64 behind the mark `data:application/octet-stream;base64,`
-- (`wordsOf` of @nexgile/agent-spec/files). Base64 needs four signs for three bytes, so one MB of them is longer than one MB.
-- size_bytes and sha256 are of the bytes themselves, as before.
--
-- Expand only: a check that lets more in.

alter table studio_files drop constraint studio_files_content_check;
alter table studio_files add constraint studio_files_content_check check (
  octet_length(content) <= 1048576 or (octet_length(content) <= 1400000 and content like 'data:application/octet-stream;base64,%')) not valid;
alter table studio_files validate constraint studio_files_content_check;
