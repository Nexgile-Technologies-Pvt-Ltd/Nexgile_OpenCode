-- LST-4 (#2404): how the place of a message hangs together. A task is in one workspace and a workspace in one organisation, but PostgreSQL takes the three for
-- independent of each other and counts on one message for a task that has thousands. Then an index that reads all of them looks as good as the one that finds the
-- message (apps/platform-api/src/cowork/task-starts/store.ts, `knownKeys`).
create statistics cowork_task_messages_place (dependencies, ndistinct) on org_id, workspace_id, task_id from cowork_task_messages;
analyze cowork_task_messages;
