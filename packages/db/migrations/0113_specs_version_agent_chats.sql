-- AGT-2.4: the Ask the agent chats whose suggestions a version of a document took in, so that the document's history
-- says which chat a change came from (story AGT-2's eighth criterion). Collected as SPC-06 collects a version's
-- `sources`: `spec_documents.agent_chats_since_version` gathers, from the stored updates of source `agent` (each names
-- the suggestion it inserted), the `sourceRef.agentChatId` of those suggestions; writing a version copies the list
-- into `spec_document_versions.agent_chats` and empties it (apps/platform-api/src/specs/collab/authors.ts).
--
-- Two new columns with a constant default are metadata only (no rewrite). Every existing row gets an empty list: the
-- versions written before this one say nothing about chats, as they said nothing about authors before SPC-06. The
-- release before this one never reads or writes them, and inserts that leave them out get the default.
alter table spec_documents add column agent_chats_since_version uuid[] not null default '{}';
alter table spec_document_versions add column agent_chats uuid[] not null default '{}';
