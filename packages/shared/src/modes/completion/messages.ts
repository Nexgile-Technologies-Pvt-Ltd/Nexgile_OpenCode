/**
 * The Coding Agent's chat rows, as its completion checks read them, made from this app's session
 * messages. Only the rows the checks look at are made:
 *
 * - a shell command: `ask: "command"` with the command, then `say: "command_output"` with what it printed;
 * - an MCP call (a source's tool): `ask: "use_mcp_server"` with its arguments as JSON;
 * - a file write or edit: `ask: "tool"` with `{ tool: "newFileCreated" | "editedExistingFile", path }`;
 * - any other tool call: `ask: "tool"` with `{ tool, ...arguments }` (a web fetch, a search, a read);
 * - a sub-task (`new_task`, `new_parallel_tasks`): `say: "subtask_result"`, whose commands are not
 *   in this chat. A Claude subagent's own calls are in this chat's messages (nested), so they count.
 */

/** The fields of the Coding Agent's `ClineMessage` its completion checks read. */
export interface NexgileMessage {
  type: 'ask' | 'say';
  ask?: string;
  say?: string;
  text?: string;
  partial?: boolean;
}

/** The fields of a session message the adapter reads. */
export interface CompletionSourceMessage {
  role: string;
  content?: string;
  toolName?: string;
  toolInput?: unknown;
  toolResult?: string;
  isError?: boolean;
  hidden?: boolean;
}

const SHELL_TOOLS = /^(?:bash|shell|powershell|monitor)$/i;
const CREATE_TOOLS = /^(?:write|notebookedit)$/i;
const EDIT_TOOLS = /^(?:edit|multiedit|str_replace_based_edit_tool|apply_patch)$/i;
const SUBTASK_TOOLS = new Set(['new_task', 'new_parallel_tasks']);

/** A tool's own name: `mcp__session__new_task` → `new_task`; a source's tool keeps its prefix. */
function bareName(name: string): string {
  return name.startsWith('mcp__session__') ? name.slice('mcp__session__'.length) : name;
}

function inputOf(message: CompletionSourceMessage): Record<string, unknown> {
  return message.toolInput && typeof message.toolInput === 'object' ? (message.toolInput as Record<string, unknown>) : {};
}

/** The rows of a session's messages, in order. */
export function completionMessages(messages: readonly CompletionSourceMessage[]): NexgileMessage[] {
  const rows: NexgileMessage[] = [];
  for (const message of messages) {
    if (message.role !== 'tool' || !message.toolName) continue;
    const name = bareName(message.toolName);
    const input = inputOf(message);
    if (SUBTASK_TOOLS.has(name)) {
      rows.push({ type: 'say', say: 'subtask_result', text: message.toolResult ?? '' });
    } else if (SHELL_TOOLS.test(name) && typeof input.command === 'string') {
      rows.push({ type: 'ask', ask: 'command', text: input.command });
      if (message.toolResult) rows.push({ type: 'say', say: 'command_output', text: message.toolResult });
    } else if (CREATE_TOOLS.test(name) || EDIT_TOOLS.test(name)) {
      const path = [input.file_path, input.path, input.notebook_path, input.filePath].find((v): v is string => typeof v === 'string');
      if (path) rows.push({ type: 'ask', ask: 'tool', text: JSON.stringify({ tool: CREATE_TOOLS.test(name) ? 'newFileCreated' : 'editedExistingFile', path }) });
    } else if (name.startsWith('mcp__')) {
      rows.push({ type: 'ask', ask: 'use_mcp_server', text: JSON.stringify(input) });
    } else {
      rows.push({ type: 'ask', ask: 'tool', text: JSON.stringify({ tool: name, ...input }) });
    }
  }
  return rows;
}

/** What the person wrote in this chat (the Coding Agent's task text and feedback), one message a line. */
export function personText(messages: readonly CompletionSourceMessage[]): string {
  return messages
    .filter(message => message.role === 'user' && !message.hidden && typeof message.content === 'string')
    .map(message => message.content as string)
    .join('\n');
}
