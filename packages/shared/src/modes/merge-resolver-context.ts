/** Refresh this short rule each turn, including chats containing older failed probes. */
export const MERGE_RESOLVER_TURN_CONTEXT = `<merge_resolver_current_turn>
Assess the current Git state afresh; do not copy commands from earlier assistant turns.
Use git status to identify an operation in progress. Read MERGE_HEAD, REBASE_HEAD or CHERRY_PICK_HEAD only when that status confirms the corresponding operation is active. Do not probe absent operation refs with git rev-parse --verify; that produces an unnecessary fatal error.
For an assessment or resolution of existing local conflicts: when git status reports no active operation, git diff --name-only --diff-filter=U is empty, and the conflict-marker scan finds no conflicts, report that no resolution is needed and stop. Preserve unrelated unstaged and untracked files. An explicit request to start a new merge/rebase or inspect a named PR still follows the full workflow.
Use one command per tool call, including tests; never prepend cd with &&. Empty output with exit 1 from the exact conflict-marker grep means no matches. Report genuine command errors accurately.
</merge_resolver_current_turn>`;
