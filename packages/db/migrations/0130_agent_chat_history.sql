-- AGT-5: a person's chat history in Ask the agent (apps/platform-api/src/specs/agent-chat/history.ts).
--
-- spec_agent_chats is one person's (user_id), so the person's own state of a chat lives on its row:
-- - pinned_at: when the person pinned it (null: not pinned). The list shows pinned chats first; at most 10 per person
--   and project (AGENT_CHAT_LIMITS.pinnedChats, checked under an advisory lock per person and project).
-- - archived_at: when the person archived it (null: not archived). The list leaves archived chats out unless asked;
--   archiving unpins. An archived chat is kept like any other (SAG-09's retention and Delete chat still apply).
-- - last_read_at: when the person last read it (POST …/read, and each question they send). An answer that finished
--   after it makes the chat unread. Existing chats read as read: the default is the time this migration runs.
--
-- Three new columns, two nullable without a default and one with a stable default (now() is evaluated once and kept as
-- the column's missing value), so no row is rewritten. The release before this one never reads or writes them.
alter table spec_agent_chats add column if not exists pinned_at timestamptz;
alter table spec_agent_chats add column if not exists archived_at timestamptz;
alter table spec_agent_chats add column if not exists last_read_at timestamptz not null default now();
