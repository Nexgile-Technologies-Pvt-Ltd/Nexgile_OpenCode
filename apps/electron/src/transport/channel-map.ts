/**
 * Channel map — maps ElectronAPI method names to IPC channels.
 *
 * Derived from preload/index.ts. This is the single source of truth for
 * the method→channel mapping used by buildClientApi().
 */

import { RPC_CHANNELS } from '../shared/types'
import type { ChannelMap } from './build-api'

function invoke(channel: string, transform?: (result: any) => any) {
  return { type: 'invoke' as const, channel, ...(transform && { transform }) }
}

function listener(channel: string) {
  return { type: 'listener' as const, channel }
}

export const CHANNEL_MAP = {
  // Session management
  getSessions: invoke(RPC_CHANNELS.sessions.GET),
  getUnreadSummary: invoke(RPC_CHANNELS.sessions.GET_UNREAD_SUMMARY),
  markAllSessionsRead: invoke(RPC_CHANNELS.sessions.MARK_ALL_READ),
  getSessionMessages: invoke(RPC_CHANNELS.sessions.GET_MESSAGES),
  createSession: invoke(RPC_CHANNELS.sessions.CREATE),
  deleteSession: invoke(RPC_CHANNELS.sessions.DELETE),
  sendMessage: invoke(RPC_CHANNELS.sessions.SEND_MESSAGE),
  cancelProcessing: invoke(RPC_CHANNELS.sessions.CANCEL),
  getBackgroundTaskOutput: invoke(RPC_CHANNELS.sessions.GET_BACKGROUND_TASK_OUTPUT),
  stopBackgroundTask: invoke(RPC_CHANNELS.sessions.STOP_BACKGROUND_TASK),

  // Tasks (Conductor)
  validateTask: invoke(RPC_CHANNELS.tasks.VALIDATE),
  createTask: invoke(RPC_CHANNELS.tasks.CREATE),
  generateTask: invoke(RPC_CHANNELS.tasks.GENERATE),
  runTask: invoke(RPC_CHANNELS.tasks.RUN),
  pauseTask: invoke(RPC_CHANNELS.tasks.PAUSE),
  resumeTask: invoke(RPC_CHANNELS.tasks.RESUME),
  stopTask: invoke(RPC_CHANNELS.tasks.STOP),
  getTask: invoke(RPC_CHANNELS.tasks.GET),
  listTasks: invoke(RPC_CHANNELS.tasks.LIST),
  getTaskResults: invoke(RPC_CHANNELS.tasks.GET_RESULTS),
  listWorkflows: invoke(RPC_CHANNELS.tasks.LIST_WORKFLOWS),
  getWorkflowRun: invoke(RPC_CHANNELS.tasks.GET_WORKFLOW_RUN),
  startWorkflow: invoke(RPC_CHANNELS.tasks.START_WORKFLOW),
  decideWorkflowApproval: invoke(RPC_CHANNELS.tasks.DECIDE_APPROVAL),
  installWorkflowRecipe: invoke(RPC_CHANNELS.tasks.INSTALL_RECIPE),
  onTaskGenerated: listener(RPC_CHANNELS.tasks.GENERATED),
  respondToPermission: invoke(RPC_CHANNELS.sessions.RESPOND_TO_PERMISSION),
  respondToCredential: invoke(RPC_CHANNELS.sessions.RESPOND_TO_CREDENTIAL),
  respondToElicitation: invoke(RPC_CHANNELS.sessions.RESPOND_TO_ELICITATION),
  respondToUserQuestion: invoke(RPC_CHANNELS.sessions.RESPOND_TO_USER_QUESTION),
  sessionCommand: invoke(RPC_CHANNELS.sessions.COMMAND),
  exportSession: invoke(RPC_CHANNELS.sessions.EXPORT),
  importSession: invoke(RPC_CHANNELS.sessions.IMPORT),
  exportRemoteSessionTransfer: invoke(RPC_CHANNELS.sessions.EXPORT_REMOTE_TRANSFER),
  importRemoteSessionTransfer: invoke(RPC_CHANNELS.sessions.IMPORT_REMOTE_TRANSFER),
  getPendingPlanExecution: invoke(RPC_CHANNELS.sessions.GET_PENDING_PLAN_EXECUTION),
  getSessionPermissionModeState: invoke(RPC_CHANNELS.sessions.GET_PERMISSION_MODE_STATE),

  // Event listeners
  onSessionEvent: listener(RPC_CHANNELS.sessions.EVENT),
  onUnreadSummaryChanged: listener(RPC_CHANNELS.sessions.UNREAD_SUMMARY_CHANGED),

  // Transport reliability
  onReconnected: listener('__transport:reconnected'),

  // Workspace management
  getWorkspaces: invoke(RPC_CHANNELS.workspaces.GET),
  createWorkspace: invoke(RPC_CHANNELS.workspaces.CREATE),
  checkWorkspaceSlug: invoke(RPC_CHANNELS.workspaces.CHECK_SLUG),

  // Window management
  getWindowWorkspace: invoke(RPC_CHANNELS.window.GET_WORKSPACE),
  getWindowMode: invoke(RPC_CHANNELS.window.GET_MODE),
  openWorkspace: invoke(RPC_CHANNELS.window.OPEN_WORKSPACE),
  openSessionInNewWindow: invoke(RPC_CHANNELS.window.OPEN_SESSION_IN_NEW_WINDOW),
  switchWorkspace: invoke(RPC_CHANNELS.window.SWITCH_WORKSPACE),
  closeWindow: invoke(RPC_CHANNELS.window.CLOSE),
  confirmCloseWindow: invoke(RPC_CHANNELS.window.CONFIRM_CLOSE),
  cancelCloseWindow: invoke(RPC_CHANNELS.window.CANCEL_CLOSE),
  onCloseRequested: listener(RPC_CHANNELS.window.CLOSE_REQUESTED),
  setTrafficLightsVisible: invoke(RPC_CHANNELS.window.SET_TRAFFIC_LIGHTS),

  // File operations
  readFile: invoke(RPC_CHANNELS.file.READ),
  fileExists: invoke(RPC_CHANNELS.file.EXISTS),
  readFileDataUrl: invoke(RPC_CHANNELS.file.READ_DATA_URL),
  readFilePreviewDataUrl: invoke(RPC_CHANNELS.file.READ_PREVIEW_DATA_URL),
  readFileBinary: invoke(RPC_CHANNELS.file.READ_BINARY),
  openFileDialog: invoke(RPC_CHANNELS.file.OPEN_DIALOG),
  readFileAttachment: invoke(RPC_CHANNELS.file.READ_ATTACHMENT),
  readUserAttachment: invoke(RPC_CHANNELS.file.READ_USER_ATTACHMENT),
  storeAttachment: invoke(RPC_CHANNELS.file.STORE_ATTACHMENT),
  generateThumbnail: invoke(RPC_CHANNELS.file.GENERATE_THUMBNAIL),
  previewOfficeFile: invoke(RPC_CHANNELS.file.OFFICE_PREVIEW),
  grantHtmlPreviewFolder: invoke(RPC_CHANNELS.file.GRANT_HTML_PREVIEW_FOLDER),

  // Theme
  getSystemTheme: invoke(RPC_CHANNELS.theme.GET_SYSTEM_PREFERENCE),
  setArtifactFrameTheme: invoke(RPC_CHANNELS.theme.SET_FRAME_THEME),
  collectArtifactFrameFormState: invoke(RPC_CHANNELS.theme.COLLECT_FRAME_FORM_STATE),
  restoreArtifactFrameFormState: invoke(RPC_CHANNELS.theme.RESTORE_FRAME_FORM_STATE),
  onSystemThemeChange: listener(RPC_CHANNELS.theme.SYSTEM_CHANGED),

  // System
  getVersions: invoke(RPC_CHANNELS.system.VERSIONS),
  getHomeDir: invoke(RPC_CHANNELS.system.HOME_DIR),
  isDebugMode: invoke(RPC_CHANNELS.system.IS_DEBUG_MODE),

  // Auto-update
  checkForUpdates: invoke(RPC_CHANNELS.update.CHECK),
  getUpdateInfo: invoke(RPC_CHANNELS.update.GET_INFO),
  installUpdate: invoke(RPC_CHANNELS.update.INSTALL),
  dismissUpdate: invoke(RPC_CHANNELS.update.DISMISS),
  getDismissedUpdateVersion: invoke(RPC_CHANNELS.update.GET_DISMISSED),
  listUpdateVersions: invoke(RPC_CHANNELS.update.LIST_VERSIONS),
  installUpdateVersion: invoke(RPC_CHANNELS.update.INSTALL_VERSION),
  getUpdateChannel: invoke(RPC_CHANNELS.update.GET_CHANNEL),
  setUpdateChannel: invoke(RPC_CHANNELS.update.SET_CHANNEL),
  onUpdateAvailable: listener(RPC_CHANNELS.update.AVAILABLE),
  onUpdateDownloadProgress: listener(RPC_CHANNELS.update.DOWNLOAD_PROGRESS),

  // Output panel (MCP and hook logs) and log export
  listOutputLogs: invoke(RPC_CHANNELS.output.LIST),
  clearOutputLogs: invoke(RPC_CHANNELS.output.CLEAR),
  onOutputLogsAppended: listener(RPC_CHANNELS.output.APPENDED),
  getLogsInfo: invoke(RPC_CHANNELS.output.GET_LOGS_INFO),
  exportLogs: invoke(RPC_CHANNELS.output.EXPORT_LOGS),
  openLogsFolder: invoke(RPC_CHANNELS.output.OPEN_LOGS_FOLDER),

  // Release notes
  getReleaseNotes: invoke(RPC_CHANNELS.releaseNotes.GET),
  getLatestReleaseVersion: invoke(RPC_CHANNELS.releaseNotes.GET_LATEST_VERSION),

  // Shell operations
  openUrl: invoke(RPC_CHANNELS.shell.OPEN_URL),
  openFile: invoke(RPC_CHANNELS.shell.OPEN_FILE),
  showInFolder: invoke(RPC_CHANNELS.shell.SHOW_IN_FOLDER),

  // Menu event listeners
  onMenuNewChat: listener(RPC_CHANNELS.menu.NEW_CHAT),
  onMenuOpenSettings: listener(RPC_CHANNELS.menu.OPEN_SETTINGS),
  onMenuKeyboardShortcuts: listener(RPC_CHANNELS.menu.KEYBOARD_SHORTCUTS),
  onMenuOpenOutput: listener(RPC_CHANNELS.menu.OPEN_OUTPUT),
  onMenuToggleFocusMode: listener(RPC_CHANNELS.menu.TOGGLE_FOCUS_MODE),
  onMenuToggleSidebar: listener(RPC_CHANNELS.menu.TOGGLE_SIDEBAR),
  onMenuToggleSidebarPosition: listener(RPC_CHANNELS.menu.TOGGLE_SIDEBAR_POSITION),
  onMenuToggleEditorPosition: listener(RPC_CHANNELS.menu.TOGGLE_EDITOR_POSITION),

  // Deep link
  onDeepLinkNavigate: listener(RPC_CHANNELS.deeplink.NAVIGATE),
  deepLinkListenerReady: invoke(RPC_CHANNELS.deeplink.LISTENER_READY),
  onOpenDocs: listener(RPC_CHANNELS.docs.OPEN),

  // Auth
  showLogoutConfirmation: invoke(RPC_CHANNELS.auth.SHOW_LOGOUT_CONFIRMATION),
  showDeleteSessionConfirmation: invoke(RPC_CHANNELS.auth.SHOW_DELETE_SESSION_CONFIRMATION),
  logout: invoke(RPC_CHANNELS.auth.LOGOUT),
  getCredentialHealth: invoke(RPC_CHANNELS.credentials.HEALTH_CHECK),

  // Onboarding
  getAuthState: invoke(RPC_CHANNELS.onboarding.GET_AUTH_STATE),
  getSetupNeeds: invoke(RPC_CHANNELS.onboarding.GET_AUTH_STATE, r => r.setupNeeds),
  startWorkspaceMcpOAuth: invoke(RPC_CHANNELS.onboarding.START_MCP_OAUTH),
  startClaudeOAuth: invoke(RPC_CHANNELS.onboarding.START_CLAUDE_OAUTH),
  exchangeClaudeCode: invoke(RPC_CHANNELS.onboarding.EXCHANGE_CLAUDE_CODE),
  hasClaudeOAuthState: invoke(RPC_CHANNELS.onboarding.HAS_CLAUDE_OAUTH_STATE),
  clearClaudeOAuthState: invoke(RPC_CHANNELS.onboarding.CLEAR_CLAUDE_OAUTH_STATE),
  deferSetup: invoke(RPC_CHANNELS.onboarding.DEFER_SETUP),

  // ChatGPT OAuth
  startChatGptOAuth: invoke(RPC_CHANNELS.chatgpt.START_OAUTH),
  cancelChatGptOAuth: invoke(RPC_CHANNELS.chatgpt.CANCEL_OAUTH),
  getChatGptAuthStatus: invoke(RPC_CHANNELS.chatgpt.GET_AUTH_STATUS),
  chatGptLogout: invoke(RPC_CHANNELS.chatgpt.LOGOUT),

  // GitHub Copilot OAuth
  startCopilotOAuth: invoke(RPC_CHANNELS.copilot.START_OAUTH),
  cancelCopilotOAuth: invoke(RPC_CHANNELS.copilot.CANCEL_OAUTH),
  getCopilotAuthStatus: invoke(RPC_CHANNELS.copilot.GET_AUTH_STATUS),
  copilotLogout: invoke(RPC_CHANNELS.copilot.LOGOUT),
  onCopilotDeviceCode: listener(RPC_CHANNELS.copilot.DEVICE_CODE),

  // Server info (REMOTE_ELIGIBLE)
  getServerHomeDir: invoke(RPC_CHANNELS.server.HOME_DIR),

  // Settings - API Setup
  setupLlmConnection: invoke(RPC_CHANNELS.settings.SETUP_LLM_CONNECTION),
  testLlmConnectionSetup: invoke(RPC_CHANNELS.settings.TEST_LLM_CONNECTION_SETUP),
  getDefaultThinkingLevel: invoke(RPC_CHANNELS.settings.GET_DEFAULT_THINKING_LEVEL),
  setDefaultThinkingLevel: invoke(RPC_CHANNELS.settings.SET_DEFAULT_THINKING_LEVEL),
  getAutoCompactWindow: invoke(RPC_CHANNELS.settings.GET_AUTO_COMPACT_WINDOW),
  setAutoCompactWindow: invoke(RPC_CHANNELS.settings.SET_AUTO_COMPACT_WINDOW),
  getTerminalCommandTimeout: invoke(RPC_CHANNELS.settings.GET_TERMINAL_COMMAND_TIMEOUT),
  setTerminalCommandTimeout: invoke(RPC_CHANNELS.settings.SET_TERMINAL_COMMAND_TIMEOUT),
  getTerminalProfiles: invoke(RPC_CHANNELS.settings.GET_TERMINAL_PROFILES),
  setDefaultTerminalProfile: invoke(RPC_CHANNELS.settings.SET_DEFAULT_TERMINAL_PROFILE),
  getNewSessionModelChoice: invoke(RPC_CHANNELS.settings.GET_NEW_SESSION_MODEL_CHOICE),
  setNewSessionModelChoice: invoke(RPC_CHANNELS.settings.SET_NEW_SESSION_MODEL_CHOICE),
  getModelChoice: invoke(RPC_CHANNELS.settings.GET_MODEL_CHOICE),
  setModelChoice: invoke(RPC_CHANNELS.settings.SET_MODEL_CHOICE),
  getSubagentModel: invoke(RPC_CHANNELS.settings.GET_SUBAGENT_MODEL),
  setSubagentModel: invoke(RPC_CHANNELS.settings.SET_SUBAGENT_MODEL),
  getHookModel: invoke(RPC_CHANNELS.settings.GET_HOOK_MODEL),
  setHookModel: invoke(RPC_CHANNELS.settings.SET_HOOK_MODEL),
  getIntentDetection: invoke(RPC_CHANNELS.settings.GET_INTENT_DETECTION),
  setIntentDetection: invoke(RPC_CHANNELS.settings.SET_INTENT_DETECTION),
  getDelegationAutoApprovals: invoke(RPC_CHANNELS.settings.GET_DELEGATION_AUTO_APPROVALS),
  setDelegationAutoApprovals: invoke(RPC_CHANNELS.settings.SET_DELEGATION_AUTO_APPROVALS),
  getSpecDefaultWorkflow: invoke(RPC_CHANNELS.settings.GET_SPEC_DEFAULT_WORKFLOW),
  setSpecDefaultWorkflow: invoke(RPC_CHANNELS.settings.SET_SPEC_DEFAULT_WORKFLOW),
  getNetworkProxySettings: invoke(RPC_CHANNELS.settings.GET_NETWORK_PROXY),
  setNetworkProxySettings: invoke(RPC_CHANNELS.settings.SET_NETWORK_PROXY),
  getBrowserSitePolicy: invoke(RPC_CHANNELS.settings.GET_BROWSER_SITE_POLICY),
  setBrowserSitePolicy: invoke(RPC_CHANNELS.settings.SET_BROWSER_SITE_POLICY),
  getMcpApprovedEnvVars: invoke(RPC_CHANNELS.settings.GET_MCP_APPROVED_ENV_VARS),
  setMcpApprovedEnvVars: invoke(RPC_CHANNELS.settings.SET_MCP_APPROVED_ENV_VARS),

  // Nexgile account sign-in, for licensing only (#82)
  getNexgileAccountStatus: invoke(RPC_CHANNELS.account.GET_STATUS),
  startNexgileSignIn: invoke(RPC_CHANNELS.account.START_SIGN_IN),
  cancelNexgileSignIn: invoke(RPC_CHANNELS.account.CANCEL_SIGN_IN),
  signOutNexgileAccount: invoke(RPC_CHANNELS.account.SIGN_OUT),
  checkNexgileLicense: invoke(RPC_CHANNELS.account.CHECK_LICENSE),

  // OpenTelemetry export (#80)
  getManagedSettings: invoke(RPC_CHANNELS.managedSettings.GET),
  refreshManagedSettings: invoke(RPC_CHANNELS.managedSettings.REFRESH),
  onManagedSettingsChanged: listener(RPC_CHANNELS.managedSettings.CHANGED),
  getOpenTelemetrySettings: invoke(RPC_CHANNELS.telemetry.GET_OTEL_SETTINGS),
  setOpenTelemetrySettings: invoke(RPC_CHANNELS.telemetry.SET_OTEL_SETTINGS),
  getOpenTelemetryStatus: invoke(RPC_CHANNELS.telemetry.GET_OTEL_STATUS),
  sendOpenTelemetryTest: invoke(RPC_CHANNELS.telemetry.SEND_OTEL_TEST),

  // Design systems for artifacts (ART-32, #265)
  getDesignSystem: invoke(RPC_CHANNELS.designSystem.GET),
  saveDesignSystemAsDefault: invoke(RPC_CHANNELS.designSystem.SAVE_AS_DEFAULT),
  editDesignSystem: invoke(RPC_CHANNELS.designSystem.EDIT),

  // Office add-ins (#71)
  getOfficeState: invoke(RPC_CHANNELS.office.GET_STATE),
  setOfficeSettings: invoke(RPC_CHANNELS.office.SET_SETTINGS),
  newOfficePairingCode: invoke(RPC_CHANNELS.office.NEW_PAIRING_CODE),
  trustOfficeCertificate: invoke(RPC_CHANNELS.office.TRUST_CERTIFICATE),
  installOfficeAddins: invoke(RPC_CHANNELS.office.INSTALL_ADDINS),
  showOfficeManifest: invoke(RPC_CHANNELS.office.SHOW_MANIFEST),
  disconnectOfficeDocument: invoke(RPC_CHANNELS.office.DISCONNECT_DOCUMENT),
  revokeOfficeClients: invoke(RPC_CHANNELS.office.REVOKE_ALL),

  // Audit export (#81)
  exportAuditRecord: invoke(RPC_CHANNELS.audit.EXPORT),
  verifyAuditRecord: invoke(RPC_CHANNELS.audit.VERIFY),

  // Pi provider discovery
  getPiApiKeyProviders: invoke(RPC_CHANNELS.pi.GET_API_KEY_PROVIDERS),
  getPiProviderBaseUrl: invoke(RPC_CHANNELS.pi.GET_PROVIDER_BASE_URL),
  getPiProviderModels: invoke(RPC_CHANNELS.pi.GET_PROVIDER_MODELS),

  // Session-specific model
  getSessionModel: invoke(RPC_CHANNELS.sessions.GET_MODEL),
  setSessionModel: invoke(RPC_CHANNELS.sessions.SET_MODEL),

  // Workspace Settings
  getWorkspaceSettings: invoke(RPC_CHANNELS.workspace.SETTINGS_GET),
  updateWorkspaceSetting: invoke(RPC_CHANNELS.workspace.SETTINGS_UPDATE),

  // Folder dialog
  openFolderDialog: invoke(RPC_CHANNELS.dialog.OPEN_FOLDER),
  saveTextFile: invoke(RPC_CHANNELS.dialog.SAVE_TEXT_FILE),
  savePdfFile: invoke(RPC_CHANNELS.dialog.SAVE_PDF_FILE),
  submitFeedback: invoke(RPC_CHANNELS.feedback.SUBMIT),
  getFeedbackStatus: invoke(RPC_CHANNELS.feedback.GET_STATUS),

  // Filesystem search
  searchFiles: invoke(RPC_CHANNELS.fs.SEARCH),

  // Server filesystem browsing (remote mode)
  listServerDirectory: invoke(RPC_CHANNELS.fs.LIST_DIRECTORY),

  // Debug logging
  debugLog: invoke(RPC_CHANNELS.debug.LOG),

  // User Preferences
  readPreferences: invoke(RPC_CHANNELS.preferences.READ),
  writePreferences: invoke(RPC_CHANNELS.preferences.WRITE),

  // Session Drafts
  getDraft: invoke(RPC_CHANNELS.drafts.GET),
  setDraft: invoke(RPC_CHANNELS.drafts.SET),
  deleteDraft: invoke(RPC_CHANNELS.drafts.DELETE),
  getAllDrafts: invoke(RPC_CHANNELS.drafts.GET_ALL),

  // Session Info Panel
  getSessionFiles: invoke(RPC_CHANNELS.sessions.GET_FILES),
  getSessionNotes: invoke(RPC_CHANNELS.sessions.GET_NOTES),
  setSessionNotes: invoke(RPC_CHANNELS.sessions.SET_NOTES),
  watchSessionFiles: invoke(RPC_CHANNELS.sessions.WATCH_FILES),
  unwatchSessionFiles: invoke(RPC_CHANNELS.sessions.UNWATCH_FILES),
  onSessionFilesChanged: listener(RPC_CHANNELS.sessions.FILES_CHANGED),

  // Sources
  getSources: invoke(RPC_CHANNELS.sources.GET),
  createSource: invoke(RPC_CHANNELS.sources.CREATE),
  deleteSource: invoke(RPC_CHANNELS.sources.DELETE),
  startSourceOAuth: invoke(RPC_CHANNELS.sources.START_OAUTH),
  saveSourceCredentials: invoke(RPC_CHANNELS.sources.SAVE_CREDENTIALS),
  getSourcePermissionsConfig: invoke(RPC_CHANNELS.sources.GET_PERMISSIONS),
  getWorkspacePermissionsConfig: invoke(RPC_CHANNELS.workspace.GET_PERMISSIONS),
  getDefaultPermissionsConfig: invoke(RPC_CHANNELS.permissions.GET_DEFAULTS),
  onDefaultPermissionsChanged: listener(RPC_CHANNELS.permissions.DEFAULTS_CHANGED),
  getMcpTools: invoke(RPC_CHANNELS.sources.GET_MCP_TOOLS),
  setSourceToolPermission: invoke(RPC_CHANNELS.sources.SET_TOOL_PERMISSION),
  setPermissionPreset: invoke(RPC_CHANNELS.permissions.SET_PRESET),
  removePermissionRule: invoke(RPC_CHANNELS.permissions.REMOVE_RULE),
  onWorkspacePermissionsChanged: listener(RPC_CHANNELS.permissions.WORKSPACE_CHANGED),
  listTrustedFolders: invoke(RPC_CHANNELS.trust.LIST),
  addTrustedFolder: invoke(RPC_CHANNELS.trust.ADD),
  removeTrustedFolder: invoke(RPC_CHANNELS.trust.REMOVE),
  isFolderTrusted: invoke(RPC_CHANNELS.trust.CHECK),

  // Session content search
  searchSessionContent: invoke(RPC_CHANNELS.sessions.SEARCH_CONTENT),

  // OAuth (server-owned credentials)
  oauthRevoke: invoke(RPC_CHANNELS.oauth.REVOKE),

  // Sources change listener
  onSourcesChanged: listener(RPC_CHANNELS.sources.CHANGED),

  // Skills
  getSkills: invoke(RPC_CHANNELS.skills.GET),
  getSkillFiles: invoke(RPC_CHANNELS.skills.GET_FILES),
  deleteSkill: invoke(RPC_CHANNELS.skills.DELETE),
  searchSkillsMarketplace: invoke(RPC_CHANNELS.skills.MARKETPLACE_SEARCH),
  setSkillsMarketplaceGithubToken: invoke(RPC_CHANNELS.skills.MARKETPLACE_SET_GITHUB_TOKEN),
  getSkillsMarketplaceDetail: invoke(RPC_CHANNELS.skills.MARKETPLACE_DETAIL),
  installMarketplaceSkill: invoke(RPC_CHANNELS.skills.MARKETPLACE_INSTALL),
  updateMarketplaceSkill: invoke(RPC_CHANNELS.skills.MARKETPLACE_UPDATE),
  uninstallMarketplaceSkill: invoke(RPC_CHANNELS.skills.MARKETPLACE_UNINSTALL),
  getMarketplaceSkillInstalls: invoke(RPC_CHANNELS.skills.MARKETPLACE_INSTALLED),
  resolveSkillGithubUrl: invoke(RPC_CHANNELS.skills.MARKETPLACE_RESOLVE_URL),
  cancelSkillScan: invoke(RPC_CHANNELS.skills.MARKETPLACE_SCAN_CANCEL),
  onSkillScanProgress: listener(RPC_CHANNELS.skills.MARKETPLACE_SCAN_PROGRESS),
  getSkillsPolicy: invoke(RPC_CHANNELS.skills.GET_POLICY),
  syncOrgSkills: invoke(RPC_CHANNELS.skills.ORG_SYNC),
  addOrgSkillsRepository: invoke(RPC_CHANNELS.skills.ORG_ADD),
  removeOrgSkillsRepository: invoke(RPC_CHANNELS.skills.ORG_REMOVE),
  listSkillMcpServers: invoke(RPC_CHANNELS.skills.MCP_LIST),
  decideSkillMcp: invoke(RPC_CHANNELS.skills.MCP_DECIDE),
  onSkillMcpChanged: listener(RPC_CHANNELS.skills.MCP_CHANGED),
  openSkillInEditor: invoke(RPC_CHANNELS.skills.OPEN_EDITOR),
  openSkillInFinder: invoke(RPC_CHANNELS.skills.OPEN_FINDER),
  getSkillsSettings: invoke(RPC_CHANNELS.skills.GET_SETTINGS),
  setSkillOverride: invoke(RPC_CHANNELS.skills.SET_OVERRIDE),
  setSkillListBudget: invoke(RPC_CHANNELS.skills.SET_LIST_BUDGET),
  setSkillShellEnabled: invoke(RPC_CHANNELS.skills.SET_SHELL_ENABLED),
  setSkillSuggestionsEnabled: invoke(RPC_CHANNELS.skills.SET_SUGGESTIONS_ENABLED),
  createSkill: invoke(RPC_CHANNELS.skills.CREATE),
  deleteSkillAt: invoke(RPC_CHANNELS.skills.DELETE_AT),
  setSkillModes: invoke(RPC_CHANNELS.skills.SET_MODES),
  onSkillsChanged: listener(RPC_CHANNELS.skills.CHANGED),

  // Plugins (#62)
  listPlugins: invoke(RPC_CHANNELS.plugins.LIST),
  getPlugin: invoke(RPC_CHANNELS.plugins.GET),
  installPluginFromFolder: invoke(RPC_CHANNELS.plugins.INSTALL_FROM_FOLDER),
  uninstallPlugin: invoke(RPC_CHANNELS.plugins.UNINSTALL),
  setPluginEnabled: invoke(RPC_CHANNELS.plugins.SET_ENABLED),
  updatePluginCustomization: invoke(RPC_CHANNELS.plugins.UPDATE_CUSTOMIZATION),
  validatePlugin: invoke(RPC_CHANNELS.plugins.VALIDATE),
  openPluginFolder: invoke(RPC_CHANNELS.plugins.OPEN_FOLDER),
  listSlashInvocations: invoke(RPC_CHANNELS.plugins.LIST_INVOCATIONS),
  resolveSlashInvocation: invoke(RPC_CHANNELS.plugins.RESOLVE_INVOCATION),
  onPluginsChanged: listener(RPC_CHANNELS.plugins.CHANGED),
  onCommandFilesChanged: listener(RPC_CHANNELS.plugins.COMMAND_FILES_CHANGED),
  // Settings → Slash Commands (MSH-11)
  listSlashCommandsSettings: invoke(RPC_CHANNELS.plugins.COMMANDS_LIST),
  createCommandFile: invoke(RPC_CHANNELS.plugins.COMMANDS_CREATE),
  deleteCommandFile: invoke(RPC_CHANNELS.plugins.COMMANDS_DELETE),
  setRunSlashCommandEnabled: invoke(RPC_CHANNELS.plugins.COMMANDS_SET_RUN_SLASH_COMMAND),
  // Plugin sources and updates (#63)
  installPluginFromGit: invoke(RPC_CHANNELS.plugins.INSTALL_FROM_GIT),
  installPluginFromArchive: invoke(RPC_CHANNELS.plugins.INSTALL_FROM_ARCHIVE),
  checkPluginUpdates: invoke(RPC_CHANNELS.plugins.CHECK_UPDATES),
  updatePlugin: invoke(RPC_CHANNELS.plugins.UPDATE),
  // Claude Code sync (#65)
  getClaudeCodeSyncStatus: invoke(RPC_CHANNELS.claudeCodeSync.GET_STATUS),
  updateClaudeCodeSyncSettings: invoke(RPC_CHANNELS.claudeCodeSync.UPDATE_SETTINGS),
  syncClaudeCodeNow: invoke(RPC_CHANNELS.claudeCodeSync.SYNC_NOW),
  resolveClaudeCodeSyncConflict: invoke(RPC_CHANNELS.claudeCodeSync.RESOLVE_CONFLICT),
  reviewClaudeCodeSyncItem: invoke(RPC_CHANNELS.claudeCodeSync.REVIEW),
  onClaudeCodeSyncChanged: listener(RPC_CHANNELS.claudeCodeSync.CHANGED),
  approvePluginReview: invoke(RPC_CHANNELS.plugins.APPROVE_REVIEW),
  // Catalog (#63)
  openMcpConfigFile: invoke(RPC_CHANNELS.mcpConfig.OPEN_FILE),
  previewMcpInstall: invoke(RPC_CHANNELS.mcpConfig.PREVIEW_INSTALL),
  installMcpServer: invoke(RPC_CHANNELS.mcpConfig.INSTALL),
  listProjectMcp: invoke(RPC_CHANNELS.mcpConfig.PROJECT_LIST),
  decideProjectMcp: invoke(RPC_CHANNELS.mcpConfig.PROJECT_DECIDE),
  onProjectMcpChanged: listener(RPC_CHANNELS.mcpConfig.PROJECT_CHANGED),
  getMcpMarketplaceInstallInfo: invoke(RPC_CHANNELS.mcpConfig.MARKETPLACE_INFO),
  installMcpFromMarketplace: invoke(RPC_CHANNELS.mcpConfig.MARKETPLACE_INSTALL),
  listMcpMarketplaceInstalled: invoke(RPC_CHANNELS.mcpConfig.MARKETPLACE_INSTALLED),
  updateMcpMarketplaceInstall: invoke(RPC_CHANNELS.mcpConfig.MARKETPLACE_UPDATE),
  uninstallMcpMarketplaceInstall: invoke(RPC_CHANNELS.mcpConfig.MARKETPLACE_UNINSTALL),
  // MCP Servers page (MCP-04)
  listMcpServers: invoke(RPC_CHANNELS.mcpConfig.SERVERS_LIST),
  setMcpServersEnabled: invoke(RPC_CHANNELS.mcpConfig.SERVERS_SET_ENABLED),
  setMcpToolSettings: invoke(RPC_CHANNELS.mcpConfig.SERVERS_SET_TOOL_SETTINGS),
  refreshMcpServers: invoke(RPC_CHANNELS.mcpConfig.SERVERS_REFRESH),
  startMcpServer: invoke(RPC_CHANNELS.mcpConfig.SERVER_START),
  setMcpServerEnabled: invoke(RPC_CHANNELS.mcpConfig.SERVER_SET_ENABLED),
  deleteMcpServer: invoke(RPC_CHANNELS.mcpConfig.SERVER_DELETE),
  getMcpServerDetail: invoke(RPC_CHANNELS.mcpConfig.SERVER_DETAIL),
  setMcpServerToolEnabled: invoke(RPC_CHANNELS.mcpConfig.SERVER_SET_TOOL_ENABLED),
  setMcpServerToolAlwaysAllow: invoke(RPC_CHANNELS.mcpConfig.SERVER_SET_TOOL_ALWAYS_ALLOW),
  setMcpServerTimeout: invoke(RPC_CHANNELS.mcpConfig.SERVER_SET_TIMEOUT),
  onMcpServersChanged: listener(RPC_CHANNELS.mcpConfig.SERVERS_CHANGED),
  listCatalog: invoke(RPC_CHANNELS.catalog.LIST),
  installCatalogEntry: invoke(RPC_CHANNELS.catalog.INSTALL),
  searchMcpMarketplace: invoke(RPC_CHANNELS.catalog.SEARCH_MCP),
  getCatalogSettings: invoke(RPC_CHANNELS.catalog.GET_SETTINGS),
  addCatalogRegistry: invoke(RPC_CHANNELS.catalog.ADD_REGISTRY),
  removeCatalogRegistry: invoke(RPC_CHANNELS.catalog.REMOVE_REGISTRY),
  setCatalogRegistryEnabled: invoke(RPC_CHANNELS.catalog.SET_REGISTRY_ENABLED),
  listMarketplaces: invoke(RPC_CHANNELS.marketplaces.LIST),
  addMarketplace: invoke(RPC_CHANNELS.marketplaces.ADD),
  removeMarketplace: invoke(RPC_CHANNELS.marketplaces.REMOVE),
  setMarketplaceEnabled: invoke(RPC_CHANNELS.marketplaces.SET_ENABLED),
  refreshMarketplaces: invoke(RPC_CHANNELS.marketplaces.REFRESH),
  // Specs (.nexgile/specs/<name>/)
  listSpecs: invoke(RPC_CHANNELS.specs.LIST),
  getSpec: invoke(RPC_CHANNELS.specs.GET),
  createSpec: invoke(RPC_CHANNELS.specs.CREATE),
  deleteSpec: invoke(RPC_CHANNELS.specs.DELETE),
  openSpecInEditor: invoke(RPC_CHANNELS.specs.OPEN_EDITOR),
  openSpecInFinder: invoke(RPC_CHANNELS.specs.OPEN_FINDER),
  approveSpecPhase: invoke(RPC_CHANNELS.specs.APPROVE_PHASE),
  reopenSpecPhase: invoke(RPC_CHANNELS.specs.REOPEN_PHASE),
  runSpecTasks: invoke(RPC_CHANNELS.specs.RUN_TASKS),
  stopSpecTasks: invoke(RPC_CHANNELS.specs.STOP_TASKS),
  syncSpecFiles: invoke(RPC_CHANNELS.specs.SYNC_FILES),
  onSpecsSynced: listener(RPC_CHANNELS.specs.SYNCED),
  prepareSpecPropertyTests: invoke(RPC_CHANNELS.specs.PREPARE_PROPERTY_TESTS),
  onSpecTaskStopped: listener(RPC_CHANNELS.specs.TASK_STOPPED),
  onSpecsChanged: listener(RPC_CHANNELS.specs.CHANGED),
  // Steering
  listSteering: invoke(RPC_CHANNELS.steering.LIST),
  getSteering: invoke(RPC_CHANNELS.steering.GET),
  createSteering: invoke(RPC_CHANNELS.steering.CREATE),
  saveSteering: invoke(RPC_CHANNELS.steering.SAVE),
  deleteSteering: invoke(RPC_CHANNELS.steering.DELETE),
  onSteeringChanged: listener(RPC_CHANNELS.steering.CHANGED),
  // Custom agents (E9-7)
  listCustomAgents: invoke(RPC_CHANNELS.customAgents.LIST),
  createCustomAgent: invoke(RPC_CHANNELS.customAgents.CREATE),
  setDefaultCustomAgent: invoke(RPC_CHANNELS.customAgents.SET_DEFAULT),
  listModes: invoke(RPC_CHANNELS.modes.LIST),
  onModesChanged: listener(RPC_CHANNELS.modes.CHANGED),
  saveCustomMode: invoke(RPC_CHANNELS.modes.SAVE),
  checkDeleteCustomMode: invoke(RPC_CHANNELS.modes.DELETE_CHECK),
  deleteCustomMode: invoke(RPC_CHANNELS.modes.DELETE),
  saveModePrompt: invoke(RPC_CHANNELS.modes.SAVE_PROMPT),
  resetModePromptField: invoke(RPC_CHANNELS.modes.RESET_PROMPT_FIELD),
  setGlobalModeInstructions: invoke(RPC_CHANNELS.modes.SET_INSTRUCTIONS),
  exportMode: invoke(RPC_CHANNELS.modes.EXPORT),
  importModes: invoke(RPC_CHANNELS.modes.IMPORT),
  getModeSystemPrompt: invoke(RPC_CHANNELS.modes.SYSTEM_PROMPT),
  modeRulesHaveContent: invoke(RPC_CHANNELS.modes.RULES_HAS_CONTENT),
  openModesConfig: invoke(RPC_CHANNELS.modes.OPEN_CONFIG),
  openModeRulesFile: invoke(RPC_CHANNELS.modes.OPEN_RULES_FILE),

  // Steering docs (E6-2)
  generateSteeringDocs: invoke(RPC_CHANNELS.steeringDocs.GENERATE),

  // Statuses
  listStatuses: invoke(RPC_CHANNELS.statuses.LIST),
  reorderStatuses: invoke(RPC_CHANNELS.statuses.REORDER),
  onStatusesChanged: listener(RPC_CHANNELS.statuses.CHANGED),

  // Labels
  listLabels: invoke(RPC_CHANNELS.labels.LIST),
  createLabel: invoke(RPC_CHANNELS.labels.CREATE),
  deleteLabel: invoke(RPC_CHANNELS.labels.DELETE),
  onLabelsChanged: listener(RPC_CHANNELS.labels.CHANGED),

  // LLM connections change listener
  onLlmConnectionsChanged: listener(RPC_CHANNELS.llmConnections.CHANGED),

  // Views
  listViews: invoke(RPC_CHANNELS.views.LIST),
  saveViews: invoke(RPC_CHANNELS.views.SAVE),

  // Tool icon mappings
  getToolIconMappings: invoke(RPC_CHANNELS.toolIcons.GET_MAPPINGS),

  // Workspace images
  readWorkspaceImage: invoke(RPC_CHANNELS.workspace.READ_IMAGE),
  writeWorkspaceImage: invoke(RPC_CHANNELS.workspace.WRITE_IMAGE),

  // Theme
  getAppTheme: invoke(RPC_CHANNELS.theme.GET_APP),
  loadPresetThemes: invoke(RPC_CHANNELS.theme.GET_PRESETS),
  loadPresetTheme: invoke(RPC_CHANNELS.theme.LOAD_PRESET),
  getColorTheme: invoke(RPC_CHANNELS.theme.GET_COLOR_THEME),
  setColorTheme: invoke(RPC_CHANNELS.theme.SET_COLOR_THEME),
  getWorkspaceColorTheme: invoke(RPC_CHANNELS.theme.GET_WORKSPACE_COLOR_THEME),
  setWorkspaceColorTheme: invoke(RPC_CHANNELS.theme.SET_WORKSPACE_COLOR_THEME),
  getAllWorkspaceThemes: invoke(RPC_CHANNELS.theme.GET_ALL_WORKSPACE_THEMES),
  getLogoUrl: invoke(RPC_CHANNELS.logo.GET_URL),
  onAppThemeChange: listener(RPC_CHANNELS.theme.APP_CHANGED),
  broadcastThemePreferences: invoke(RPC_CHANNELS.theme.BROADCAST_PREFERENCES),
  onThemePreferencesChange: listener(RPC_CHANNELS.theme.PREFERENCES_CHANGED),
  broadcastWorkspaceThemeChange: invoke(RPC_CHANNELS.theme.BROADCAST_WORKSPACE_THEME),
  onWorkspaceThemeChange: listener(RPC_CHANNELS.theme.WORKSPACE_THEME_CHANGED),

  // Notifications
  showNotification: invoke(RPC_CHANNELS.notification.SHOW),
  getNotificationsEnabled: invoke(RPC_CHANNELS.notification.GET_ENABLED),
  setNotificationsEnabled: invoke(RPC_CHANNELS.notification.SET_ENABLED),
  getNotificationTypes: invoke(RPC_CHANNELS.notification.GET_TYPES),
  setNotificationTypeEnabled: invoke(RPC_CHANNELS.notification.SET_TYPE_ENABLED),

  // Input settings
  getAutoCapitalisation: invoke(RPC_CHANNELS.input.GET_AUTO_CAPITALISATION),
  setAutoCapitalisation: invoke(RPC_CHANNELS.input.SET_AUTO_CAPITALISATION),
  getSendMessageKey: invoke(RPC_CHANNELS.input.GET_SEND_MESSAGE_KEY),
  setSendMessageKey: invoke(RPC_CHANNELS.input.SET_SEND_MESSAGE_KEY),
  getSpellCheck: invoke(RPC_CHANNELS.input.GET_SPELL_CHECK),
  setSpellCheck: invoke(RPC_CHANNELS.input.SET_SPELL_CHECK),
  getPromptSuggestions: invoke(RPC_CHANNELS.input.GET_PROMPT_SUGGESTIONS),
  setPromptSuggestions: invoke(RPC_CHANNELS.input.SET_PROMPT_SUGGESTIONS),
  getVoiceEngines: invoke(RPC_CHANNELS.input.GET_VOICE_ENGINES),
  transcribeVoice: invoke(RPC_CHANNELS.input.TRANSCRIBE_VOICE),

  // Power settings
  getKeepAwakeWhileRunning: invoke(RPC_CHANNELS.power.GET_KEEP_AWAKE),
  setKeepAwakeWhileRunning: invoke(RPC_CHANNELS.power.SET_KEEP_AWAKE),

  // Privacy: crash reporting consent
  getCrashReportingStatus: invoke(RPC_CHANNELS.privacy.GET_CRASH_REPORTING),
  setCrashReportingConsent: invoke(RPC_CHANNELS.privacy.SET_CRASH_REPORTING),
  getCredentialStorageStatus: invoke(RPC_CHANNELS.privacy.GET_CREDENTIAL_STORAGE),
  // Sandbox for agent commands
  getSandboxSettings: invoke(RPC_CHANNELS.sandbox.GET_SETTINGS),
  setSandboxSettings: invoke(RPC_CHANNELS.sandbox.SET_SETTINGS),
  getSandboxStatus: invoke(RPC_CHANNELS.sandbox.GET_STATUS),
  // Background running
  getBackgroundSettings: invoke(RPC_CHANNELS.background.GET_SETTINGS),
  setBackgroundSettings: invoke(RPC_CHANNELS.background.SET_SETTINGS),

  // Keyboard shortcuts (keybindings.json)
  getKeybindings: invoke(RPC_CHANNELS.keybindings.GET),
  updateKeybinding: invoke(RPC_CHANNELS.keybindings.UPDATE),
  resetAllKeybindings: invoke(RPC_CHANNELS.keybindings.RESET_ALL),
  openKeybindingsFile: invoke(RPC_CHANNELS.keybindings.OPEN_FILE),
  onKeybindingsChanged: listener(RPC_CHANNELS.keybindings.CHANGED),

  // Code editor / terminal settings (editor-settings.json) and the VS Code import (#26)
  getEditorSettings: invoke(RPC_CHANNELS.editorSettings.GET),
  updateEditorSetting: invoke(RPC_CHANNELS.editorSettings.UPDATE),
  openEditorSettingsFile: invoke(RPC_CHANNELS.editorSettings.OPEN_FILE),
  onEditorSettingsChanged: listener(RPC_CHANNELS.editorSettings.CHANGED),
  detectVsCode: invoke(RPC_CHANNELS.vscodeImport.DETECT),
  chooseVsCodeFolder: invoke(RPC_CHANNELS.vscodeImport.CHOOSE_FOLDER),
  previewVsCodeImport: invoke(RPC_CHANNELS.vscodeImport.PREVIEW),
  runVsCodeImport: invoke(RPC_CHANNELS.vscodeImport.RUN),
  getExtensionsState: invoke(RPC_CHANNELS.extensions.GET_STATE),
  searchExtensions: invoke(RPC_CHANNELS.extensions.SEARCH),
  installExtension: invoke(RPC_CHANNELS.extensions.INSTALL),
  installExtensionVsix: invoke(RPC_CHANNELS.extensions.INSTALL_VSIX),
  uninstallExtension: invoke(RPC_CHANNELS.extensions.UNINSTALL),
  setExtensionEnabled: invoke(RPC_CHANNELS.extensions.SET_ENABLED),
  setExtensionRegistry: invoke(RPC_CHANNELS.extensions.SET_REGISTRY),
  setExtensionColorTheme: invoke(RPC_CHANNELS.extensions.SET_COLOR_THEME),
  listVsCodeExtensions: invoke(RPC_CHANNELS.extensions.LIST_VSCODE),
  importVsCodeExtensions: invoke(RPC_CHANNELS.extensions.IMPORT_VSCODE),
  getExtensionLog: invoke(RPC_CHANNELS.extensions.GET_LOG),
  getExtensionContributions: invoke(RPC_CHANNELS.extensions.GET_CONTRIBUTIONS),
  readExtensionGrammar: invoke(RPC_CHANNELS.extensions.READ_GRAMMAR),
  getExtensionTheme: invoke(RPC_CHANNELS.extensions.GET_THEME),
  activateExtensions: invoke(RPC_CHANNELS.extensions.ACTIVATE),
  executeExtensionCommand: invoke(RPC_CHANNELS.extensions.EXECUTE_COMMAND),
  provideExtensionFeature: invoke(RPC_CHANNELS.extensions.PROVIDE),
  respondToExtension: invoke(RPC_CHANNELS.extensions.RESPOND),
  setExtensionWorkspaceFolders: invoke(RPC_CHANNELS.extensions.SET_WORKSPACE_FOLDERS),
  onExtensionsChanged: listener(RPC_CHANNELS.extensions.CHANGED),
  onExtensionContributionsChanged: listener(RPC_CHANNELS.extensions.CONTRIBUTIONS_CHANGED),
  onExtensionRequest: listener(RPC_CHANNELS.extensions.REQUEST),

  // Appearance settings
  getRichToolDescriptions: invoke(RPC_CHANNELS.appearance.GET_RICH_TOOL_DESCRIPTIONS),
  setRichToolDescriptions: invoke(RPC_CHANNELS.appearance.SET_RICH_TOOL_DESCRIPTIONS),

  // Tools settings
  getBrowserToolEnabled: invoke(RPC_CHANNELS.tools.GET_BROWSER_TOOL_ENABLED),
  setBrowserToolEnabled: invoke(RPC_CHANNELS.tools.SET_BROWSER_TOOL_ENABLED),
  getComputerUseSettings: invoke(RPC_CHANNELS.tools.GET_COMPUTER_USE_SETTINGS),
  setComputerUseSettings: invoke(RPC_CHANNELS.tools.SET_COMPUTER_USE_SETTINGS),
  getComputerUseStatus: invoke(RPC_CHANNELS.tools.GET_COMPUTER_USE_STATUS),

  // Memory (Settings → Memory)
  getMemoryOverview: invoke(RPC_CHANNELS.memory.GET_OVERVIEW),
  setMemorySettings: invoke(RPC_CHANNELS.memory.SET_SETTINGS),
  deleteMemoryEntry: invoke(RPC_CHANNELS.memory.DELETE_ENTRY),
  getProjectMemory: invoke(RPC_CHANNELS.memory.GET_PROJECT),
  updateMemoryEntry: invoke(RPC_CHANNELS.memory.UPDATE_ENTRY),
  clearProjectMemory: invoke(RPC_CHANNELS.memory.CLEAR_PROJECT),

  // Prompt caching & context
  getExtendedPromptCache: invoke(RPC_CHANNELS.caching.GET_EXTENDED_PROMPT_CACHE),
  setExtendedPromptCache: invoke(RPC_CHANNELS.caching.SET_EXTENDED_PROMPT_CACHE),
  getEnable1MContext: invoke(RPC_CHANNELS.caching.GET_ENABLE_1M_CONTEXT),
  setEnable1MContext: invoke(RPC_CHANNELS.caching.SET_ENABLE_1M_CONTEXT),

  // RTK token optimization
  getAgentIgnoreSettings: invoke(RPC_CHANNELS.agentIgnore.GET_SETTINGS),
  setAgentIgnoreSettings: invoke(RPC_CHANNELS.agentIgnore.SET_SETTINGS),
  saveGlobalIgnoreFile: invoke(RPC_CHANNELS.agentIgnore.SAVE_GLOBAL_FILE),
  getRtkEnabled: invoke(RPC_CHANNELS.rtk.GET_ENABLED),
  setRtkEnabled: invoke(RPC_CHANNELS.rtk.SET_ENABLED),
  getRtkStatus: invoke(RPC_CHANNELS.rtk.GET_STATUS),
  getRtkGain: invoke(RPC_CHANNELS.rtk.GET_GAIN),

  // Decision model (Jev)
  getDecisionLayerSettings: invoke(RPC_CHANNELS.decisions.GET_SETTINGS),
  setDecisionLayerSettings: invoke(RPC_CHANNELS.decisions.SET_SETTINGS),
  getDecisionLayerStatus: invoke(RPC_CHANNELS.decisions.GET_STATUS),
  setDecisionApiKey: invoke(RPC_CHANNELS.decisions.SET_API_KEY),
  deleteDecisionApiKey: invoke(RPC_CHANNELS.decisions.DELETE_API_KEY),
  testDecisionConnection: invoke(RPC_CHANNELS.decisions.TEST),
  probeDecisionServer: invoke(RPC_CHANNELS.decisions.PROBE_SERVER),
  getDecisionUsage: invoke(RPC_CHANNELS.decisions.GET_USAGE),

  // Badge
  refreshBadge: invoke(RPC_CHANNELS.badge.REFRESH),
  setDockIconWithBadge: invoke(RPC_CHANNELS.badge.SET_ICON),
  onBadgeDraw: listener(RPC_CHANNELS.badge.DRAW),
  onBadgeDrawWindows: listener(RPC_CHANNELS.badge.DRAW_WINDOWS),

  // Window focus
  getWindowFocusState: invoke(RPC_CHANNELS.window.GET_FOCUS_STATE),
  onWindowFocusChange: listener(RPC_CHANNELS.window.FOCUS_STATE),
  onNotificationNavigate: listener(RPC_CHANNELS.notification.NAVIGATE),

  // Git
  getGitBranch: invoke(RPC_CHANNELS.git.GET_BRANCH),

  // Workbench (code editor beside the chat)
  resolveChatContext: invoke(RPC_CHANNELS.chatContext.RESOLVE),
  chatContextStatus: invoke(RPC_CHANNELS.chatContext.STATUS),
  suggestChatContextArguments: invoke(RPC_CHANNELS.chatContext.SUGGEST),
  checkChatContextFiles: invoke(RPC_CHANNELS.chatContext.CHECK_FILES),
  workbenchReadTextFile: invoke(RPC_CHANNELS.workbench.READ_TEXT_FILE),
  workbenchWriteTextFile: invoke(RPC_CHANNELS.workbench.WRITE_TEXT_FILE),
  workbenchWatchFiles: invoke(RPC_CHANNELS.workbench.WATCH_FILES),
  workbenchListFiles: invoke(RPC_CHANNELS.workbench.LIST_FILES),
  onWorkbenchFilesChanged: listener(RPC_CHANNELS.workbench.FILES_CHANGED),
  workbenchReadDirectory: invoke(RPC_CHANNELS.workbench.READ_DIRECTORY),
  workbenchExplorerStatus: invoke(RPC_CHANNELS.workbench.EXPLORER_STATUS),
  workbenchWatchFolders: invoke(RPC_CHANNELS.workbench.WATCH_FOLDERS),
  onWorkbenchFoldersChanged: listener(RPC_CHANNELS.workbench.FOLDERS_CHANGED),
  workbenchSearchText: invoke(RPC_CHANNELS.workbench.SEARCH_TEXT),
  workbenchReplaceText: invoke(RPC_CHANNELS.workbench.REPLACE_TEXT),
  listCodingRepos: invoke(RPC_CHANNELS.git.LIST_REPOS),
  createCodingWorktree: invoke(RPC_CHANNELS.git.CREATE_WORKTREE),

  // Source Control view
  sourceControlStatus: invoke(RPC_CHANNELS.sourceControl.STATUS),
  sourceControlInit: invoke(RPC_CHANNELS.sourceControl.INIT),
  sourceControlStage: invoke(RPC_CHANNELS.sourceControl.STAGE),
  sourceControlUnstage: invoke(RPC_CHANNELS.sourceControl.UNSTAGE),
  sourceControlDiscard: invoke(RPC_CHANNELS.sourceControl.DISCARD),
  sourceControlFileDiff: invoke(RPC_CHANNELS.sourceControl.FILE_DIFF),
  sourceControlCommit: invoke(RPC_CHANNELS.sourceControl.COMMIT),
  sourceControlBranches: invoke(RPC_CHANNELS.sourceControl.BRANCHES),
  sourceControlCreateBranch: invoke(RPC_CHANNELS.sourceControl.CREATE_BRANCH),
  sourceControlSwitchBranch: invoke(RPC_CHANNELS.sourceControl.SWITCH_BRANCH),
  sourceControlFetch: invoke(RPC_CHANNELS.sourceControl.FETCH),
  sourceControlPull: invoke(RPC_CHANNELS.sourceControl.PULL),
  sourceControlPush: invoke(RPC_CHANNELS.sourceControl.PUSH),
  sourceControlSync: invoke(RPC_CHANNELS.sourceControl.SYNC),
  sourceControlGenerateCommitMessage: invoke(RPC_CHANNELS.sourceControl.GENERATE_COMMIT_MESSAGE),

  // PR watcher (Coding mode chat-header chip)
  prWatchSubscribe: invoke(RPC_CHANNELS.prWatch.SUBSCRIBE),
  prWatchUnsubscribe: invoke(RPC_CHANNELS.prWatch.UNSUBSCRIBE),
  prWatchRefresh: invoke(RPC_CHANNELS.prWatch.REFRESH),
  prWatchGetDetails: invoke(RPC_CHANNELS.prWatch.GET_DETAILS),
  prWatchBind: invoke(RPC_CHANNELS.prWatch.BIND),
  prWatchUnbind: invoke(RPC_CHANNELS.prWatch.UNBIND),
  prWatchSetAutoMerge: invoke(RPC_CHANNELS.prWatch.SET_AUTO_MERGE),
  prWatchSetAutoFix: invoke(RPC_CHANNELS.prWatch.SET_AUTO_FIX),
  onPrWatchChanged: listener(RPC_CHANNELS.prWatch.CHANGED),
  checkGitBash: invoke(RPC_CHANNELS.gitbash.CHECK),
  browseForGitBash: invoke(RPC_CHANNELS.gitbash.BROWSE),
  setGitBashPath: invoke(RPC_CHANNELS.gitbash.SET_PATH),

  // Menu actions
  menuQuit: invoke(RPC_CHANNELS.menu.QUIT),
  menuNewWindow: invoke(RPC_CHANNELS.menu.NEW_WINDOW),
  menuMinimize: invoke(RPC_CHANNELS.menu.MINIMIZE),
  menuMaximize: invoke(RPC_CHANNELS.menu.MAXIMIZE),
  menuSetTitleBarOverlay: invoke(RPC_CHANNELS.menu.SET_TITLE_BAR_OVERLAY),
  menuZoomIn: invoke(RPC_CHANNELS.menu.ZOOM_IN),
  menuZoomOut: invoke(RPC_CHANNELS.menu.ZOOM_OUT),
  menuZoomReset: invoke(RPC_CHANNELS.menu.ZOOM_RESET),
  menuToggleDevTools: invoke(RPC_CHANNELS.menu.TOGGLE_DEV_TOOLS),
  menuUndo: invoke(RPC_CHANNELS.menu.UNDO),
  menuRedo: invoke(RPC_CHANNELS.menu.REDO),
  menuCut: invoke(RPC_CHANNELS.menu.CUT),
  menuCopy: invoke(RPC_CHANNELS.menu.COPY),
  menuPaste: invoke(RPC_CHANNELS.menu.PASTE),
  menuSelectAll: invoke(RPC_CHANNELS.menu.SELECT_ALL),

  // Integrated terminal
  'terminal.open': invoke(RPC_CHANNELS.terminal.OPEN),
  'terminal.write': invoke(RPC_CHANNELS.terminal.WRITE),
  'terminal.resize': invoke(RPC_CHANNELS.terminal.RESIZE),
  'terminal.restart': invoke(RPC_CHANNELS.terminal.RESTART),
  'terminal.close': invoke(RPC_CHANNELS.terminal.CLOSE),
  'terminal.getOutput': invoke(RPC_CHANNELS.terminal.GET_OUTPUT),
  'terminal.list': invoke(RPC_CHANNELS.terminal.LIST),
  'terminal.stop': invoke(RPC_CHANNELS.terminal.STOP),
  'terminal.onListChanged': listener(RPC_CHANNELS.terminal.LIST_CHANGED),
  'terminal.onData': listener(RPC_CHANNELS.terminal.DATA),
  'terminal.onExit': listener(RPC_CHANNELS.terminal.EXIT),

  // Run and Debug
  'debug.start': invoke(RPC_CHANNELS.debug.START),
  'debug.stop': invoke(RPC_CHANNELS.debug.STOP),
  'debug.restart': invoke(RPC_CHANNELS.debug.RESTART),
  'debug.command': invoke(RPC_CHANNELS.debug.COMMAND),
  'debug.setBreakpoints': invoke(RPC_CHANNELS.debug.SET_BREAKPOINTS),
  'debug.getState': invoke(RPC_CHANNELS.debug.GET_STATE),
  'debug.scopes': invoke(RPC_CHANNELS.debug.SCOPES),
  'debug.variables': invoke(RPC_CHANNELS.debug.VARIABLES),
  'debug.evaluate': invoke(RPC_CHANNELS.debug.EVALUATE),
  'debug.launchConfigs': invoke(RPC_CHANNELS.debug.LAUNCH_CONFIGS),
  'debug.onState': listener(RPC_CHANNELS.debug.STATE),
  'debug.onOutput': listener(RPC_CHANNELS.debug.OUTPUT),

  // Language servers (diagnostics for the editor and the Problems view)
  'lsp.didOpen': invoke(RPC_CHANNELS.lsp.DID_OPEN),
  'lsp.didChange': invoke(RPC_CHANNELS.lsp.DID_CHANGE),
  'lsp.didClose': invoke(RPC_CHANNELS.lsp.DID_CLOSE),
  'lsp.getState': invoke(RPC_CHANNELS.lsp.GET_STATE),
  'lsp.onDiagnostics': listener(RPC_CHANNELS.lsp.DIAGNOSTICS),
  'lsp.onStatus': listener(RPC_CHANNELS.lsp.STATUS),

  // Browser pane management
  'browserPane.create': invoke(RPC_CHANNELS.browserPane.CREATE),
  'browserPane.destroy': invoke(RPC_CHANNELS.browserPane.DESTROY),
  'browserPane.closeSession': invoke(RPC_CHANNELS.browserPane.CLOSE_SESSION),
  'browserPane.takeover': invoke(RPC_CHANNELS.browserPane.TAKEOVER),
  'browserPane.answerPageCard': invoke(RPC_CHANNELS.browserPane.ANSWER_PAGE_CARD),
  'browserPane.signIn': invoke(RPC_CHANNELS.browserPane.SIGN_IN),
  'browserPane.diagnostics': invoke(RPC_CHANNELS.browserPane.DIAGNOSTICS),
  'browserPane.clearDiagnostics': invoke(RPC_CHANNELS.browserPane.CLEAR_DIAGNOSTICS),
  'browserPane.steps': invoke(RPC_CHANNELS.browserPane.STEPS),
  'browserPane.openStepArtifact': invoke(RPC_CHANNELS.browserPane.OPEN_STEP_ARTIFACT),
  'browserPane.record': invoke(RPC_CHANNELS.browserPane.RECORD),
  'browserPane.pickElement': invoke(RPC_CHANNELS.browserPane.PICK_ELEMENT),
  'browserPane.cancelPick': invoke(RPC_CHANNELS.browserPane.CANCEL_PICK),
  'browserPane.elementAt': invoke(RPC_CHANNELS.browserPane.ELEMENT_AT),
  'browserPane.captureForAnnotate': invoke(RPC_CHANNELS.browserPane.CAPTURE_FOR_ANNOTATE),
  'browserPane.list': invoke(RPC_CHANNELS.browserPane.LIST),
  'browserPane.navigate': invoke(RPC_CHANNELS.browserPane.NAVIGATE),
  'browserPane.goBack': invoke(RPC_CHANNELS.browserPane.GO_BACK),
  'browserPane.goForward': invoke(RPC_CHANNELS.browserPane.GO_FORWARD),
  'browserPane.reload': invoke(RPC_CHANNELS.browserPane.RELOAD),
  'browserPane.stop': invoke(RPC_CHANNELS.browserPane.STOP),
  'browserPane.focus': invoke(RPC_CHANNELS.browserPane.FOCUS),
  'browserPane.dock': invoke(RPC_CHANNELS.browserPane.DOCK),
  'browserPane.undock': invoke(RPC_CHANNELS.browserPane.UNDOCK),
  'browserPane.emptyStateLaunch': invoke(RPC_CHANNELS.browserPane.LAUNCH),
  'browserPane.onStateChanged': listener(RPC_CHANNELS.browserPane.STATE_CHANGED),
  'browserPane.onRemoved': listener(RPC_CHANNELS.browserPane.REMOVED),
  'browserPane.onInteracted': listener(RPC_CHANNELS.browserPane.INTERACTED),

  // Cookie import into the built-in browser
  'browserCookies.listSources': invoke(RPC_CHANNELS.browserCookies.LIST_SOURCES),
  'browserCookies.import': invoke(RPC_CHANNELS.browserCookies.IMPORT),

  // The user's own Chrome as the agent's browser
  'chromeBrowser.getStatus': invoke(RPC_CHANNELS.chromeBrowser.GET_STATUS),
  'chromeBrowser.setAgentBrowser': invoke(RPC_CHANNELS.chromeBrowser.SET_AGENT_BROWSER),
  'chromeBrowser.resetConnectionCode': invoke(RPC_CHANNELS.chromeBrowser.RESET_CODE),
  'chromeBrowser.showExtensionFolder': invoke(RPC_CHANNELS.chromeBrowser.SHOW_EXTENSION_FOLDER),

  // Settings > Browser (BRW-01)
  'browserSettings.get': invoke(RPC_CHANNELS.browserSettings.GET),
  'browserSettings.set': invoke(RPC_CHANNELS.browserSettings.SET),
  'browserSettings.onChanged': listener(RPC_CHANNELS.browserSettings.CHANGED),
  'browserSettings.checkBrowser': invoke(RPC_CHANNELS.browserSettings.CHECK_BROWSER),
  'browserSettings.getProjectFile': invoke(RPC_CHANNELS.browserSettings.GET_PROJECT_FILE),
  'browserSettings.approveProjectFile': invoke(RPC_CHANNELS.browserSettings.APPROVE_PROJECT_FILE),
  'browserSettings.revokeProjectFile': invoke(RPC_CHANNELS.browserSettings.REVOKE_PROJECT_FILE),
  'browserSettings.createProjectFile': invoke(RPC_CHANNELS.browserSettings.CREATE_PROJECT_FILE),
  'browserSettings.openProjectFile': invoke(RPC_CHANNELS.browserSettings.OPEN_PROJECT_FILE),
  'browserSettings.getSavedSecrets': invoke(RPC_CHANNELS.browserSettings.GET_SAVED_SECRETS),
  'browserSettings.setSecret': invoke(RPC_CHANNELS.browserSettings.SET_SECRET),
  'browserSettings.deleteSecret': invoke(RPC_CHANNELS.browserSettings.DELETE_SECRET),
  'browserSettings.listSignIns': invoke(RPC_CHANNELS.browserSettings.LIST_SIGN_INS),
  'browserSettings.forgetSignIn': invoke(RPC_CHANNELS.browserSettings.FORGET_SIGN_IN),
  'browserSettings.forgetAllSignIns': invoke(RPC_CHANNELS.browserSettings.FORGET_ALL_SIGN_INS),

  // Recording a workflow in the built-in browser
  'browserWorkflow.start': invoke(RPC_CHANNELS.browserWorkflow.START),
  'browserWorkflow.stop': invoke(RPC_CHANNELS.browserWorkflow.STOP),
  'browserWorkflow.status': invoke(RPC_CHANNELS.browserWorkflow.STATUS),
  'browserWorkflow.save': invoke(RPC_CHANNELS.browserWorkflow.SAVE),
  'browserWorkflow.saveTest': invoke(RPC_CHANNELS.browserWorkflow.SAVE_TEST),

  // LLM Connections
  listLlmConnections: invoke(RPC_CHANNELS.llmConnections.LIST),
  listLlmConnectionsWithStatus: invoke(RPC_CHANNELS.llmConnections.LIST_WITH_STATUS),
  getLlmConnection: invoke(RPC_CHANNELS.llmConnections.GET),
  getLlmConnectionApiKey: invoke(RPC_CHANNELS.llmConnections.GET_API_KEY),
  saveLlmConnection: invoke(RPC_CHANNELS.llmConnections.SAVE),
  deleteLlmConnection: invoke(RPC_CHANNELS.llmConnections.DELETE),
  duplicateLlmConnection: invoke(RPC_CHANNELS.llmConnections.DUPLICATE),
  refreshLlmConnectionModels: invoke(RPC_CHANNELS.llmConnections.REFRESH_MODELS),
  getLlmConnectionUsage: invoke(RPC_CHANNELS.llmConnections.GET_USAGE),
  listProviderModels: invoke(RPC_CHANNELS.llmConnections.LIST_PROVIDER_MODELS),
  testLlmConnection: invoke(RPC_CHANNELS.llmConnections.TEST),
  setDefaultLlmConnection: invoke(RPC_CHANNELS.llmConnections.SET_DEFAULT),
  setWorkspaceDefaultLlmConnection: invoke(RPC_CHANNELS.llmConnections.SET_WORKSPACE_DEFAULT),

  // Projects
  getProjects: invoke(RPC_CHANNELS.projects.GET),
  getProject: invoke(RPC_CHANNELS.projects.GET_ONE),
  createProject: invoke(RPC_CHANNELS.projects.CREATE),
  updateProject: invoke(RPC_CHANNELS.projects.UPDATE),
  deleteProject: invoke(RPC_CHANNELS.projects.DELETE),
  archiveProject: invoke(RPC_CHANNELS.projects.ARCHIVE),
  unarchiveProject: invoke(RPC_CHANNELS.projects.UNARCHIVE),
  listProjectAssets: invoke(RPC_CHANNELS.projects.LIST_ASSETS),
  uploadProjectAsset: invoke(RPC_CHANNELS.projects.UPLOAD_ASSET),
  deleteProjectAsset: invoke(RPC_CHANNELS.projects.DELETE_ASSET),
  addProjectUrl: invoke(RPC_CHANNELS.projects.ADD_URL),
  removeProjectUrl: invoke(RPC_CHANNELS.projects.REMOVE_URL),
  checkProjectFolder: invoke(RPC_CHANNELS.projects.CHECK_FOLDER),
  saveProjectEnvironment: invoke(RPC_CHANNELS.projects.SAVE_ENVIRONMENT),
  setProjectSecret: invoke(RPC_CHANNELS.projects.SET_SECRET),
  deleteProjectSecret: invoke(RPC_CHANNELS.projects.DELETE_SECRET),
  runProject: invoke(RPC_CHANNELS.projects.RUN),
  getProjectRunStatus: invoke(RPC_CHANNELS.projects.RUN_STATUS),
  stopProjectRun: invoke(RPC_CHANNELS.projects.STOP_RUN),
  listProjectLibrary: invoke(RPC_CHANNELS.projects.LIBRARY_LIST),
  addProjectLibraryFiles: invoke(RPC_CHANNELS.projects.LIBRARY_ADD_FILES),
  addProjectLibraryFolder: invoke(RPC_CHANNELS.projects.LIBRARY_ADD_FOLDER),
  replaceProjectLibraryItem: invoke(RPC_CHANNELS.projects.LIBRARY_REPLACE),
  removeProjectLibraryItem: invoke(RPC_CHANNELS.projects.LIBRARY_REMOVE),
  restoreProjectLibraryVersion: invoke(RPC_CHANNELS.projects.LIBRARY_RESTORE_VERSION),
  getProjectUsage: invoke(RPC_CHANNELS.projects.GET_USAGE),
  onProjectsChanged: listener(RPC_CHANNELS.projects.CHANGED),

  // Threads in projects (THR-01)
  'threads.getSettings': invoke(RPC_CHANNELS.threads.GET_SETTINGS),
  'threads.setSettings': invoke(RPC_CHANNELS.threads.SET_SETTINGS),
  'threads.onSettingsChanged': listener(RPC_CHANNELS.threads.SETTINGS_CHANGED),
  'threads.getProject': invoke(RPC_CHANNELS.threads.GET_PROJECT),
  'threads.onChanged': listener(RPC_CHANNELS.threads.CHANGED),
  'threads.getSummaries': invoke(RPC_CHANNELS.threads.GET_SUMMARIES),
  'threads.checkGitHubCli': invoke(RPC_CHANNELS.threads.CHECK_GITHUB_CLI),
  'threads.sendMessage': invoke(RPC_CHANNELS.threads.SEND_MESSAGE),
  'threads.openProject': invoke(RPC_CHANNELS.threads.OPEN_PROJECT),
  'threads.stopThread': invoke(RPC_CHANNELS.threads.STOP_THREAD),
  'threads.setThreadMarks': invoke(RPC_CHANNELS.threads.SET_THREAD_MARKS),
  'threads.markRead': invoke(RPC_CHANNELS.threads.MARK_READ),
  'threads.resolveThread': invoke(RPC_CHANNELS.threads.RESOLVE_THREAD),
  'threads.reopenThread': invoke(RPC_CHANNELS.threads.REOPEN_THREAD),
  'threads.updateFromBase': invoke(RPC_CHANNELS.threads.UPDATE_FROM_BASE),
  'threads.retrySetup': invoke(RPC_CHANNELS.threads.RETRY_SETUP),
  'threads.startAnyway': invoke(RPC_CHANNELS.threads.START_ANYWAY),
  'threads.updateProjectSettings': invoke(RPC_CHANNELS.threads.UPDATE_PROJECT_SETTINGS),
  'threads.getSettingsInfo': invoke(RPC_CHANNELS.threads.GET_SETTINGS_INFO),
  'threads.restartCoordinator': invoke(RPC_CHANNELS.threads.RESTART_COORDINATOR),
  'threads.stopCoordinator': invoke(RPC_CHANNELS.threads.STOP_COORDINATOR),
  'threads.savePastedFile': invoke(RPC_CHANNELS.threads.SAVE_PASTED_FILE),
  'threads.measureWorktrees': invoke(RPC_CHANNELS.threads.MEASURE_WORKTREES),
  'threads.setDoneWhen': invoke(RPC_CHANNELS.threads.SET_DONE_WHEN),
  'threads.cardAction': invoke(RPC_CHANNELS.threads.CARD_ACTION),
  'threads.getThreadSteps': invoke(RPC_CHANNELS.threads.GET_THREAD_STEPS),
  'threads.rewindThread': invoke(RPC_CHANNELS.threads.REWIND_THREAD),
  'threads.undoRewind': invoke(RPC_CHANNELS.threads.UNDO_REWIND),
  'threads.runApp': invoke(RPC_CHANNELS.threads.RUN_APP),
  'threads.stopApp': invoke(RPC_CHANNELS.threads.STOP_APP),
  'threads.getApps': invoke(RPC_CHANNELS.threads.GET_APPS),
  'threads.openTrace': invoke(RPC_CHANNELS.threads.OPEN_TRACE),
  'threads.recordingPreview': invoke(RPC_CHANNELS.threads.RECORDING_PREVIEW),
  'threads.getThreadStep': invoke(RPC_CHANNELS.threads.GET_THREAD_STEP),
  'threads.sendToThread': invoke(RPC_CHANNELS.threads.SEND_TO_THREAD),
  'threads.setThreadProfile': invoke(RPC_CHANNELS.threads.SET_THREAD_PROFILE),
  'threads.runInsights': invoke(RPC_CHANNELS.threads.RUN_INSIGHTS),
  'threads.useInsightsChange': invoke(RPC_CHANNELS.threads.USE_INSIGHTS_CHANGE),
  'threads.prAction': invoke(RPC_CHANNELS.threads.PR_ACTION),
  'threads.setPrSwitch': invoke(RPC_CHANNELS.threads.SET_PR_SWITCH),
  'threads.getWakeLink': invoke(RPC_CHANNELS.threads.GET_WAKE_LINK),
  'threads.answerBudget': invoke(RPC_CHANNELS.threads.ANSWER_BUDGET),
  'threads.answerAsk': invoke(RPC_CHANNELS.threads.ANSWER_ASK),
  'threads.answerFolderRequest': invoke(RPC_CHANNELS.threads.ANSWER_FOLDER_REQUEST),
  'threads.resumeThreads': invoke(RPC_CHANNELS.threads.RESUME_THREADS),
  'threads.setViewing': invoke(RPC_CHANNELS.threads.SET_VIEWING),
  'threads.editMessage': invoke(RPC_CHANNELS.threads.EDIT_MESSAGE),
  'threads.deleteMessage': invoke(RPC_CHANNELS.threads.DELETE_MESSAGE),
  'threads.retryCoordinator': invoke(RPC_CHANNELS.threads.RETRY_COORDINATOR),
  'threads.askSideQuestion': invoke(RPC_CHANNELS.threads.ASK_SIDE_QUESTION),
  'threads.stopSideQuestion': invoke(RPC_CHANNELS.threads.STOP_SIDE_QUESTION),
  'threads.getSideQuestions': invoke(RPC_CHANNELS.threads.GET_SIDE_QUESTIONS),
  'threads.clearSideQuestions': invoke(RPC_CHANNELS.threads.CLEAR_SIDE_QUESTIONS),
  'threads.getThreadChanges': invoke(RPC_CHANNELS.threads.GET_THREAD_CHANGES),
  'threads.applyToFolder': invoke(RPC_CHANNELS.threads.APPLY_TO_FOLDER),
  'threads.moveBackToFolder': invoke(RPC_CHANNELS.threads.MOVE_BACK_TO_FOLDER),
  'threads.getMoveTargets': invoke(RPC_CHANNELS.threads.GET_MOVE_TARGETS),
  'threads.moveChatToThread': invoke(RPC_CHANNELS.threads.MOVE_CHAT_TO_THREAD),
  'threads.setPaused': invoke(RPC_CHANNELS.threads.SET_PAUSED),
  'threads.continueChat': invoke(RPC_CHANNELS.threads.CONTINUE_CHAT),
  'threads.compareThreads': invoke(RPC_CHANNELS.threads.COMPARE_THREADS),
  'threads.keepAttempt': invoke(RPC_CHANNELS.threads.KEEP_ATTEMPT),

  // Pages
  getPages: invoke(RPC_CHANNELS.pages.GET),
  getPage: invoke(RPC_CHANNELS.pages.GET_ONE),
  createPage: invoke(RPC_CHANNELS.pages.CREATE),
  updatePage: invoke(RPC_CHANNELS.pages.UPDATE),
  deletePage: invoke(RPC_CHANNELS.pages.DELETE),
  getPageContent: invoke(RPC_CHANNELS.pages.GET_CONTENT),
  setPageContent: invoke(RPC_CHANNELS.pages.SET_CONTENT),
  getPageData: invoke(RPC_CHANNELS.pages.GET_DATA),
  listPageGrants: invoke(RPC_CHANNELS.pages.LIST_GRANTS),
  issuePageGrant: invoke(RPC_CHANNELS.pages.ISSUE_GRANT),
  revokePageGrant: invoke(RPC_CHANNELS.pages.REVOKE_GRANT),
  createPageLease: invoke(RPC_CHANNELS.pages.CREATE_LEASE),
  releasePageLease: invoke(RPC_CHANNELS.pages.RELEASE_LEASE),
  executePageAction: invoke(RPC_CHANNELS.pages.EXECUTE_ACTION),
  cancelPageAction: invoke(RPC_CHANNELS.pages.CANCEL_ACTION),
  exportPageHtml: invoke(RPC_CHANNELS.pages.EXPORT_HTML),
  publishPageAsClaudeArtifact: invoke(RPC_CHANNELS.pages.PUBLISH_CLAUDE_ARTIFACT),
  getPageThumbnail: invoke(RPC_CHANNELS.pages.GET_THUMBNAIL),
  regeneratePageThumbnail: invoke(RPC_CHANNELS.pages.REGENERATE_THUMBNAIL),
  onPagesChanged: listener(RPC_CHANNELS.pages.CHANGED),

  // Artifacts (ART-08)
  listArtifacts: invoke(RPC_CHANNELS.artifacts.LIST),
  getArtifact: invoke(RPC_CHANNELS.artifacts.GET),
  getArtifactVersion: invoke(RPC_CHANNELS.artifacts.GET_VERSION),
  listArtifactVersions: invoke(RPC_CHANNELS.artifacts.LIST_VERSIONS),
  listProjectArtifacts: invoke(RPC_CHANNELS.artifacts.LIST_FOR_PROJECT),
  getArtifactThreadTitles: invoke(RPC_CHANNELS.artifacts.THREAD_TITLES),
  createArtifact: invoke(RPC_CHANNELS.artifacts.CREATE),
  updateArtifact: invoke(RPC_CHANNELS.artifacts.UPDATE),
  restoreArtifactVersion: invoke(RPC_CHANNELS.artifacts.RESTORE_VERSION),
  renameArtifact: invoke(RPC_CHANNELS.artifacts.RENAME),
  pinArtifact: invoke(RPC_CHANNELS.artifacts.PIN),
  duplicateArtifact: invoke(RPC_CHANNELS.artifacts.DUPLICATE),
  deleteArtifact: invoke(RPC_CHANNELS.artifacts.DELETE),
  getArtifactDraft: invoke(RPC_CHANNELS.artifacts.GET_DRAFT),
  saveArtifactDraft: invoke(RPC_CHANNELS.artifacts.SAVE_DRAFT),
  discardArtifactDraft: invoke(RPC_CHANNELS.artifacts.DISCARD_DRAFT),
  mergeArtifactDraft: invoke(RPC_CHANNELS.artifacts.MERGE_DRAFT),
  exportArtifactXlsx: invoke(RPC_CHANNELS.artifacts.EXPORT_XLSX),
  importOfficeFileAsArtifact: invoke(RPC_CHANNELS.artifacts.IMPORT_OFFICE_FILE),
  saveArtifactFromChat: invoke(RPC_CHANNELS.artifacts.SAVE_FROM_CHAT),
  onArtifactsChanged: listener(RPC_CHANNELS.artifacts.CHANGED),
  getArtifactThumbnail: invoke(RPC_CHANNELS.artifacts.GET_THUMBNAIL),
  getArtifactData: invoke(RPC_CHANNELS.artifacts.GET_DATA),
  onArtifactThumbnailChanged: listener(RPC_CHANNELS.artifacts.THUMBNAIL_CHANGED),

  // Automations
  getAutomations: invoke(RPC_CHANNELS.automations.GET),
  testAutomation: invoke(RPC_CHANNELS.automations.TEST),
  setAutomationEnabled: invoke(RPC_CHANNELS.automations.SET_ENABLED),
  duplicateAutomation: invoke(RPC_CHANNELS.automations.DUPLICATE),
  deleteAutomation: invoke(RPC_CHANNELS.automations.DELETE),
  getAutomationHistory: invoke(RPC_CHANNELS.automations.GET_HISTORY),
  getAutomationLastExecuted: invoke(RPC_CHANNELS.automations.GET_LAST_EXECUTED),
  replayAutomation: invoke(RPC_CHANNELS.automations.REPLAY),
  createProjectSchedule: invoke(RPC_CHANNELS.automations.CREATE_SCHEDULE),
  updateProjectSchedule: invoke(RPC_CHANNELS.automations.UPDATE_SCHEDULE),
  runScheduleNow: invoke(RPC_CHANNELS.automations.RUN_SCHEDULE_NOW),
  onAutomationsChanged: listener(RPC_CHANNELS.automations.CHANGED),

  // Hooks (.nexgile/hooks/<id>.json, global hooks, automations.json agent events)
  listHooks: invoke(RPC_CHANNELS.hooks.LIST),
  getHook: invoke(RPC_CHANNELS.hooks.GET),
  saveHook: invoke(RPC_CHANNELS.hooks.SAVE),
  deleteHook: invoke(RPC_CHANNELS.hooks.DELETE),
  setHookEnabled: invoke(RPC_CHANNELS.hooks.SET_ENABLED),
  runHook: invoke(RPC_CHANNELS.hooks.RUN),
  getHookTrust: invoke(RPC_CHANNELS.hooks.GET_TRUST),
  approveHooks: invoke(RPC_CHANNELS.hooks.APPROVE),
  setHooksNever: invoke(RPC_CHANNELS.hooks.NEVER),
  revokeHookApprovals: invoke(RPC_CHANNELS.hooks.REVOKE),
  setHooksSettings: invoke(RPC_CHANNELS.hooks.SET_SETTINGS),
  openHooksJsonFile: invoke(RPC_CHANNELS.hooks.OPEN_FILE),
  retryHookMigration: invoke(RPC_CHANNELS.hooks.RETRY_MIGRATION),
  onHooksChanged: listener(RPC_CHANNELS.hooks.CHANGED),

  // Resources (cross-workspace export/import)
  exportResources: invoke(RPC_CHANNELS.resources.EXPORT),
  importResources: invoke(RPC_CHANNELS.resources.IMPORT),

  // Review of a turn's file changes (per file / per hunk Accept and Reject)
  getTurnReview: invoke(RPC_CHANNELS.review.GET_TURN),
  applyTurnReviewAction: invoke(RPC_CHANNELS.review.APPLY),
} satisfies ChannelMap
