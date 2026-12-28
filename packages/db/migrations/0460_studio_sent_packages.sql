-- OPN-1 (#2057): a program sends the whole package of a project (docs/agents/build-server.md).
--
-- studio_projects.sent_version: the version that has exactly the files that a program sent last. When it is the newest one, nobody changed
-- anything since then, and the next package takes its place without a question. Null: no program sent one, or changes of others went into it.
--
-- Expand only: one new column that may be null.
alter table studio_projects add column sent_version integer check (sent_version is null or sent_version >= 1);
