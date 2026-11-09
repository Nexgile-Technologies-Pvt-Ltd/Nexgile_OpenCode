/**
 * Where Claude Code keeps its files. Every path is computed on call so a
 * changed HOME (tests) or CLAUDE_CONFIG_DIR is honoured.
 *
 * - Config folder: $CLAUDE_CONFIG_DIR, else ~/.claude
 * - Plugins root: $CLAUDE_CODE_PLUGIN_CACHE_DIR, else {config}/plugins
 * - User MCP servers: {config}/.claude.json when CLAUDE_CONFIG_DIR is set, else ~/.claude.json
 */

import { homedir } from 'os';
import { join } from 'path';

function env(name: string): string | undefined {
  const value = process.env[name];
  return value && value.trim() ? value.trim() : undefined;
}

/**
 * The user's home folder, read from HOME (USERPROFILE on Windows) on every call:
 * some runtimes cache os.homedir() at startup, and tests point HOME at a temp folder.
 */
export function getHomeDir(): string {
  return (process.platform === 'win32' ? env('USERPROFILE') ?? env('HOME') : env('HOME')) ?? homedir();
}

export function getClaudeConfigDir(): string {
  return env('CLAUDE_CONFIG_DIR') ?? join(getHomeDir(), '.claude');
}

export function getClaudeUserSkillsDir(): string {
  return join(getClaudeConfigDir(), 'skills');
}

export function getClaudePluginsRoot(): string {
  return env('CLAUDE_CODE_PLUGIN_CACHE_DIR') ?? join(getClaudeConfigDir(), 'plugins');
}

export function getClaudeInstalledPluginsFile(): string {
  return join(getClaudePluginsRoot(), 'installed_plugins.json');
}

export function getClaudeUserSettingsFile(): string {
  return join(getClaudeConfigDir(), 'settings.json');
}

export function getClaudeJsonFile(): string {
  const configDir = env('CLAUDE_CONFIG_DIR');
  return configDir ? join(configDir, '.claude.json') : join(getHomeDir(), '.claude.json');
}

/** Claude Code project skills of a project folder */
export function getClaudeProjectSkillsDir(projectDir: string): string {
  return join(projectDir, '.claude', 'skills');
}

/** Nexgile project skills of a project folder (see skills/storage.ts PROJECT_AGENT_SKILLS_DIR) */
export function getNexgileProjectSkillsDir(projectDir: string): string {
  return join(projectDir, '.agents', 'skills');
}

/** Sync state folder of a workspace (not under skills/ or plugins/, so the config watcher ignores it) */
export function getSyncDir(workspaceRoot: string): string {
  return join(workspaceRoot, '.claude-code-sync');
}

export function getSyncStateFile(workspaceRoot: string): string {
  return join(getSyncDir(workspaceRoot), 'state.json');
}

export function getSyncBackupsDir(workspaceRoot: string): string {
  return join(getSyncDir(workspaceRoot), 'backups');
}

export function getSyncStagingDir(workspaceRoot: string): string {
  return join(getSyncDir(workspaceRoot), 'staging');
}
