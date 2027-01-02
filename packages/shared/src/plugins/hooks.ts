/**
 * Plugin hooks (COW-01): an installed, enabled plugin's hooks run in sessions
 * through the hooks.json engine (hooks/session.ts), with Claude Code's events,
 * payload, exit codes and JSON answers, as Cowork runs them.
 *
 * Where they come from, as in Claude Code: the manifest's `hooks` (the hooks
 * object inline, or paths of hooks files), else `hooks/hooks.json` in the
 * plugin folder. Each hook is named `<plugin>/claude-<event>-<group>-<handler>`
 * and carries the plugin's name. `${CLAUDE_PLUGIN_ROOT}` is the plugin folder
 * (replaced in exec-form commands, set in the environment of the others).
 *
 * The user installed the plugin, so its hooks need no approval of their own
 * (as with the user's own global hooks), but they never approve a tool call or
 * a permission request. Disabling the plugin stops them, in running sessions too.
 */

import { existsSync, readFileSync, statSync } from '../utils/guarded-fs.ts';
import { join, resolve } from 'path';
import { HOOKS_JSON_MAX_BYTES, parseHooksJsonText, type HooksJsonIssue, type LoadedHooksJsonHook } from '../hooks/hooks-file.ts';
import { isClaudeHooksDocument, parseClaudeHooksObject } from '../hooks/claude-format.ts';
import { readPluginManifest } from './manifest.ts';
import { PLUGIN_MANIFEST_FILES } from './paths.ts';
import { findPluginFolder, listPluginFolders } from './roots.ts';

export const PLUGIN_DEFAULT_HOOKS_FILE = join('hooks', 'hooks.json');

export interface PluginHooksResult {
  hooks: LoadedHooksJsonHook[];
  issues: HooksJsonIssue[];
}

/** Whether the plugin is still installed and enabled, and read from this folder (asked at each run). */
export function isPluginEnabled(workspaceRoot: string, pluginName: string, pluginRoot?: string): boolean {
  try {
    const folder = findPluginFolder(workspaceRoot, pluginName);
    return folder?.enabled === true && (pluginRoot === undefined || folder.path === pluginRoot);
  } catch {
    return false;
  }
}

function readHooksDocument(filePath: string): { document?: Record<string, unknown>; error?: string } {
  try {
    if (!existsSync(filePath) || !statSync(filePath).isFile()) return { error: 'the hooks file does not exist' };
    if (statSync(filePath).size > HOOKS_JSON_MAX_BYTES) return { error: `the hooks file is larger than ${HOOKS_JSON_MAX_BYTES} bytes` };
    const raw = parseHooksJsonText(readFileSync(filePath, 'utf-8'));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'the hooks file must contain a JSON object' };
    return { document: raw as Record<string, unknown> };
  } catch (error) {
    return { error: `not valid JSON: ${error instanceof Error ? error.message : String(error)}` };
  }
}

/** One plugin's hooks. */
export function loadPluginFolderHooks(workspaceRoot: string, pluginName: string, pluginRoot: string): PluginHooksResult {
  const result: PluginHooksResult = { hooks: [], issues: [] };
  const { manifest, manifestFile: manifestName } = readPluginManifest(pluginRoot);
  const documents: Array<{ filePath: string; document: Record<string, unknown> }> = [];
  const manifestFile = join(pluginRoot, manifestName ?? PLUGIN_MANIFEST_FILES[0]);

  // As in Claude Code, the manifest's `hooks` adds to `hooks/hooks.json`, it does not replace it:
  // the default file is read whenever it exists (once, even when the manifest lists it too).
  const files: string[] = [];
  if (manifest.hooks && !Array.isArray(manifest.hooks)) {
    // Inline: `{ "hooks": { "PreToolUse": [...] } }` or the event map itself
    const inline = manifest.hooks;
    documents.push({ filePath: manifestFile, document: isClaudeHooksDocument(inline) ? inline : { hooks: inline } });
  } else if (Array.isArray(manifest.hooks)) {
    files.push(...manifest.hooks);
  }
  const defaultFile = join(pluginRoot, PLUGIN_DEFAULT_HOOKS_FILE);
  if (existsSync(defaultFile) && !files.some(relative => resolve(pluginRoot, relative) === resolve(defaultFile))) {
    files.push(PLUGIN_DEFAULT_HOOKS_FILE);
  }
  for (const relative of files) {
    const filePath = join(pluginRoot, relative);
    const { document, error } = readHooksDocument(filePath);
    if (!document) {
      result.issues.push({ scope: 'global', filePath, level: 'error', message: `Plugin ${pluginName}: ${error}` });
      continue;
    }
    if (!isClaudeHooksDocument(document)) {
      result.issues.push({ scope: 'global', filePath, level: 'error', message: `Plugin ${pluginName}: hooks must be in Claude Code's shape ("hooks" keyed by event)` });
      continue;
    }
    documents.push({ filePath, document });
  }

  const isActive = () => isPluginEnabled(workspaceRoot, pluginName, pluginRoot);
  documents.forEach(({ filePath, document }, index) => {
    const parsed = parseClaudeHooksObject(document, {
      scope: 'global',
      filePath,
      idPrefix: `${pluginName}/${index > 0 ? `${index}-` : ''}`,
      origin: { plugin: pluginName, pluginRoot },
    });
    result.hooks.push(...parsed.hooks.map(loaded => ({ ...loaded, isActive })));
    result.issues.push(...parsed.issues.map(issue => ({ ...issue, message: `Plugin ${pluginName}: ${issue.message}` })));
  });
  return result;
}

/** The hooks of every installed, enabled plugin of the workspace. `onlyListed`: of those that an organisation gives out (CTL-14). */
export function loadPluginHooks(workspaceRoot: string, { onlyListed = false }: { onlyListed?: boolean } = {}): PluginHooksResult {
  const result: PluginHooksResult = { hooks: [], issues: [] };
  for (const folder of listPluginFolders(workspaceRoot)) {
    if (!folder.enabled || (onlyListed && !folder.listed)) continue;
    try {
      const loaded = loadPluginFolderHooks(workspaceRoot, folder.name, folder.path);
      result.hooks.push(...loaded.hooks);
      result.issues.push(...loaded.issues);
    } catch (error) {
      result.issues.push({ scope: 'global', filePath: folder.path, level: 'error', message: `Plugin ${folder.name}: could not read its hooks: ${error instanceof Error ? error.message : String(error)}` });
    }
  }
  return result;
}
