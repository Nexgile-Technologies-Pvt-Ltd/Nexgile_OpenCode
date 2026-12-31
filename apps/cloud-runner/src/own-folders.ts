/**
 * The folders that the runner keeps for itself in `NEXGILE_WORKSPACE_ROOT`, beside the checkouts: the code index's worktrees,
 * the code graph, the releases that a chat opened, and the worktrees of the Specs agent's jobs. Everything else there is the
 * person's.
 */
export const WORKSPACE_OWN_FOLDERS: readonly string[] = ['.index', '.code-graph', '.releases', '.agent-jobs']
