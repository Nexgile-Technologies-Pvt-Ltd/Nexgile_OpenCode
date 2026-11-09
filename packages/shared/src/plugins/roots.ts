/**
 * Light plugin scan for the skills loader: which enabled plugins exist and
 * where their skills live. Kept apart from loader.ts so skills/storage.ts can
 * use it without an import cycle (loader.ts imports skills/storage.ts).
 */

import { existsSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { getPluginSkillRoots, readPluginManifest } from './manifest.ts';
import { getWorkspacePluginsPath } from './paths.ts';
import { readPluginState } from './state.ts';
import type { PluginInstallRecord } from './types.ts';

export interface PluginFolder {
  name: string;
  path: string;
  record?: PluginInstallRecord;
  enabled: boolean;
}

/** All plugin folders in a workspace, sorted by name, with their install records */
export function listPluginFolders(workspaceRoot: string): PluginFolder[] {
  const dir = getWorkspacePluginsPath(workspaceRoot);
  if (!existsSync(dir)) return [];
  const state = readPluginState(workspaceRoot);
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
    .map(name => {
      const record = state.plugins[name];
      return { name, path: join(dir, name), record, enabled: record?.enabled ?? true };
    });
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
