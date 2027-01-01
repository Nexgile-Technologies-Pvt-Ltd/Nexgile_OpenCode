-- PRQ-5 (#2319): in whose workspace the chat or the thread of the app was that wrote a pull request which a program opened (docs/cloud/review-pull-requests.md,
-- apps/platform-api/src/pull-requests/chats.ts). The Git host names only the program, so nobody knew that it is the work of a person's agent: it was missing under
-- "Mine", and that person could approve it. It is set once, when the branch of such a pull request is found among the branches that the workspaces tell
-- (`work_entries`), and stays when the chat goes on with something else. Expand only.
alter table pull_requests add column agent_workspace_id uuid references workspaces (id) on delete set null;
