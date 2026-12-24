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
 */

import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { resolveConfigDir } from '../../config/paths.ts';
import { isSandboxForced } from '../../sandbox/settings.ts';
import { canonical, expandHome } from './cloud-path-guard.ts';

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
const OWNER_FOLDERS = ['sources', 'permissions', 'hooks', 'modes', 'agents', 'plugins', '.claude-plugin', 'themes', 'org-skills'];

/** Whether a file is one of the workspace's settings that only its owner may change. */
export function isOwnerSettingsPath(path: string, folders: { configDir: string; workspaceRootPath: string }): boolean {
  const roots = [folders.configDir, folders.workspaceRootPath, join(folders.workspaceRootPath, '.nexgile')];
  return roots.some(given => [resolve(given), canonical(resolve(given))].some(root =>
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
  const field = WRITE_TOOLS[toolName];
  if (!field) return null;
  const raw = input[field] ?? input.path ?? input.file_path;
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const path = resolve(ctx.cwd, expandHome(raw.trim(), env.HOME || homedir()));
  const folders = { configDir: resolveConfigDir(env), workspaceRootPath: ctx.workspaceRootPath };
  // As written, and what a link on the way leads to
  return isOwnerSettingsPath(path, folders) || isOwnerSettingsPath(canonical(path), folders) ? OWNER_SETTINGS_REFUSAL : null;
}
