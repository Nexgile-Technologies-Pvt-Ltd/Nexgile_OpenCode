/**
 * SHW-4: what the agent may do for somebody with whom one chat of the workspace is shared alone (docs/cloud/share-a-chat.md).
 *
 * They have no place in the workspace. The agent has all of it, so a message of theirs could ask it for another chat, a file or a command. A turn
 * that answers them has the tools that this file names and no other, a new one neither: it talks and asks, keeps its to-do list, ends its work, and
 * reads the files that this chat changed. It changes these again when the person's roles let them have files changed. Every mode, rule and approval
 * of the chat holds besides.
 *
 * The session manager says when a turn begins that answers such a person, and when it is over (`setSharedChatTurn`).
 */
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { realPlace } from '../../utils/file-place.ts';
import { expandHome } from './cloud-path-guard.ts';

export interface SharedChatTurn {
  mayChange: boolean;
  /** The files that this chat changed, as absolute paths. */
  files: () => Iterable<string>;
}

const turns = new Map<string, SharedChatTurn>();

/** `undefined`: the turn answers people of the workspace, or the session is gone. */
export function setSharedChatTurn(sessionId: string, turn: SharedChatTurn | undefined): void {
  if (turn) turns.set(sessionId, turn);
  else turns.delete(sessionId);
}
export const isSharedChatTurn = (sessionId: string): boolean => turns.has(sessionId);

/** They touch nothing of the workspace. By the last part of their name: both backends have some of them, some from the session's own server. */
const TALK: ReadonlySet<string> = new Set([
  'ToolSearch', 'TodoWrite', 'TaskCreate', 'TaskGet', 'TaskList', 'TaskUpdate', 'update_todo_list',
  'AskUserQuestion', 'ask_followup_question', 'ask_questions', 'attempt_completion', 'report_to_project',
]);
const OWN_SERVERS: ReadonlySet<string> = new Set(['session', 'threads']);
const FILE_TOOLS: Readonly<Record<string, { path: 'file_path' | 'notebook_path'; writes: boolean }>> = {
  Read: { path: 'file_path', writes: false },
  Write: { path: 'file_path', writes: true },
  Edit: { path: 'file_path', writes: true },
  MultiEdit: { path: 'file_path', writes: true },
  NotebookEdit: { path: 'notebook_path', writes: true },
};

/** `ask_questions` of `mcp__session__ask_questions`; the name itself of a built-in tool; null for a tool of a source. */
function ownName(toolName: string): string | null {
  if (!toolName.startsWith('mcp__')) return toolName;
  const [, server = '', ...tool] = toolName.split('__');
  return OWN_SERVERS.has(server) ? tool.join('__') : null;
}

const refusal = (mayChange: boolean, what: string): string =>
  `${what} For this message you may only talk, ask, and read ${mayChange ? 'or change ' : ''}the files that this chat changed: whoever wrote it sees this one chat and has no place in the workspace. `
  + 'Do not try another way. Answer from what is in this chat, and say what you can not do for them: somebody who works in the workspace can ask you for it here.';

/** Why this call is refused, for the agent; null outside of such a turn, and for what it may do. */
export function sharedChatRefusal(toolName: string, input: Record<string, unknown>, ctx: { sessionId: string; cwd: string; env?: NodeJS.ProcessEnv }): string | null {
  const turn = turns.get(ctx.sessionId);
  if (!turn) return null;
  const name = ownName(toolName);
  if (name !== null && TALK.has(name)) return null;
  const tool = Object.hasOwn(FILE_TOOLS, toolName) ? FILE_TOOLS[toolName] : undefined;
  if (!tool) return refusal(turn.mayChange, `${toolName} is not available now.`);
  if (tool.writes && !turn.mayChange) return refusal(false, 'No file can be changed now.');
  const raw = input[tool.path] ?? input.path ?? input.file_path;
  if (typeof raw !== 'string' || !raw.trim()) return refusal(turn.mayChange, 'This file can not be opened now.');
  const path = resolve(ctx.cwd, expandHome(raw.trim(), (ctx.env ?? process.env).HOME || homedir()));
  return isOneOf(path, turn.files()) ? null : refusal(turn.mayChange, 'This file can not be opened now.');
}

/** The file itself, and nothing that a link in its place leads to. */
function isOneOf(path: string, files: Iterable<string>): boolean {
  const at = join(realPlace(dirname(path)), basename(path));
  if (realPlace(path) !== at) return false;
  for (const file of files) if (file === path || join(realPlace(dirname(file)), basename(file)) === at) return true;
  return false;
}
