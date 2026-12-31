// The code of this module lives in ./storage/*.ts (issue #90), one file per area.
// This file keeps the module's public surface: it re-exports everything it exported before.
import { CONFIG_DIR } from './paths.ts';
import type { StoredAttachment, StoredMessage } from '@nexgile/core/types';
import type { Workspace, AuthType } from '@nexgile/core/types';
import type { LlmConnection } from './llm-connections.ts';
import type { LlmProviderType } from './llm-connections.ts';

// Re-export CONFIG_DIR for convenience (centralized in paths.ts)
export { CONFIG_DIR } from './paths.ts';

// Re-export base types from core (single source of truth)
export type {
  WorkspaceInfo,
  Workspace,
  McpAuthType,
  AuthType,
  OAuthCredentials,
} from '@nexgile/core/types';

// Re-export types from core for convenience
export type { StoredAttachment, StoredMessage } from '@nexgile/core/types';

// ============================================
// LLM Connections
// ============================================

// Re-export types for convenience (imports are at top of file)
export type {
  LlmConnection,
  LlmProviderType,
  LlmAuthType,
  LlmConnectionWithStatus,
} from './llm-connections.ts';

export {
  loadConfigDefaults,
  ensureConfigDefaults,
  backupConfigFile,
  ensureConfigDir,
  loadStoredConfig,
  saveConfig,
  getConfigPath,
  clearAllConfig,
  getToolIconsDir,
  ensureToolIcons,
} from './storage/config-file.ts';
export type { StoredConfig, CrashReportingSettings, OfficeAddinsSettings } from './storage/config-file.ts';
export {
  getNotificationsEnabled,
  setNotificationsEnabled,
  getNotificationTypeSettings,
  setNotificationTypeEnabled,
  isNotificationKindEnabled,
  getAutoCapitalisation,
  setAutoCapitalisation,
  getSendMessageKey,
  setSendMessageKey,
  getSpellCheck,
  setSpellCheck,
  getPromptSuggestionsEnabled,
  setPromptSuggestionsEnabled,
  getAgentReactionsEnabled,
  setAgentReactionsEnabled,
  getPromptHintsEnabled,
  setPromptHintsEnabled,
  getKeepAwakeWhileRunning,
  setKeepAwakeWhileRunning,
  getCrashReportingConsent,
  getCrashReportingDecidedAt,
  getCrashReportInstallId,
  setCrashReportingConsent,
  getOwnSandboxAllowList,
  getSandboxSettings,
  setSandboxSettings,
  getKeepRunningInBackground,
  setKeepRunningInBackground,
  getSchedulesPaused,
  setSchedulesPaused,
  getRichToolDescriptions,
  setRichToolDescriptions,
  getExtendedPromptCache,
  setExtendedPromptCache,
  getBrowserToolEnabled,
  setBrowserToolEnabled,
  getAgentBrowser,
  getChosenAgentBrowser,
  setAgentBrowser,
  getChromeExtensionToken,
  setChromeExtensionToken,
  DEFAULT_OFFICE_ADDINS_PORT,
  getOfficeAddinsSettings,
  getOfficeAddinsEnabled,
  setOfficeAddinsSettings,
  getEnable1MContext,
  setEnable1MContext,
  getAutoCompactWindow,
  setAutoCompactWindow,
  getNewSessionModelChoice,
  setNewSessionModelChoice,
  getLastSessionChoice,
  rememberLastSessionChoice,
  type NewSessionModelChoice,
  type LastSessionChoice,
  SUBAGENT_MODELS,
  getSubagentModel,
  setSubagentModel,
  HOOK_MODELS,
  getCodeCompletion,
  setCodeCompletion,
  getHookModel,
  setHookModel,
  getHookProfile,
  setHookProfile,
  getHooksEnabled,
  setHooksEnabled,
  getHooksVerboseLogging,
  setHooksVerboseLogging,
  getIntentDetectionEnabled,
  setIntentDetectionEnabled,
  getDelegationAutoApprovals,
  getSpecDefaultWorkflow,
  setSpecDefaultWorkflow,
  setDelegationAutoApprovals,
  getAutoModeSettings,
  setAutoModeSettings,
  getSpinnerVerbsSetting,
  setSpinnerVerbsSetting,
  getRtkEnabled,
  getRtkExcludeCommands,
  setRtkEnabled,
  getTerminalCommandTimeoutSeconds,
  setTerminalCommandTimeoutSeconds,
  setMcpServersEnabled,
  setMcpToolSettings,
  getSkillListBudget,
  setSkillListBudget,
  getRunSlashCommandEnabled,
  getSkillShellEnabled,
  setSkillShellEnabled,
  getArtifactsSettings,
  setArtifactsSettings,
  getArtifactsPolicy,
  getArtifactsPolicyState,
  getArtifactCapabilitiesEnabled,
  getSkillSuggestionsEnabled,
  setSkillSuggestionsEnabled,
  setRunSlashCommandEnabled,
  getDefaultTerminalProfileId,
  setDefaultTerminalProfileId,
  getAgentIgnoreSettings,
  setAgentIgnoreSettings,
  getDecisionLayerSettings,
  setDecisionLayerSettings,
  getGitBashPath,
  setGitBashPath,
  clearGitBashPath,
} from './storage/preferences.ts';
export type { SubagentModel, HookModel, CrashReportingConsent, AgentBrowser, ArtifactsSettings } from './storage/preferences.ts';
export {
  generateWorkspaceId,
  findWorkspaceIcon,
  getWorkspaces,
  getActiveWorkspace,
  getWorkspaceByNameOrId,
  removeRemoteWorkspaces,
  setActiveWorkspace,
  switchWorkspaceAtomic,
  addWorkspace,
  syncWorkspaces,
  removeWorkspace,
} from './storage/workspaces.ts';
export {
  saveWorkspaceConversation,
  loadWorkspaceConversation,
  getWorkspaceDataPath,
  clearWorkspaceConversation,
  saveWorkspacePlan,
  loadWorkspacePlan,
  clearWorkspacePlan,
} from './storage/workspace-data.ts';
export type { WorkspaceConversation } from './storage/workspace-data.ts';
export { anyoneDrafts, appendToSessionDraft, getSessionDraft, setSessionDraft, deleteSessionDraft, getAllSessionDrafts } from './storage/drafts.ts';
export type { DraftAttachmentContent, DraftAttachmentRef, SessionDraft } from './storage/drafts.ts';
export {
  getAppThemePath,
  getAppThemesDir,
  loadAppTheme,
  saveAppTheme,
  ensurePresetThemes,
  loadPresetThemes,
  loadPresetTheme,
  getPresetThemesDir,
  resetPresetTheme,
  getColorTheme,
  setColorTheme,
} from './storage/themes.ts';
export {
  getDismissedUpdateVersion,
  setDismissedUpdateVersion,
  clearDismissedUpdateVersion,
  getLastLaunchedVersion,
  setLastLaunchedVersion,
  getUpdateHoldVersion,
  setUpdateHoldVersion,
  clearUpdateHoldVersion,
  isSetupDeferred,
  setSetupDeferred,
  getUpdateChannel,
  getUpdateChannelState,
  setUpdateChannel,
} from './storage/app-state.ts';
export type { UpdateChannelState } from './storage/app-state.ts';
export {
  shouldMigratePiOpenAiProvider,
  shouldRepairPiApiKeyCodexProvider,
  inferModelSelectionMode,
  migrateLegacyLlmConnectionsConfig,
  migrateOrphanedDefaultConnections,
  migrateLegacyCredentials,
} from './storage/llm-connection-migrations.ts';
export {
  getLlmConnections,
  getLlmConnection,
  addLlmConnection,
  updateLlmConnection,
  deleteLlmConnection,
  removeManagedLlmConnection,
  upsertManagedLlmConnection,
  getDefaultLlmConnection,
  setDefaultLlmConnection,
  getDefaultThinkingLevel,
  setDefaultThinkingLevel,
  touchLlmConnection,
  resolveLlmCredentialSlug,
  duplicateLlmConnection,
  renameLlmConnection,
  deleteLlmProfile,
  detachLlmProfileCredentials,
} from './storage/llm-connections.ts';
export { getNetworkProxySettings, setNetworkProxySettings } from './storage/network-proxy.ts';
export { getCloudSettings, setCloudSettings, type CloudSettings } from './storage/cloud.ts';
export { getOpenTelemetrySettings, setOpenTelemetrySettings } from './storage/open-telemetry.ts';
export { getBrowserSitePolicy, setBrowserSitePolicy } from './storage/browser-site-policy.ts';
export { getBrowserSettings, setBrowserSettings, onBrowserSettingsChanged, isBrowserToolAvailable } from './storage/browser-settings.ts';
export { getThreadsSettings, setThreadsSettings, onThreadsSettingsChanged } from './storage/threads-settings.ts';
export { getMcpApprovedEnvVars, getMcpApprovedEnvVarSettings, setMcpApprovedEnvVars } from './storage/mcp-env-allowlist.ts';
export type { McpApprovedEnvVarSettings } from './mcp-env-expansion.ts';
