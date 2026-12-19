-- AGT-8: what an Ask the agent turn found on the web (ADR 0016), for its limits, its [web:…] citations and the pages
-- its read_web_page may open.
--
-- spec_agent_chat_messages.web_reads, on an answer: { "searches": <n>, "reads": <n>, "pages": [{ "url", "title" }],
-- "links": ["<12 hex>", ...] }. `searches` and `reads` count the turn's search_web and read_web_page calls (each
-- counted before the runner is asked, so parallel calls cannot pass the limits of 8 and 20). `pages` are the addresses
-- and titles of the results the turn's searches listed and of the pages it read (at most 100): a [web:…] citation of
-- the answer is kept only for one of them. `links` are short hashes of the links on the pages it read (at most 2000):
-- with `pages` and the addresses the person wrote, they are the only addresses read_web_page opens, so the agent never
-- builds one (apps/platform-api/src/mcp/tools/web.ts). Never a page's text, never a query. Null: the turn did not
-- search.
--
-- A new nullable column without a default is metadata only (no rewrite). The check allows every existing row (all
-- null), so it is added `not valid` and validated afterwards, a scan that lets reads and writes go on. The release
-- before this one never reads or writes the column.
alter table spec_agent_chat_messages add column if not exists web_reads jsonb;
alter table spec_agent_chat_messages drop constraint if exists spec_agent_chat_messages_web_reads_check;
alter table spec_agent_chat_messages add constraint spec_agent_chat_messages_web_reads_check
  check (web_reads is null or (jsonb_typeof(web_reads) = 'object' and length(web_reads::text) <= 400000)) not valid;
alter table spec_agent_chat_messages validate constraint spec_agent_chat_messages_web_reads_check;
