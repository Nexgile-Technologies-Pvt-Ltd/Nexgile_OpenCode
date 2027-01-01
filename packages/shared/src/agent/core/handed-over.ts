/**
 * Tools that open a file by themselves: they hand it to a model, to another chat, to an editor, to a web page or to the person. The file counts as read, by the same rules
 * as `Read`: in the folders of the chat, not ignored, not closed by a rule. So does the folder in which another agent is to work.
 */
import { resolve } from 'node:path';
import { openedPath } from '../../utils/file-place.ts';
import { browserCommandFiles } from '../browser-tool-runtime.ts';

const SESSION_PREFIX = 'mcp__session__';

/** Each tool, and the field that names its files. */
const FILES: Readonly<Record<string, string>> = {
  call_llm: 'attachments',
  spawn_session: 'attachments',
  send_agent_message: 'attachments',
  // The plan is shown in the chat, to everybody who reads it
  SubmitPlan: 'planPath',
  plan_exit: 'path',
  office_powerpoint: 'path',
  // The file of the workspace that goes to the person's own computer (CLI-7)
  computer_write: 'from_file',
};

/** Each tool that starts another agent, and the fields that name its folder. */
const FOLDERS: Readonly<Record<string, readonly string[]>> = {
  spawn_session: ['workingDirectory', 'worktreePath'],
  create_task: ['workingDirectory'],
};

const ownName = (toolName: string): string => (toolName.startsWith(SESSION_PREFIX) ? toolName.slice(SESSION_PREFIX.length) : '');
const valueOf = <T>(table: Readonly<Record<string, T>>, toolName: string): T | undefined => (Object.hasOwn(table, ownName(toolName)) ? table[ownName(toolName)] : undefined);
const asPath = (value: unknown): string[] => (typeof value === 'string' && value.trim() ? [value] : []);

/** The files of a call as the model wrote them, each a path or `{ path }`, in a list or alone; null for a tool that hands nothing over. */
export function filesHandedOver(toolName: string, input: Record<string, unknown>): string[] | null {
  // A page from a file is read by whoever steers the browser, and a file that a page is given goes to its site
  if (toolName === 'browser_tool' || toolName.endsWith('__browser_tool')) return browserCommandFiles(input.command);
  const field = valueOf(FILES, toolName);
  if (field === undefined) return null;
  const given = input[field];
  return (Array.isArray(given) ? given : [given]).flatMap((one) => asPath((one as { path?: unknown } | null | undefined)?.path ?? one));
}

/** The folders in which the agents of a call are to work, as the model wrote them. */
export const foldersHandedOver = (toolName: string, input: Record<string, unknown>): string[] => valueOf(FOLDERS, toolName)?.flatMap((field) => asPath(input[field])) ?? [];

/**
 * The places that `path` can stand for. Each of these tools reads a relative path from a folder of its own, and not each takes the signs off that a file tool
 * takes off (`openedPath`): so every reading counts.
 */
export function placesOf(path: string, bases: readonly (string | undefined)[]): string[] {
  const from = [...new Set([...bases, process.cwd()])].filter((base): base is string => !!base);
  return [...new Set(from.flatMap((base) => [openedPath(path, base), resolve(base, path)]))];
}
