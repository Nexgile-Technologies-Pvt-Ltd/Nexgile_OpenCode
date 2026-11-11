/**
 * Claude Code sync (#65, CW-32): skills, plugins and MCP servers kept in sync
 * between a workspace and Claude Code. See types.ts for the mapping.
 */

export * from './types.ts';
export {
  getClaudeConfigDir,
  getClaudeUserSkillsDir,
  getClaudePluginsRoot,
  getClaudeJsonFile,
  getClaudeProjectSkillsDir,
  getNexgileProjectSkillsDir,
  getSyncStateFile,
  getSyncBackupsDir,
} from './paths.ts';
export {
  discoverClaudeCode,
  discoverClaudeSkills,
  discoverClaudePlugins,
  discoverClaudeMcpServers,
  readClaudeInstalledPlugins,
  readClaudeEnabledPlugins,
  normalizeSkillMarkdown,
  snapshotFolder,
  type ClaudeCodeDiscovery,
  type ClaudeSkillInfo,
  type ClaudePluginInfo,
  type ClaudeMcpServerInfo,
  type ClaudeInstalledPluginEntry,
} from './discovery.ts';
export { planEntry, planSync, directionAllows, type SyncEntry, type SyncAction, type SyncSideSnapshot } from './plan.ts';
export { readSyncState, readSyncSettings, updateSyncSettings, normalizeSyncSettings } from './state.ts';
export {
  runClaudeCodeSync,
  resolveClaudeCodeSyncConflict,
  reviewClaudeCodeSyncItem,
  buildClaudeCodeSyncStatus,
  collectSyncEntries,
  getClaudeCodeSyncWatchRoots,
  type ClaudeCodeSyncContext,
  type ClaudeCodeSyncRunResult,
  type ClaudeCodeSyncChanges,
} from './engine.ts';
export {
  ClaudeCodeSyncService,
  ClaudeCodeSyncRegistry,
  expandWatchRoots,
  type ClaudeCodeSyncServiceOptions,
} from './service.ts';
