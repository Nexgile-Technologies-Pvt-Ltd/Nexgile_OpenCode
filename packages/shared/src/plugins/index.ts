/**
 * Plugins Module
 *
 * Plugin packages bundle skills, sources (MCP and API), slash commands and
 * sub-agents, and activate by keyword. See types.ts for the folder layout.
 *
 * - Storage and install: install.ts (install/register/enable/customize/uninstall)
 * - Reading plugins: loader.ts (loadInstalledPlugins, validatePluginDir)
 * - Turn integration: activation.ts (keywords), invocations.ts (`/` commands)
 */

export * from './types.ts';
export {
  PLUGINS_DIR_NAME,
  PLUGIN_STATE_FILE,
  PLUGIN_MANIFEST_FILES,
  PLUGIN_MCP_FILES,
  PLUGIN_POWER_FILE,
  PLUGIN_NAME_PATTERN,
  isValidPluginName,
  toPluginName,
  getWorkspacePluginsPath,
  getPluginPath,
  getPluginStatePath,
} from './paths.ts';
export { readPluginManifest, readPluginMcpServers } from './manifest.ts';
export { readPluginState, getPluginRecord } from './state.ts';
export {
  loadInstalledPlugins,
  loadInstalledPlugin,
  loadEnabledPlugins,
  loadPluginFromDir,
  validatePluginDir,
  invalidatePluginsCache,
} from './loader.ts';
export {
  installPluginFromFolder,
  registerPlugin,
  uninstallPlugin,
  setPluginEnabled,
  updatePluginCustomization,
  computePluginContentHash,
  type InstallPluginOptions,
} from './install.ts';
export { syncPluginSources, mcpEntryToSourceConfig } from './sources.ts';
export {
  matchPluginKeywords,
  messageHasKeyword,
  buildPluginActivationContext,
  getPluginSourceSlugs,
} from './activation.ts';
export {
  listSlashInvocations,
  resolveSlashInvocation,
  expandCommandArguments,
  splitArguments,
} from './invocations.ts';
export { planPluginTurn, type PluginTurnPlan } from './turn.ts';
export { loadPluginAgentDefinitions, type PluginAgentDefinition } from './agents.ts';
