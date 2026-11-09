/**
 * Plugin install state: {workspace}/plugins/.installed.json
 *
 * Holds what the plugin folders cannot: whether a plugin is on, where it came
 * from, which workspace sources it created, and the user's customizations.
 * A plugin folder without a record is treated as installed and enabled, so a
 * plugin the agent writes straight into the folder works before it is registered.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs';
import { dirname } from 'path';
import type { PluginCustomization, PluginInstallRecord, PluginStateFile } from './types.ts';
import { getPluginStatePath } from './paths.ts';

function emptyState(): PluginStateFile {
  return { version: 1, plugins: {} };
}

export function readPluginState(workspaceRoot: string): PluginStateFile {
  const path = getPluginStatePath(workspaceRoot);
  if (!existsSync(path)) return emptyState();
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf-8')) as Partial<PluginStateFile>;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.plugins !== 'object' || !parsed.plugins) {
      return emptyState();
    }
    return { version: 1, plugins: parsed.plugins as Record<string, PluginInstallRecord> };
  } catch {
    return emptyState();
  }
}

export function writePluginState(workspaceRoot: string, state: PluginStateFile): void {
  const path = getPluginStatePath(workspaceRoot);
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2));
  renameSync(tmp, path);
}

export function getPluginRecord(workspaceRoot: string, name: string): PluginInstallRecord | undefined {
  return readPluginState(workspaceRoot).plugins[name];
}

/** Apply a change to one plugin's record (creating it when missing) and save */
export function updatePluginRecord(
  workspaceRoot: string,
  name: string,
  update: (record: PluginInstallRecord | undefined) => PluginInstallRecord | undefined,
): PluginInstallRecord | undefined {
  const state = readPluginState(workspaceRoot);
  const next = update(state.plugins[name]);
  if (next) {
    state.plugins[name] = next;
  } else {
    delete state.plugins[name];
  }
  writePluginState(workspaceRoot, state);
  return next;
}

/** Whether a customization changes anything */
export function hasCustomization(customization: PluginCustomization | undefined): boolean {
  if (!customization) return false;
  return (
    customization.keywords !== undefined ||
    customization.activation !== undefined ||
    (customization.disabledSkills?.length ?? 0) > 0 ||
    (customization.disabledCommands?.length ?? 0) > 0 ||
    (customization.disabledAgents?.length ?? 0) > 0
  );
}
