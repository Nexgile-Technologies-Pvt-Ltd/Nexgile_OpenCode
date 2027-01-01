/**
 * Light plugin scan for the skills loader: which enabled plugins exist and
 * where their skills live. Kept apart from loader.ts so skills/storage.ts can
 * use it without an import cycle (loader.ts imports skills/storage.ts).
 */

import { existsSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { getPluginSkillRoots, readPluginManifest } from './manifest.ts';
import { getWorkspacePluginsPath } from './paths.ts';
import { hasPluginRules, judgePlugins, type JudgedPlugin, type LyingPlugin } from './rules.ts';
import { readPluginState } from './state.ts';
import type { PluginHeldBack, PluginStateFile } from './types.ts';

/** With `heldBack` when the rules of an organisation keep it out (CTL-14): it is not `enabled` then */
export type PluginFolder = JudgedPlugin;

/** All plugins of a workspace, sorted by name, with their install records: its folders, and what an organisation gives it (rules.ts) */
export function listPluginFolders(workspaceRoot: string): PluginFolder[] {
  const state = readPluginState(workspaceRoot);
  return judgePlugins(workspaceRoot, foldersIn(workspaceRoot, state), state.plugins);
}

/** One of them */
export function findPluginFolder(workspaceRoot: string, name: string): PluginFolder | undefined {
  const state = readPluginState(workspaceRoot);
  return judgePlugins(workspaceRoot, foldersIn(workspaceRoot, state), state.plugins, name)[0];
}

/** The folders that lie in the workspace, whatever an organisation says about them */
export const listOwnPluginFolders = (workspaceRoot: string): LyingPlugin[] => foldersIn(workspaceRoot, readPluginState(workspaceRoot));

/** It came from the list of an organisation that says nothing here any more: the plugin went with the list, what it left does nothing. */
function ofAnOrganization(workspaceRoot: string, name: string): PluginHeldBack | undefined {
  const source = readPluginState(workspaceRoot).plugins[name]?.source;
  return source?.type === 'organization' ? { why: 'missing', by: source.organization } : undefined;
}

/** Why a plugin may not be used here although it is there, or was: for what it left in the workspace, such as its sources */
export function heldBackHere(workspaceRoot: string, name: string): PluginHeldBack | undefined {
  if (hasPluginRules(workspaceRoot)) return findPluginFolder(workspaceRoot, name)?.heldBack;
  return ofAnOrganization(workspaceRoot, name);
}

/** The same for one chat (inside `forChat`), where a plugin that an organisation gives to some chats only is not there for the others */
export function isPluginOutOfChat(workspaceRoot: string, name: string): boolean {
  if (!hasPluginRules(workspaceRoot)) return ofAnOrganization(workspaceRoot, name) !== undefined;
  const plugin = findPluginFolder(workspaceRoot, name);
  return plugin?.heldBack !== undefined || (plugin?.listed !== undefined && !plugin.enabled);
}

/** What a list of plugins that was read once depends on, beside its folders. Empty where nobody says any rules. */
export function pluginRulesState(workspaceRoot: string): string {
  return hasPluginRules(workspaceRoot) ? JSON.stringify(listPluginFolders(workspaceRoot).map(({ name, path, enabled, heldBack, listed }) => [name, path, enabled, heldBack ?? null, listed ?? null])) : '';
}

function foldersIn(workspaceRoot: string, state: PluginStateFile): LyingPlugin[] {
  const dir = getWorkspacePluginsPath(workspaceRoot);
  if (!existsSync(dir)) return [];
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .filter(name => !name.startsWith('.'))
    .filter(name => {
      try {
        return statSync(join(dir, name)).isDirectory();
      } catch {
        return false;
      }
    })
    .sort()
    .map(name => ({ name, path: join(dir, name), record: state.plugins[name] }));
}

export interface PluginSkillRoot {
  pluginName: string;
  /** Folder holding skill folders */
  skillsDir: string;
  /** Skill slugs the user turned off */
  disabledSkills: string[];
  /** Workspace sources the plugin bundles; its skills enable them when invoked */
  sourceSlugs: string[];
}

/** Skill folders of every enabled plugin, in plugin-name order */
export function getEnabledPluginSkillRoots(workspaceRoot: string): PluginSkillRoot[] {
  const roots: PluginSkillRoot[] = [];
  for (const folder of listPluginFolders(workspaceRoot)) {
    if (!folder.enabled) continue;
    const { manifest } = readPluginManifest(folder.path);
    const sourceSlugs = Object.values(folder.record?.sourceSlugs ?? {});
    for (const skillsDir of getPluginSkillRoots(folder.path, manifest)) {
      roots.push({
        pluginName: folder.name,
        skillsDir,
        disabledSkills: folder.record?.customization?.disabledSkills ?? [],
        sourceSlugs,
      });
    }
  }
  return roots;
}
