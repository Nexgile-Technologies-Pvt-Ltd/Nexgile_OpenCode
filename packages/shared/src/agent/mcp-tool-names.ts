/**
 * Read-only classification of MCP tool names from verbs.
 *
 * The bundled default permissions list read verbs as plain words ("get",
 * "list", "search", ...). Matching them as substrings of the full
 * `mcp__<source>__<tool>` name let write tools through Explore mode:
 * `delete_account` contains "count", `send_thread_reply` contains "read",
 * every tool of a source named "budget" contains "get". This module matches
 * them as whole words of the tool's own name instead, and any write verb in
 * the name disqualifies it.
 */

/**
 * Verbs that mark a tool as mutating even when its name also contains a read
 * verb (`get_or_create_issue`, `search_and_replace`, `run_query`,
 * `mark_as_read`). Words that are just as often nouns in read tools
 * (`get_commit`, `get_post`, `get_block`, `get_charge`, `list_trash`) are
 * deliberately absent: a name without a read verb is never read-only anyway.
 */
const MCP_WRITE_WORDS = new Set([
  'create', 'update', 'upsert', 'delete', 'del', 'remove', 'rm', 'destroy', 'drop', 'truncate',
  'purge', 'wipe', 'erase', 'clear', 'send', 'put', 'set', 'add', 'append', 'insert', 'write',
  'edit', 'modify', 'replace', 'rename', 'move', 'copy', 'duplicate', 'clone', 'rebase', 'revert',
  'unpublish', 'unarchive', 'reopen', 'cancel', 'approve', 'reject', 'dismiss', 'assign',
  'unassign', 'kick', 'ban', 'unban', 'unblock', 'mute', 'unmute', 'follow', 'unfollow', 'react',
  'upvote', 'downvote', 'enable', 'disable', 'activate', 'deactivate', 'restart', 'kill',
  'terminate', 'run', 'execute', 'exec', 'trigger', 'invoke', 'pay', 'buy', 'subscribe',
  'unsubscribe', 'grant', 'revoke', 'authorize', 'login', 'logout', 'reply', 'forward', 'mark',
  'submit', 'save', 'apply', 'uninstall', 'upgrade', 'downgrade', 'rollback', 'reboot',
  'shutdown', 'provision', 'allocate', 'accept', 'decline', 'attach', 'detach', 'notify', 'compose',
  'reset', 'archive', 'publish', 'deploy', 'restore', 'toggle', 'rebuild', 'refresh', 'flush',
  'optimize', 'install', 'sync', 'ack', 'confirm', 'expire', 'reindex', 'enqueue', 'dequeue', 'retry',
]);

/**
 * Words that change something where they say what is done, in front (`stop_query`, `close_list`) or as a second step (`get_and_lock`).
 * Anywhere else they are names as well (`get_open_issues`, `list_start_times`).
 */
const MCP_ACTION_WORDS = new Set([
  'close', 'open', 'merge', 'lock', 'unlock', 'pin', 'unpin', 'star', 'unstar', 'share', 'unshare', 'start', 'stop', 'abort', 'pause', 'resume', 'suspend', 'launch', 'halt',
  'pick', 'join', 'leave', 'make', 'change', 'turn', 'swap', 'split', 'load', 'hide', 'unhide', 'unlink', 'untag', 'void', 'skip', 'freeze', 'unfreeze', 'evict', 'drain', 'force',
  'fix', 'store', 'post', 'push', 'commit', 'charge', 'refund', 'transfer', 'upload', 'release', 'claim', 'email', 'tag', 'label', 'flag', 'comment', 'block', 'trash', 'empty',
]);
/** The same words, where the first of two may be the thing that is listed (`commit_list`, `tag_get`, `store_search`). */
const THINGS_TOO = new Set(['store', 'post', 'push', 'commit', 'charge', 'refund', 'transfer', 'upload', 'release', 'claim', 'email', 'tag', 'label', 'flag', 'comment', 'block', 'merge', 'change', 'trash']);
const STEP_WORDS = new Set(['and', 'or', 'then']);

/**
 * Default "verbs" that are really nouns and appear in write tools too
 * (`post_status`, `reset_status`, `upload_info`). They count only as the first
 * word of the name (`status`, `count_documents`).
 */
const NOUN_LIKE_READ_WORDS = new Set(['status', 'info', 'count', 'exists']);

/** Verbs that may also close a two-word `resource_verb` name (`issue_read`, `notion-search`). */
const TRAILING_READ_VERBS = new Set(['read', 'get', 'list', 'search', 'fetch', 'find', 'query']);

/** The tool's own name: the part after `mcp__<source>__` (or the whole name when it has no prefix). */
export function mcpToolActionName(toolName: string): string {
  if (!toolName.startsWith('mcp__')) return toolName;
  const separator = toolName.indexOf('__', 'mcp__'.length);
  return separator === -1 ? toolName.slice('mcp__'.length) : toolName.slice(separator + 2);
}

/** Lower-case words of a tool name, split on camelCase and on any non-alphanumeric separator. */
export function mcpToolNameWords(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map(word => word.toLowerCase());
}

/** Words of the source slug in `mcp__<slug>__<tool>`: tool names often start with them (`slack_get_…`). */
function mcpSourceWords(toolName: string): Set<string> {
  if (!toolName.startsWith('mcp__')) return new Set();
  const separator = toolName.indexOf('__', 'mcp__'.length);
  return new Set(mcpToolNameWords(separator === -1 ? '' : toolName.slice('mcp__'.length, separator)));
}

/**
 * Whether an MCP tool counts as read-only by verbs. No word of its own name may
 * be a write verb, and the read verb must be where the action is named:
 * - first (`get_issue`, `listIssues`, `status`);
 * - right after the source's own name (`slack_get_channel_history` from source `slack`);
 * - last in a two-word `resource_verb` name (`issue_read`, `notion-search`);
 * - `read` last in a longer one, as in servers that have a tool to read and one to write for each
 *   resource (`pull_request_read` of GitHub, `alerting_rules_read` of Grafana).
 * A read verb elsewhere is usually a noun (`rebuild_search_index`,
 * `refresh_materialized_view`) and does not count.
 */
export function isReadOnlyMcpToolName(toolName: string, readVerbs: readonly string[]): boolean {
  if (readVerbs.length === 0) return false;
  const words = mcpToolNameWords(mcpToolActionName(toolName));
  if (words.length === 0 || words.some(word => MCP_WRITE_WORDS.has(word))) return false;
  const verbs = new Set(readVerbs.map(verb => verb.toLowerCase()));
  // A second step: `get_and_lock`, `fetch_mail_then_trash`; `get_title_and_body` has one step
  if (words.some((word, at) => STEP_WORDS.has(word) && (MCP_ACTION_WORDS.has(words[at + 1]!) || (at === 1 && !verbs.has(words[2]!))))) return false;
  const [first, second] = words as [string, string | undefined];
  if (verbs.has(first)) return true;
  if (second !== undefined && verbs.has(second) && !NOUN_LIKE_READ_WORDS.has(second)) {
    // `api_get_page`, `API-get-page`: a server that names its tools after the requests of an API
    if (first === 'api' || mcpSourceWords(toolName).has(first)) return true;
    if (words.length === 2 && TRAILING_READ_VERBS.has(second)) return !MCP_ACTION_WORDS.has(first) || THINGS_TOO.has(first);
  }
  // `make_all_read`, `messages_as_read` are marks
  return words.length > 2 && words.at(-1) === 'read' && verbs.has('read') && !MCP_ACTION_WORDS.has(first) && !['as', 'to', 'all'].includes(words.at(-2)!);
}

/**
 * Whether a plain word of a permissions file is about this tool: `update` is about `update_issue`, and `list` is about `list_issues`,
 * not about `delete_list` or `enlist_member`. A second word that changes something has to be named too.
 */
export function isMcpToolOfWord(toolName: string, word: string): boolean {
  const words = mcpToolNameWords(mcpToolActionName(toolName));
  return words.includes(word) && words.every(one => one === word || !MCP_WRITE_WORDS.has(one));
}

/** Plain lowercase words in a permissions file are verbs; anything else is a regex. */
export function isPlainMcpVerb(pattern: string): boolean {
  return /^[a-z][a-z0-9]*$/.test(pattern);
}
