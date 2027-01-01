/**
 * What only the owner of a cloud workspace may change, also through the agent (#1116).
 *
 * Several people share a cloud workspace, and the runner refuses an editor's own call to add a source, to change a
 * permission or to make a scheduled task (`FORBIDDEN_ROLE`, `minRole` in cloud-availability.ts). These settings are
 * files in the config folder, which the agent's file tools can write. So an editor could ask the agent for what the
 * app refuses them: a source of their own, or another address for a source that has the owner's sign-in.
 *
 * In forced mode (`NEXGILE_SANDBOX_REQUIRED=1`, the cloud runner) a call that changes one of these settings is
 * refused unless the owner wrote everything the turn answers. The session manager says so at the start of each turn
 * and for each message steered into it (`setTurnFromOwner`). A turn that nobody known wrote (a thread, a scheduled
 * task) counts as somebody else's. The desktop never sets the forced mode, so nothing changes there. Commands are not
 * checked here: the config folder is read-only for them.
 *
 * What the app writes down of a workstream's threads (`projects/<name>/threads`: what each may spend, who answered what, the goal and its measured values,
 * AUT-7; what people decided about its notes, WIS-7) and what they decided about the proposals of a look back (`look-back.json`, WIS-6) no file tool changes,
 * whoever asks: a person does it on a page, where their rights, the limits and the audit log are.
 */

import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { resolveConfigDir } from '../../config/paths.ts';
import { ORG_PLUGINS_DIR } from '../../plugins/paths.ts';
import { isSandboxForced } from '../../sandbox/settings.ts';
import { realPlace } from '../../utils/file-place.ts';
import { expandHome } from './cloud-path-guard.ts';

export const OWNER_SETTINGS_REFUSAL =
  'Only the owner of this workspace can change its sources, permissions, scheduled tasks, hooks, modes, agents, plugins and preferences, and this request does not come from the owner alone. '
  + 'Do not try another way: tell the person that the workspace\'s owner has to do it, or has to ask for it in a chat of their own.';

const turnsFromOwner = new Map<string, boolean>();

/** Whether the owner wrote everything the session's current turn answers; undefined forgets the session. */
export function setTurnFromOwner(sessionId: string, fromOwner: boolean | undefined): void {
  if (fromOwner === undefined) turnsFromOwner.delete(sessionId);
  else turnsFromOwner.set(sessionId, fromOwner);
}

/** Whether this turn may change what only the owner may change: always outside a cloud workspace. */
export function mayChangeOwnerSettings(sessionId: string, env: NodeJS.ProcessEnv = process.env): boolean {
  return !isSandboxForced(env) || turnsFromOwner.get(sessionId) === true;
}

/** File tools that write, with the field that holds their path. */
const WRITE_TOOLS: Record<string, 'file_path' | 'notebook_path'> = {
  Write: 'file_path',
  Edit: 'file_path',
  MultiEdit: 'file_path',
  NotebookEdit: 'notebook_path',
};

/** Session tools that change a setting of the whole workspace. */
const SETTINGS_TOOLS = new Set(['update_user_preferences']);

/**
 * Folders of the config folder and of the workspace's own folder whose every file is the owner's. An editor may
 * change skills, commands, labels, statuses and workstreams, so those are not here.
 */
const OWNER_FOLDERS = ['sources', 'permissions', 'hooks', 'modes', 'agents', 'plugins', '.claude-plugin', 'themes', 'org-skills', ORG_PLUGINS_DIR];

/** Whether a file is one of the workspace's settings that only its owner may change. */
export function isOwnerSettingsPath(path: string, folders: { configDir: string; workspaceRootPath: string }): boolean {
  const roots = [folders.configDir, folders.workspaceRootPath, join(folders.workspaceRootPath, '.nexgile')];
  return roots.some(given => [resolve(given), realPlace(resolve(given))].some(root =>
    // The settings files are kept in the folder itself: config.json, automations.json, permissions.json, hooks.json
    dirname(path) === root || OWNER_FOLDERS.some(name => path === join(root, name) || path.startsWith(join(root, name) + sep))));
}

export interface OwnerSettingsContext {
  /** Where relative paths start (the session's working directory). */
  cwd: string;
  workspaceRootPath: string;
  sessionId: string;
  env?: NodeJS.ProcessEnv;
}

/** Why this call is refused, for the agent; null when it changes nothing of the owner's, or the owner asked for it. */
export function ownerSettingsRefusal(toolName: string, input: Record<string, unknown>, ctx: OwnerSettingsContext): string | null {
  const env = ctx.env ?? process.env;
  if (mayChangeOwnerSettings(ctx.sessionId, env)) return null;
  if (SETTINGS_TOOLS.has(toolName.replace(/^mcp__session__/, ''))) return OWNER_SETTINGS_REFUSAL;
  const folders = { configDir: resolveConfigDir(env), workspaceRootPath: ctx.workspaceRootPath };
  return writtenPaths(toolName, input, ctx).some(path => isOwnerSettingsPath(path, folders)) ? OWNER_SETTINGS_REFUSAL : null;
}

/** The file that this call writes, as written and as what a link on the way leads to; none when it writes no file. */
function writtenPaths(toolName: string, input: Record<string, unknown>, { cwd, env = process.env }: OwnerSettingsContext): string[] {
  const field = WRITE_TOOLS[toolName];
  const raw = field && (input[field] ?? input.path ?? input.file_path);
  if (typeof raw !== 'string' || !raw.trim()) return [];
  const path = resolve(cwd, expandHome(raw.trim(), env.HOME || homedir()));
  return [path, realPlace(path)];
}

export const APP_RECORDS_REFUSAL =
  'The app writes down itself what the threads of a workstream do and may spend, its goal with the measured values, what people decided about notes and about proposals for the next time, and what a page is and may do. No file tool changes that. '
  + 'Do not try another way: a person changes the goal on the page Goal of the workstream, a budget on the card of its thread, a note on the page of the memory, and a proposal in the look back at its chat. You change a page with `update_page`.';

/** Whether a file is one that the app keeps of the threads or the notes of a workstream, of the look back at chats, or of a page. */
function isAppRecord(path: string, workspaceRootPath: string): boolean {
  return [workspaceRootPath, join(workspaceRootPath, '.nexgile')].some(given => [resolve(given), realPlace(resolve(given))].some(root => {
    const [folder, , inside] = path.startsWith(root + sep) ? path.slice(root.length + 1).split(sep) : [];
    // what people allowed a page stands in its record, which `create_page` and `update_page` write
    return (folder === 'artifacts' && (inside === 'page.json' || inside === 'artifact.json')) || (folder === 'projects' && inside === 'threads') || folder === 'look-back.json' || (folder === 'sessions' && inside === 'look-back.json');
  }));
}

/** Why this call is refused in a cloud workspace, in every mode and whoever asks; null when it writes none of the app's records. */
export function appRecordsRefusal(toolName: string, input: Record<string, unknown>, ctx: OwnerSettingsContext): string | null {
  if (!isSandboxForced(ctx.env ?? process.env)) return null;
  return writtenPaths(toolName, input, ctx).some(path => isAppRecord(path, ctx.workspaceRootPath)) ? APP_RECORDS_REFUSAL : null;
}
