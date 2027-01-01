/**
 * Plugin paths and names.
 */

import { join } from 'path';

/** Workspace folder that holds installed plugins */
export const PLUGINS_DIR_NAME = 'plugins';

/** Install state file inside the plugins folder (hidden, so it is never taken for a plugin) */
export const PLUGIN_STATE_FILE = '.installed.json';

/** Temporary folder for installs in progress, inside the plugins folder */
export const PLUGIN_STAGING_DIR = '.staging';

/** In the config folder: the copies of the plugins that an organisation gives out (CTL-14, copies.ts), `<organisation>/<sha256>/<name>`, for reading only */
export const ORG_PLUGINS_DIR = 'org-plugins';

/** Manifest locations, in lookup order: Claude Code first, then Kiro-style root plugin.json */
export const PLUGIN_MANIFEST_FILES = ['.claude-plugin/plugin.json', 'plugin.json'] as const;

/** Kiro Powers instructions file (frontmatter can stand in for a manifest) */
export const PLUGIN_POWER_FILE = 'POWER.md';

/** MCP config locations, in lookup order */
export const PLUGIN_MCP_FILES = ['.mcp.json', 'mcp.json'] as const;

/** Plugin names: lowercase letters, digits and hyphens, starting with a letter or digit */
export const PLUGIN_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

export function isValidPluginName(name: string): boolean {
  return PLUGIN_NAME_PATTERN.test(name);
}

/** Turn any text into a valid plugin name (or '' when nothing usable is left) */
export function toPluginName(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

export function getWorkspacePluginsPath(workspaceRoot: string): string {
  return join(workspaceRoot, PLUGINS_DIR_NAME);
}

export function getPluginPath(workspaceRoot: string, name: string): string {
  return join(getWorkspacePluginsPath(workspaceRoot), name);
}

export function getPluginStatePath(workspaceRoot: string): string {
  return join(getWorkspacePluginsPath(workspaceRoot), PLUGIN_STATE_FILE);
}

/** Variables a plugin's MCP config may use for its own folder (Claude Code and Nexgile spellings) */
export const PLUGIN_ROOT_VARIABLES = ['${CLAUDE_PLUGIN_ROOT}', '${NEXGILE_PLUGIN_ROOT}'] as const;

export function expandPluginRoot(value: string, pluginRoot: string): string {
  let out = value;
  for (const variable of PLUGIN_ROOT_VARIABLES) {
    out = out.split(variable).join(pluginRoot);
  }
  return out;
}
