/**
 * RPC channel names — organized by domain namespace.
 * Wire-format strings (values) are the stable API contract.
 * Key paths are internal and may be reorganized freely.
 */
export const RPC_CHANNELS = {
  server: {
    GET_WORKSPACES: 'server:getWorkspaces',
    CREATE_WORKSPACE: 'server:createWorkspace',
    GET_STATUS: 'server:getStatus',
    GET_HEALTH: 'server:getHealth',
    GET_ACTIVE_SESSIONS: 'server:getActiveSessions',
    SHUTTING_DOWN: 'server:shuttingDown',
    STATUS_CHANGED: 'server:statusChanged',
    HOME_DIR: 'server:homeDir',
  },
  sessions: {
    GET: 'sessions:get',
    GET_UNREAD_SUMMARY: 'sessions:getUnreadSummary',
    MARK_ALL_READ: 'sessions:markAllRead',
    UNREAD_SUMMARY_CHANGED: 'sessions:unreadSummaryChanged',
    CREATE: 'sessions:create',
    DELETE: 'sessions:delete',
    GET_MESSAGES: 'sessions:getMessages',
    // One session's metadata, without its messages
    GET_METADATA: 'sessions:getMetadata',
    // One completion outside any session (Crafty's Rewrite and Translate)
    RUN_UTILITY_COMPLETION: 'sessions:runUtilityCompletion',
    SEND_MESSAGE: 'sessions:sendMessage',
    CANCEL: 'sessions:cancel',
    // Legacy name of STOP_BACKGROUND_TASK for shells (older clients); same handler.
    KILL_SHELL: 'sessions:killShell',
    GET_BACKGROUND_TASK_OUTPUT: 'sessions:getBackgroundTaskOutput',
    STOP_BACKGROUND_TASK: 'sessions:stopBackgroundTask',
    RESPOND_TO_PERMISSION: 'sessions:respondToPermission',
    RESPOND_TO_CREDENTIAL: 'sessions:respondToCredential',
    RESPOND_TO_ELICITATION: 'sessions:respondToElicitation',
    RESPOND_TO_USER_QUESTION: 'sessions:respondToUserQuestion',
    COMMAND: 'sessions:command',
    GET_PENDING_PLAN_EXECUTION: 'sessions:getPendingPlanExecution',
    GET_PERMISSION_MODE_STATE: 'sessions:getPermissionModeState',
    EVENT: 'session:event',
    GET_MODEL: 'session:getModel',
    SET_MODEL: 'session:setModel',
    GET_FILES: 'sessions:getFiles',
    GET_NOTES: 'sessions:getNotes',
    SET_NOTES: 'sessions:setNotes',
    WATCH_FILES: 'sessions:watchFiles',
    UNWATCH_FILES: 'sessions:unwatchFiles',
    FILES_CHANGED: 'sessions:filesChanged',
    SEARCH_CONTENT: 'sessions:searchContent',
    EXPORT: 'sessions:export',
    /** A chat to take along: as Markdown, as an HTML document, or the path of its folder. It only reads, so whoever looks on may ask for it too */
    GET_COPY: 'sessions:getCopy',
    IMPORT: 'sessions:import',
    EXPORT_REMOTE_TRANSFER: 'sessions:exportRemoteTransfer',
    IMPORT_REMOTE_TRANSFER: 'sessions:importRemoteTransfer',
  },
  transfer: {
    START: 'transfer:start',
    CHUNK: 'transfer:chunk',
    COMMIT: 'transfer:commit',
    ABORT: 'transfer:abort',
  },
  tasks: {
    // Conductor — the Tasks DAG runner.
    VALIDATE: 'tasks:validate',
    CREATE: 'tasks:create',
    GENERATE: 'tasks:generate',
    // Push: the authored spec (or an error) for an async tasks:generate, keyed by orchestratorSessionId.
    GENERATED: 'tasks:generated',
    RUN: 'tasks:run',
    PAUSE: 'tasks:pause',
    RESUME: 'tasks:resume',
    STOP: 'tasks:stop',
    GET: 'tasks:get',
    LIST: 'tasks:list',
    // Storage-backed read of a run's outcome (verdict + per-node output). Survives restart.
    GET_RESULTS: 'tasks:getResults',
    // Workflows view: workflows + runs (from the run logs), one run's step tree, start / approve.
    LIST_WORKFLOWS: 'tasks:listWorkflows',
    GET_WORKFLOW_RUN: 'tasks:getWorkflowRun',
    START_WORKFLOW: 'tasks:startWorkflow',
    DECIDE_APPROVAL: 'tasks:decideApproval',
    INSTALL_RECIPE: 'tasks:installRecipe',
  },
  workspaces: {
    GET: 'workspaces:get',
    CREATE: 'workspaces:create',
    CHECK_SLUG: 'workspaces:checkSlug',
  },
  window: {
    GET_WORKSPACE: 'window:getWorkspace',
    GET_MODE: 'window:getMode',
    OPEN_WORKSPACE: 'window:openWorkspace',
    OPEN_SESSION_IN_NEW_WINDOW: 'window:openSessionInNewWindow',
    /** Open in browser: a creation in the person's default browser, served from 127.0.0.1 */
    OPEN_ARTIFACT_IN_BROWSER: 'window:openArtifactInBrowser',
    /** From a creation open in the browser: show a route in an app window of its workspace */
    SHOW_IN_MAIN_WINDOW: 'window:showInMainWindow',
    SWITCH_WORKSPACE: 'window:switchWorkspace',
    CLOSE: 'window:close',
    CLOSE_REQUESTED: 'window:closeRequested',
    CONFIRM_CLOSE: 'window:confirmClose',
    CANCEL_CLOSE: 'window:cancelClose',
    SET_TRAFFIC_LIGHTS: 'window:setTrafficLights',
    FOCUS_STATE: 'window:focusState',
    GET_FOCUS_STATE: 'window:getFocusState',
  },
  file: {
    EXISTS: 'file:exists',
    READ: 'file:read',
    READ_DATA_URL: 'file:readDataUrl',
    READ_PREVIEW_DATA_URL: 'file:readPreviewDataUrl',
    READ_BINARY: 'file:readBinary',
    /** WEB-09: a file's size, change time and kind, before a read that one message must carry */
    STAT: 'file:stat',
    OPEN_DIALOG: 'file:openDialog',
    READ_ATTACHMENT: 'file:readAttachment',
    READ_USER_ATTACHMENT: 'file:readUserAttachment',
    STORE_ATTACHMENT: 'file:storeAttachment',
    GENERATE_THUMBNAIL: 'file:generateThumbnail',
    /** A .docx, .xlsx or .pptx as one read-only HTML page for the in-app preview (ART-02 #235) */
    OFFICE_PREVIEW: 'file:officePreview',
    /** ART-05: a grant for a previewed page's folder, for its relative files (local only). */
    GRANT_HTML_PREVIEW_FOLDER: 'file:grantHtmlPreviewFolder',
    /** WEB-02: a file the browser picked, written to `<workspace root>/.nexgile/uploads/<uuid>/`; answers its runner path */
    UPLOAD_TO_WORKSPACE: 'file:uploadToWorkspace',
    /** WEB-14 (cloud runner only): writes an upload the browser put in object storage into `<workspace root>/.nexgile/uploads/<uuid>/` */
    IMPORT_TRANSFER: 'file:importTransfer',
    /** WEB-14 (cloud runner only): sends a workspace file to object storage for the browser to download; answers the transfer */
    EXPORT_TRANSFER: 'file:exportTransfer',
    /** LST (cloud runner only): the same for a folder, as one .zip file */
    EXPORT_FOLDER: 'file:exportFolder',
    /** SHW-8 (cloud runner only): how much the workspace's disk still takes, and the largest file it takes */
    TRANSFER_ROOM: 'file:transferRoom',
  },
  fs: {
    SEARCH: 'fs:search',
    LIST_DIRECTORY: 'fs:listDirectory',
  },
  theme: {
    GET_SYSTEM_PREFERENCE: 'theme:getSystemPreference',
    SYSTEM_CHANGED: 'theme:systemChanged',
    APP_CHANGED: 'theme:appChanged',
    GET_APP: 'theme:getApp',
    GET_PRESETS: 'theme:getPresets',
    LOAD_PRESET: 'theme:loadPreset',
    GET_COLOR_THEME: 'theme:getColorTheme',
    SET_COLOR_THEME: 'theme:setColorTheme',
    BROADCAST_PREFERENCES: 'theme:broadcastPreferences',
    PREFERENCES_CHANGED: 'theme:preferencesChanged',
    GET_WORKSPACE_COLOR_THEME: 'theme:getWorkspaceColorTheme',
    SET_WORKSPACE_COLOR_THEME: 'theme:setWorkspaceColorTheme',
    GET_ALL_WORKSPACE_THEMES: 'theme:getAllWorkspaceThemes',
    BROADCAST_WORKSPACE_THEME: 'theme:broadcastWorkspaceTheme',
    WORKSPACE_THEME_CHANGED: 'theme:workspaceThemeChanged',
    /** Light or dark for this window's artifact frames, or null to follow the system (local only, ART-12). */
    SET_FRAME_THEME: 'theme:setFrameTheme',
    /** What the person typed into an artifact frame, read by the frame's name (local only, ART-39). */
    COLLECT_FRAME_FORM_STATE: 'theme:collectFrameFormState',
    /** Puts it back into the next version's frame (local only, ART-39). */
    RESTORE_FRAME_FORM_STATE: 'theme:restoreFrameFormState',
  },
  system: {
    VERSIONS: 'system:versions',
    HOME_DIR: 'system:homeDir',
    IS_DEBUG_MODE: 'system:isDebugMode',
    /** Files of the app that it could not read, and where each is kept (#2305) */
    GET_BROKEN_FILES: 'system:getBrokenFiles',
  },
  update: {
    CHECK: 'update:check',
    GET_INFO: 'update:getInfo',
    INSTALL: 'update:install',
    DISMISS: 'update:dismiss',
    GET_DISMISSED: 'update:getDismissed',
    /** Published Nexgile releases (for installing an earlier version) */
    LIST_VERSIONS: 'update:listVersions',
    /** Download a specific published release so "Restart to update" installs it */
    INSTALL_VERSION: 'update:installVersion',
    /** Update channel (stable / beta) and whether the organization manages it (issue #79) */
    GET_CHANNEL: 'update:getChannel',
    SET_CHANNEL: 'update:setChannel',
    AVAILABLE: 'update:available',
    DOWNLOAD_PROGRESS: 'update:downloadProgress',
  },
  /** Output panel (MCP and hook logs) and log export — Settings → Output */
  output: {
    LIST: 'output:list',
    CLEAR: 'output:clear',
    APPENDED: 'output:appended',
    GET_LOGS_INFO: 'output:getLogsInfo',
    EXPORT_LOGS: 'output:exportLogs',
    OPEN_LOGS_FOLDER: 'output:openLogsFolder',
  },
  /** Settings → App → About (DSK-14): open the folder of licences and notices that ships with the app */
  about: {
    OPEN_NOTICES: 'about:openNotices',
  },
  shell: {
    OPEN_URL: 'shell:openUrl',
    OPEN_FILE: 'shell:openFile',
    SHOW_IN_FOLDER: 'shell:showInFolder',
  },
  menu: {
    NEW_CHAT: 'menu:newChat',
    NEW_WINDOW: 'menu:newWindow',
    OPEN_SETTINGS: 'menu:openSettings',
    KEYBOARD_SHORTCUTS: 'menu:keyboardShortcuts',
    OPEN_OUTPUT: 'menu:openOutput',
    TOGGLE_FOCUS_MODE: 'menu:toggleFocusMode',
    TOGGLE_SIDEBAR: 'menu:toggleSidebar',
    TOGGLE_SIDEBAR_POSITION: 'menu:toggleSidebarPosition',
    TOGGLE_EDITOR_POSITION: 'menu:toggleEditorPosition',
    QUIT: 'menu:quit',
    MINIMIZE: 'menu:minimize',
    MAXIMIZE: 'menu:maximize',
    GET_WINDOW_STATE: 'menu:getWindowState',
    ZOOM_IN: 'menu:zoomIn',
    ZOOM_OUT: 'menu:zoomOut',
    ZOOM_RESET: 'menu:zoomReset',
    TOGGLE_DEV_TOOLS: 'menu:toggleDevTools',
    UNDO: 'menu:undo',
    REDO: 'menu:redo',
    CUT: 'menu:cut',
    COPY: 'menu:copy',
    PASTE: 'menu:paste',
    SELECT_ALL: 'menu:selectAll',
    /** ART-41: File → Open Shared Artifact… */
    OPEN_SHARED_ARTIFACT: 'menu:openSharedArtifact',
  },
  deeplink: {
    NAVIGATE: 'deeplink:navigate',
    /** Client → server: this window listens for deep links now; returns the links that waited for it */
    LISTENER_READY: 'deeplink:listenerReady',
  },
  docs: {
    /** Server → client: show a bundled docs page in-app ({ filePath, anchor? }) */
    OPEN: 'docs:open',
  },
  auth: {
    LOGOUT: 'auth:logout',
    SHOW_LOGOUT_CONFIRMATION: 'auth:showLogoutConfirmation',
    SHOW_DELETE_SESSION_CONFIRMATION: 'auth:showDeleteSessionConfirmation',
  },
  credentials: {
    HEALTH_CHECK: 'credentials:healthCheck',
  },
  onboarding: {
    GET_AUTH_STATE: 'onboarding:getAuthState',
    VALIDATE_MCP: 'onboarding:validateMcp',
    START_MCP_OAUTH: 'onboarding:startMcpOAuth',
    START_CLAUDE_OAUTH: 'onboarding:startClaudeOAuth',
    EXCHANGE_CLAUDE_CODE: 'onboarding:exchangeClaudeCode',
    HAS_CLAUDE_OAUTH_STATE: 'onboarding:hasClaudeOAuthState',
    CLEAR_CLAUDE_OAUTH_STATE: 'onboarding:clearClaudeOAuthState',
    DEFER_SETUP: 'onboarding:deferSetup',
  },
  llmConnections: {
    LIST: 'LLM_Connection:list',
    LIST_WITH_STATUS: 'LLM_Connection:listWithStatus',
    GET: 'LLM_Connection:get',
    GET_API_KEY: 'LLM_Connection:getApiKey',
    SAVE: 'LLM_Connection:save',
    DELETE: 'LLM_Connection:delete',
    TEST: 'LLM_Connection:test',
    SET_DEFAULT: 'LLM_Connection:setDefault',
    SET_WORKSPACE_DEFAULT: 'LLM_Connection:setWorkspaceDefault',
    REFRESH_MODELS: 'LLM_Connection:refreshModels',
    LIST_PROVIDER_MODELS: 'LLM_Connection:listProviderModels',
    /** PRV-06: Codex rate limits or the OpenRouter / Requesty balance of a profile */
    GET_USAGE: 'LLM_Connection:getUsage',
    DUPLICATE: 'LLM_Connection:duplicate',
    CHANGED: 'LLM_Connection:changed',
  },
  chatgpt: {
    START_OAUTH: 'chatgpt:startOAuth',
    COMPLETE_OAUTH: 'chatgpt:completeOAuth',
    /** RUN-11: completes a sign-in from the address the browser ended on, pasted by the person (the cloud's flow). */
    COMPLETE_OAUTH_FROM_URL: 'chatgpt:completeOAuthFromUrl',
    CANCEL_OAUTH: 'chatgpt:cancelOAuth',
    GET_AUTH_STATUS: 'chatgpt:getAuthStatus',
    LOGOUT: 'chatgpt:logout',
  },
  copilot: {
    START_OAUTH: 'copilot:startOAuth',
    CANCEL_OAUTH: 'copilot:cancelOAuth',
    GET_AUTH_STATUS: 'copilot:getAuthStatus',
    LOGOUT: 'copilot:logout',
    DEVICE_CODE: 'copilot:deviceCode',
  },
  settings: {
    SETUP_LLM_CONNECTION: 'settings:setupLlmConnection',
    TEST_LLM_CONNECTION_SETUP: 'settings:testLlmConnectionSetup',
    GET_DEFAULT_THINKING_LEVEL: 'settings:getDefaultThinkingLevel',
    SET_DEFAULT_THINKING_LEVEL: 'settings:setDefaultThinkingLevel',
    GET_AUTO_COMPACT_WINDOW: 'settings:getAutoCompactWindow',
    SET_AUTO_COMPACT_WINDOW: 'settings:setAutoCompactWindow',
    GET_TERMINAL_COMMAND_TIMEOUT: 'settings:getTerminalCommandTimeout',
    SET_TERMINAL_COMMAND_TIMEOUT: 'settings:setTerminalCommandTimeout',
    GET_TERMINAL_PROFILES: 'settings:getTerminalProfiles',
    SET_DEFAULT_TERMINAL_PROFILE: 'settings:setDefaultTerminalProfile',
    GET_NEW_SESSION_MODEL_CHOICE: 'settings:getNewSessionModelChoice',
    SET_NEW_SESSION_MODEL_CHOICE: 'settings:setNewSessionModelChoice',
    /**
     * COW-04: the model and effort last picked (the default new chats, coordinators and threads
     * start on, the effort also per model). `SET_MODEL_CHOICE` saves a pick made in a chip with
     * no chat of its own (the project chat's coordinator, a thread not started yet).
     */
    GET_MODEL_CHOICE: 'settings:getModelChoice',
    SET_MODEL_CHOICE: 'settings:setModelChoice',
    GET_SUBAGENT_MODEL: 'settings:getSubagentModel',
    SET_SUBAGENT_MODEL: 'settings:setSubagentModel',
    GET_HOOK_MODEL: 'settings:getHookModel',
    SET_HOOK_MODEL: 'settings:setHookModel',
    /** Suggestions while somebody types (SHW-7): the settings with the model that holds, and changes of them */
    GET_CODE_COMPLETION: 'settings:getCodeCompletion',
    SET_CODE_COMPLETION: 'settings:setCodeCompletion',
    GET_INTENT_DETECTION: 'settings:getIntentDetection',
    SET_INTENT_DETECTION: 'settings:setIntentDetection',
    GET_DELEGATION_AUTO_APPROVALS: 'settings:getDelegationAutoApprovals',
    SET_DELEGATION_AUTO_APPROVALS: 'settings:setDelegationAutoApprovals',
    /** Auto mode's reviewer settings (connection, model, time limit, trusted infrastructure notes) */
    GET_AUTO_MODE: 'settings:getAutoMode',
    SET_AUTO_MODE: 'settings:setAutoMode',
    GET_SPINNER_VERBS: 'settings:getSpinnerVerbs',
    SET_SPINNER_VERBS: 'settings:setSpinnerVerbs',
    GET_SPEC_DEFAULT_WORKFLOW: 'settings:getSpecDefaultWorkflow',
    SET_SPEC_DEFAULT_WORKFLOW: 'settings:setSpecDefaultWorkflow',
    GET_NETWORK_PROXY: 'settings:getNetworkProxy',
    SET_NETWORK_PROXY: 'settings:setNetworkProxy',
    GET_BROWSER_SITE_POLICY: 'settings:getBrowserSitePolicy',
    SET_BROWSER_SITE_POLICY: 'settings:setBrowserSitePolicy',
    // Approved variables for ${VAR} expansion in MCP source config (issue #17)
    GET_MCP_APPROVED_ENV_VARS: 'settings:getMcpApprovedEnvVars',
    SET_MCP_APPROVED_ENV_VARS: 'settings:setMcpApprovedEnvVars',
  },
  pi: {
    GET_API_KEY_PROVIDERS: 'pi:getApiKeyProviders',
    GET_PROVIDER_BASE_URL: 'pi:getProviderBaseUrl',
    GET_PROVIDER_MODELS: 'pi:getProviderModels',
  },
  dialog: {
    OPEN_FOLDER: 'dialog:openFolder',
    /** Ask where to save a text file, then write it (local only). */
    SAVE_TEXT_FILE: 'dialog:saveTextFile',
    /** Ask where to save a PDF, print the given HTML to it (local only, issue #4). */
    SAVE_PDF_FILE: 'dialog:savePdfFile',
  },
  preferences: {
    READ: 'preferences:read',
    WRITE: 'preferences:write',
  },
  drafts: {
    GET: 'drafts:get',
    SET: 'drafts:set',
    DELETE: 'drafts:delete',
    GET_ALL: 'drafts:getAll',
  },
  sources: {
    GET: 'sources:get',
    CREATE: 'sources:create',
    DELETE: 'sources:delete',
    START_OAUTH: 'sources:startOAuth',
    SAVE_CREDENTIALS: 'sources:saveCredentials',
    CHANGED: 'sources:changed',
    GET_PERMISSIONS: 'sources:getPermissions',
    GET_MCP_TOOLS: 'sources:getMcpTools',
    SET_TOOL_PERMISSION: 'sources:setToolPermission',
    /** The page's "Test now": the agent's own test of a source, its outcome stored in the source */
    TEST: 'sources:test',
  },
  oauth: {
    START: 'oauth:start',
    COMPLETE: 'oauth:complete',
    CANCEL: 'oauth:cancel',
    STATUS: 'oauth:status',
    REVOKE: 'oauth:revoke',
    /** The hosted callback's code for a sign-in the runner started (WEB-16): only platform-api calls it, never a client */
    COMPLETE_HOSTED: 'oauth:completeHosted',
  },
  workspace: {
    GET_PERMISSIONS: 'workspace:getPermissions',
    READ_IMAGE: 'workspace:readImage',
    WRITE_IMAGE: 'workspace:writeImage',
    SETTINGS_GET: 'workspaceSettings:get',
    SETTINGS_UPDATE: 'workspaceSettings:update',
    /** Push: a setting of this workspace was changed in another window, or by somebody else; ask again */
    SETTINGS_CHANGED: 'workspaceSettings:changed',
  },
  permissions: {
    GET_DEFAULTS: 'permissions:getDefaults',
    DEFAULTS_CHANGED: 'permissions:defaultsChanged',
    SET_PRESET: 'permissions:setPreset',
    /** Remove one saved rule from the workspace permissions.json */
    REMOVE_RULE: 'permissions:removeRule',
    /** A workspace permissions.json changed on disk (Settings → Permissions re-reads it) */
    WORKSPACE_CHANGED: 'permissions:workspaceChanged',
  },
  /** Workspace trust and the trusted-folders list (issue #15) */
  trust: {
    LIST: 'trust:list',
    ADD: 'trust:add',
    REMOVE: 'trust:remove',
    CHECK: 'trust:check',
    /** Why this folder can never be trusted here, or null when its owner may trust it */
    REFUSAL: 'trust:refusal',
    /** Push: a folder was trusted, or is no longer; ask again (no payload) */
    CHANGED: 'trust:changed',
  },
  skills: {
    GET: 'skills:get',
    GET_FILES: 'skills:getFiles',
    DELETE: 'skills:delete',
    OPEN_EDITOR: 'skills:openEditor',
    OPEN_FINDER: 'skills:openFinder',
    CHANGED: 'skills:changed',
    /** Settings → Skills (SKL-05): skills with their choices and uses, the list size, problems */
    GET_SETTINGS: 'skills:getSettings',
    SET_OVERRIDE: 'skills:setOverride',
    SET_LIST_BUDGET: 'skills:setListBudget',
    /** (enabled: boolean): Settings → Skills' "Run commands in skills and commands" (SKL-07) */
    SET_SHELL_ENABLED: 'skills:setShellEnabled',
    SET_SUGGESTIONS_ENABLED: 'skills:setSuggestionsEnabled',
    CREATE: 'skills:create',
    DELETE_AT: 'skills:deleteAt',
    /** (workspaceId, { slug, source, workingDirectory?, modeSlugs? }) → boolean: Mode availability (SKL-09) */
    SET_MODES: 'skills:setModes',
    /** (workspaceId, SkillsMarketplaceQuery) → SkillsMarketplacePage: the Skills Marketplace (SKL-01) */
    MARKETPLACE_SEARCH: 'skills:marketplaceSearch',
    /** (token: string | null) → { githubToken: boolean }: the optional GitHub token for the marketplace */
    MARKETPLACE_SET_GITHUB_TOKEN: 'skills:marketplaceSetGithubToken',
    /** (key) → SkillDetailResult: preview a catalog skill, pinned to a commit and downloaded to a temp folder (SKL-02) */
    MARKETPLACE_DETAIL: 'skills:marketplaceDetail',
    /** (workspaceId, SkillInstallRequest) → SkillInstallResult: install / update / uninstall a marketplace skill (SKL-03) */
    MARKETPLACE_INSTALL: 'skills:marketplaceInstall',
    MARKETPLACE_UPDATE: 'skills:marketplaceUpdate',
    MARKETPLACE_UNINSTALL: 'skills:marketplaceUninstall',
    /** (workspaceId, { workingDirectory?, checkRemote? }) → MarketplaceInstallState[] */
    MARKETPLACE_INSTALLED: 'skills:marketplaceInstalled',
    /** (url) → SkillResolveUrlResult: Add from GitHub URL */
    MARKETPLACE_RESOLVE_URL: 'skills:marketplaceResolveUrl',
    /** (requestId) → void: Cancel the scan of a running preview, install or update (SKL-04) */
    MARKETPLACE_SCAN_CANCEL: 'skills:marketplaceScanCancel',
    /** push (SkillScanProgressEvent): the progress line of a running preview, install or update */
    MARKETPLACE_SCAN_PROGRESS: 'skills:marketplaceScanProgress',
    /** (workspaceId, workingDirectory?) → SkillsPolicySummary: the organisation's skills policy (SKL-04) */
    GET_POLICY: 'skills:getPolicy',
    /** () → OrgSkillsState: sync the organisation skills repositories now (SKL-06) */
    ORG_SYNC: 'skills:orgSync',
    /** (OrgSkillsRepositoryInput) → { ok: true; id } | { ok: false; error }: add one of your own and sync it */
    ORG_ADD: 'skills:orgAdd',
    /** (id) → { ok: true } | { ok: false; error }: remove one of your own and its copy */
    ORG_REMOVE: 'skills:orgRemove',
    /**
     * (workspaceId, SkillPublishRequest) → SkillPublishResult: Publish to organisation (SAG-03): the skill folder as a
     * tar, sent to the organisation's Skills Library with the computer's cloud account
     */
    PUBLISH_TO_LIBRARY: 'skills:publishToLibrary',
    /** (orgId) → LibraryCatalogResult: the active skills of a Skills Library entry's organisation, for Install for me (SAG-03) */
    LIBRARY_CATALOG: 'skills:libraryCatalog',
    /**
     * (orgId, skillId, installed) → LibraryInstallForMeResult: install a library skill for this person's desktop apps,
     * or uninstall it, with the computer's cloud account; the library entries sync after it (SAG-03)
     */
    LIBRARY_INSTALL_FOR_ME: 'skills:libraryInstallForMe',
    /**
     * (workspaceId, SkillExportBundleRequest) → SkillExportedBundle: a cloud workspace's skill folder as the library's
     * canonical tar, for platform-api's `skills` service publishing it (SAG-03; runner only, at most 10 MB of tar)
     */
    EXPORT_BUNDLE: 'skills:exportBundle',
    /** () → { revision }: sync the organisation's Skills Library now, for platform-api's `skills` service (SAG-03; runner only) */
    SYNC_LIBRARY: 'skills:syncLibrary',
    /** (workspaceId) → SkillMcpServerEntry[]: servers skills started in the workspace's sessions (MCP-11) */
    MCP_LIST: 'skills:mcpList',
    /** (SkillMcpDecision) → number: approve or decline a skill's server definition; returns the sessions it applied to */
    MCP_DECIDE: 'skills:mcpDecide',
    /** push (workspaceId): the servers skills started changed */
    MCP_CHANGED: 'skills:mcpChanged',
  },
  /** Plugin packages (#62): bundles of skills, sources, commands and agents */
  plugins: {
    /** (workspaceId) → LoadedPlugin[] */
    LIST: 'plugins:list',
    /** (workspaceId, name) → LoadedPlugin | null */
    GET: 'plugins:get',
    /** (workspaceId, folderPath) → PluginInstallResult */
    INSTALL_FROM_FOLDER: 'plugins:installFromFolder',
    /** (workspaceId, name) → { removed, removedSources } */
    UNINSTALL: 'plugins:uninstall',
    /** (workspaceId, name, enabled) → LoadedPlugin | null */
    SET_ENABLED: 'plugins:setEnabled',
    /** (workspaceId, name, patch: PluginCustomizationPatch) → LoadedPlugin | null */
    UPDATE_CUSTOMIZATION: 'plugins:updateCustomization',
    /** (workspaceId, name) → PluginValidationResult */
    VALIDATE: 'plugins:validate',
    /** (workspaceId, workingDirectory?) → SlashInvocation[]: what the `/` menu can run */
    LIST_INVOCATIONS: 'plugins:listInvocations',
    /** push (workspaceId): a command file folder changed (MSH-10); clients list the invocations again */
    COMMAND_FILES_CHANGED: 'plugins:commandFilesChanged',
    /** (workspaceId, text, workingDirectory?) → SlashInvocationResolution | null */
    RESOLVE_INVOCATION: 'plugins:resolveInvocation',
    /** (workspaceId, workingDirectory?) → SlashCommandsSettingsView: Settings → Slash Commands (MSH-11) */
    COMMANDS_LIST: 'plugins:commandsList',
    /** (workspaceId, workingDirectory, request: CreateCommandFileRequest) → CreateCommandFileResult (MSH-11) */
    COMMANDS_CREATE: 'plugins:commandsCreate',
    /** (workspaceId, workingDirectory, path) → DeleteCommandFileResult (MSH-11) */
    COMMANDS_DELETE: 'plugins:commandsDelete',
    /** (enabled) → void: "Enable model-initiated slash commands" (MSH-11) */
    COMMANDS_SET_RUN_SLASH_COMMAND: 'plugins:commandsSetRunSlashCommand',
    /** (workspaceId, name) → reveal the plugin folder in Finder/Explorer */
    OPEN_FOLDER: 'plugins:openFolder',
    /** (workspaceId, url, { ref?, path?, acceptScan? }?) → PluginInstallResult: GitHub URL, clone URL or local repository (#63) */
    INSTALL_FROM_GIT: 'plugins:installFromGit',
    /** (workspaceId, fileName, base64, { acceptScan? }?) → PluginInstallResult: an uploaded .zip/.plugin file (#63) */
    INSTALL_FROM_ARCHIVE: 'plugins:installFromArchive',
    /** (workspaceId, names?) → PluginUpdateStatus[] (#63) */
    CHECK_UPDATES: 'plugins:checkUpdates',
    /** (workspaceId, name, { acceptScan? }?) → PluginInstallResult: reinstall from the recorded source (#63) */
    UPDATE: 'plugins:update',
    /** (workspaceId, name, contentHash) → LoadedPlugin: accept the scan of an agent-registered plugin and turn it on (#66) */
    APPROVE_REVIEW: 'plugins:approveReview',
    /** (workspaceId) → OrganizationPlugins | null: what the organisation allows, and its list (CTL-14) */
    LIST_OF_ORGANIZATION: 'plugins:listOfOrganization',
    /** (workspaceId, name, { overwrite? }?) → PluginInstallResult: one from that list (CTL-14) */
    INSTALL_FROM_ORGANIZATION: 'plugins:installFromOrganization',
    /** push: (workspaceId, plugins: LoadedPlugin[]) */
    CHANGED: 'plugins:changed',
  },
  /** Continuous two-way sync of skills and plugins with Claude Code (#65) */
  claudeCodeSync: {
    /** (workspaceId) → ClaudeCodeSyncStatus */
    GET_STATUS: 'claudeCodeSync:getStatus',
    /** (workspaceId, patch: ClaudeCodeSyncSettingsPatch) → ClaudeCodeSyncStatus; turning it on starts the watchers */
    UPDATE_SETTINGS: 'claudeCodeSync:updateSettings',
    /** (workspaceId) → ClaudeCodeSyncStatus after one pass */
    SYNC_NOW: 'claudeCodeSync:syncNow',
    /** (workspaceId, key, keep: 'claude' | 'nexgile') → ClaudeCodeSyncStatus */
    RESOLVE_CONFLICT: 'claudeCodeSync:resolveConflict',
    /** (workspaceId, key, decision: 'accept' | 'decline', contentHash) → ClaudeCodeSyncStatus: an item held for a security review (#66) */
    REVIEW: 'claudeCodeSync:review',
    /** push: (workspaceId, status: ClaudeCodeSyncStatus) */
    CHANGED: 'claudeCodeSync:changed',
  },
  /** Catalog of plugins, MCP servers and APIs from registries (#63) */
  mcpConfig: {
    /** (workspaceId, scope: 'user' | 'workspace' | 'project', sessionId?) → path of that mcp.json (created when missing) (#69, MCP-03) */
    OPEN_FILE: 'mcpConfig:openFile',
    /** (workspaceId, name?, config?) → McpInstallPreview: what an install link would add */
    PREVIEW_INSTALL: 'mcpConfig:previewInstall',
    /** (workspaceId, scope, name, config) → McpInstallResult: add the server to mcp.json and sync */
    INSTALL: 'mcpConfig:install',
    /** (workspaceId) → ProjectMcpReview[]: project folders declaring MCP servers and their approval (MCP-03) */
    PROJECT_LIST: 'mcpConfig:projectList',
    /** (workspaceId, projectRoot, 'approve' | 'disable') → ProjectMcpReview */
    PROJECT_DECIDE: 'mcpConfig:projectDecide',
    /** push (workspaceId): a project folder's MCP files or approval changed */
    PROJECT_CHANGED: 'mcpConfig:projectChanged',
    /** (workspaceId, { registryId, entryId, sourceName?, sessionId? }) → McpInstallInfo | null: the marketplace install dialog (MCP-02) */
    MARKETPLACE_INFO: 'mcpConfig:marketplaceInfo',
    /** (workspaceId, McpInstallRequest) → McpInstallOutcome: install to the user or project mcp.json, secrets to the credential store */
    MARKETPLACE_INSTALL: 'mcpConfig:marketplaceInstall',
    /** (workspaceId, { sessionId? }) → McpInstalledItem[]: the Installed tab */
    MARKETPLACE_INSTALLED: 'mcpConfig:marketplaceInstalled',
    /** (workspaceId, installId, accepted?) → McpInstallOutcome: update to the registry's newest version; `review` = not made until `accepted` names what the server becomes */
    MARKETPLACE_UPDATE: 'mcpConfig:marketplaceUpdate',
    /** (workspaceId, installId) → McpInstallOutcome: remove from its file, with its secrets */
    MARKETPLACE_UNINSTALL: 'mcpConfig:marketplaceUninstall',
    /** (workspaceId, sessionId?) → McpServersView: the MCP Servers page (MCP-04) */
    SERVERS_LIST: 'mcpConfig:serversList',
    /** (workspaceId, enabled) → void: Enable MCP Servers (config.json `mcpEnabled`) */
    SERVERS_SET_ENABLED: 'mcpConfig:serversSetEnabled',
    /** (workspaceId, Partial<McpToolSettings>) → McpToolSettings: Load tools when needed, Call MCP tools as code, Enable MCP Server Creation (MCP-09) */
    SERVERS_SET_TOOL_SETTINGS: 'mcpConfig:serversSetToolSettings',
    /** (workspaceId, sessionId?) → void: Refresh MCP Servers (re-read the files, restart running servers) */
    SERVERS_REFRESH: 'mcpConfig:serversRefresh',
    /** (workspaceId, slug) → McpServerActionResult: Start / Retry */
    SERVER_START: 'mcpConfig:serverStart',
    /** (workspaceId, slug, enabled) → McpServerActionResult: the row switch */
    SERVER_SET_ENABLED: 'mcpConfig:serverSetEnabled',
    /** (workspaceId, slug) → McpServerActionResult: Delete */
    SERVER_DELETE: 'mcpConfig:serverDelete',
    SERVER_DETAIL: 'mcpConfig:serverDetail',
    SERVER_SET_TOOL_ENABLED: 'mcpConfig:serverSetToolEnabled',
    SERVER_SET_TOOL_ALWAYS_ALLOW: 'mcpConfig:serverSetToolAlwaysAllow',
    SERVER_SET_TIMEOUT: 'mcpConfig:serverSetTimeout',
    /** push (workspaceId): a server started, stopped, failed or changed */
    SERVERS_CHANGED: 'mcpConfig:serversChanged',
  },
  catalog: {
    /** (workspaceId, { refresh? }) → CatalogListing */
    LIST: 'catalog:list',
    /** (workspaceId, registryId, entryId, { acceptScan?, sourceName? }) → CatalogInstallResult */
    INSTALL: 'catalog:install',
    /** (workspaceId, McpMarketplaceQuery) → McpMarketplacePage: the MCP marketplace (MCP-01) */
    SEARCH_MCP: 'catalog:searchMcp',
    /** () → CatalogSettingsView */
    GET_SETTINGS: 'catalog:getSettings',
    /** (name, url) → CatalogSettingsView */
    ADD_REGISTRY: 'catalog:addRegistry',
    /** (registryId) → CatalogSettingsView */
    REMOVE_REGISTRY: 'catalog:removeRegistry',
    /** (registryId, enabled) → CatalogSettingsView */
    SET_REGISTRY_ENABLED: 'catalog:setRegistryEnabled',
  },
  /** Plugin marketplaces from Git repositories (#64) */
  marketplaces: {
    /** () → MarketplacesView */
    LIST: 'marketplaces:list',
    /** (input: owner/repo | Git URL | folder, { ref? }) → MarketplacesView */
    ADD: 'marketplaces:add',
    /** (marketplaceId) → MarketplacesView */
    REMOVE: 'marketplaces:remove',
    /** (marketplaceId, enabled) → MarketplacesView */
    SET_ENABLED: 'marketplaces:setEnabled',
    /** (marketplaceId?) → MarketplacesView: pulls the latest commit (all marketplaces that are on when no id) */
    REFRESH: 'marketplaces:refresh',
  },
  specs: {
    LIST: 'specs:list',
    GET: 'specs:get',
    CREATE: 'specs:create',
    DELETE: 'specs:delete',
    OPEN_EDITOR: 'specs:openEditor',
    OPEN_FINDER: 'specs:openFinder',
    // Workflow gates (E5-2): approve the current document / reopen an approved one
    APPROVE_PHASE: 'specs:approvePhase',
    REOPEN_PHASE: 'specs:reopenPhase',
    // Spec task runs (E5-7): run one task or all of tasks.md on the Tasks Conductor / stop the run
    RUN_TASKS: 'specs:runTasks',
    STOP_TASKS: 'specs:stopTasks',
    // Sync Files (E5-6): a read-only agent turn ticks the tasks the code already implements
    SYNC_FILES: 'specs:syncFiles',
    // Push: (workspaceId, SpecSyncFilesResult) when a Sync Files check finished
    SYNCED: 'specs:synced',
    // Property-based tests (E5-9): (workspaceId, name, workingDirectory?) → SpecPropertyTestsPrepared; writes properties.md
    PREPARE_PROPERTY_TESTS: 'specs:preparePropertyTests',
    // Push: (workspaceId, SpecTaskStoppedEvent) when a Pre Task Execution hook stopped a spec task (E7-4)
    TASK_STOPPED: 'specs:taskStopped',
    // Push: (workspaceId, projectRoot) when files under a project's .nexgile/specs change
    CHANGED: 'specs:changed',
    // Specs agent jobs (SAG-01), called only by platform-api's specs-agent service on a project's agent runner:
    // (workspaceId, SpecAgentJobRequest) → { sessionId }: one hidden, unattended Explore turn that answers one document
    RUN_AGENT_JOB: 'specs:runAgentJob',
    // (workspaceId, jobId) → { stopped }: stop a running agent job's turn
    CANCEL_AGENT_JOB: 'specs:cancelAgentJob',
    // Push: (workspaceId, SpecAgentJobResult) to the connection that asked, when the job's turn ended
    AGENT_JOB_FINISHED: 'specs:agentJobFinished',
    // Ask the agent (SAG-09), called only by platform-api's specs-agent service on a project's agent runner:
    // (workspaceId, SpecAgentChatRequest) → SpecAgentChatStart: one turn of a chat in a hidden Explore session kept for
    // the chat, its text pushed as it comes
    AGENT_CHAT_SEND: 'specs:agentChatSend',
    // (workspaceId, chatId) → { stopped }: stop the chat's running turn
    AGENT_CHAT_CANCEL: 'specs:agentChatCancel',
    // AGT-9: (workspaceId, SpecAgentChatSteer) → { steered }: a message the person sent while the answer streams, into its turn
    AGENT_CHAT_STEER: 'specs:agentChatSteer',
    // #1346: (workspaceId, SpecAgentChatLimits) → { set }: more time and cost for the running turn, whose agent took a long skill
    AGENT_CHAT_LIMITS: 'specs:agentChatLimits',
    // LIV-3: (workspaceId, SpecAgentChatHelperStop) → { stopped }: ends one helper of the running turn
    AGENT_CHAT_HELPER_STOP: 'specs:agentChatHelperStop',
    // Push: (workspaceId, SpecAgentChatEvent) to the connection that asked: the turn's text, then done or error
    AGENT_CHAT_EVENT: 'specs:agentChatEvent',
    // The test agent (TST-4), called only by platform-api's specs-agent service on a project's agent runner:
    // (workspaceId, SpecTestExecutionRequest) → SpecTestExecutionStart: one execution of a test run in a hidden safe
    // session kept for the run, in its browser, recorded
    RUN_TEST_EXECUTION: 'specs:runTestExecution',
    // (workspaceId, runId) → { stopped }: stop the run's running turn
    CANCEL_TEST_EXECUTION: 'specs:cancelTestExecution',
    // Push: (workspaceId, SpecTestExecutionResult) to the connection that asked, when the execution's turn ended
    TEST_EXECUTION_FINISHED: 'specs:testExecutionFinished',
    // (workspaceId, SpecTestExecutionEvidenceRead) → SpecTestExecutionEvidenceChunk: a part of an evidence file
    TEST_EXECUTION_EVIDENCE: 'specs:testExecutionEvidence',
    // (workspaceId, { runId, executionId }) → { released }: delete an execution's evidence files
    RELEASE_TEST_EXECUTION_EVIDENCE: 'specs:releaseTestExecutionEvidence',
    // (workspaceId, runId) → { closed }: end the run's session (its browser, source and files) now
    CLOSE_TEST_RUN: 'specs:closeTestRun',
    // AGT-8, called only by platform-api's specs-agent service on a project's agent runner (the Specs MCP tools
    // search_web and read_web_page): (workspaceId, SpecAgentWebOpenRequest) → SpecAgentWebPage, one page opened in the
    // runner's own web-reading Chromium through the gateway's browse listener
    AGENT_WEB_OPEN: 'specs:agentWebOpen',
    // #793, called only by platform-api's specs-agent service on a project's agent runner (the project's Test accounts
    // settings): (workspaceId, SpecTestAccountsFileRequest) → SpecTestAccountsFile, the checkouts' .nexgile/browser.json
    // as the test agent's browser reads it, with the digest a project admin approves
    TEST_ACCOUNTS_FILE: 'specs:testAccountsFile',
  },
  // Steering files (E6-1): .nexgile/steering (workspace) and ~/.nexgile-opencode/steering (global)
  steering: {
    LIST: 'steering:list',
    GET: 'steering:get',
    CREATE: 'steering:create',
    SAVE: 'steering:save',
    DELETE: 'steering:delete',
    CHANGED: 'steering:changed',
  },
  steeringDocs: {
    GENERATE: 'steeringDocs:generate',
  },
  customAgents: {
    LIST: 'customAgents:list',
    CREATE: 'customAgents:create',
    SET_DEFAULT: 'customAgents:setDefault',
  },
  // Settings → Modes (MSH-05): custom modes, changed built-in texts, export / import
  modes: {
    LIST: 'modes:list',
    SAVE: 'modes:save',
    DELETE_CHECK: 'modes:deleteCheck',
    DELETE: 'modes:delete',
    SAVE_PROMPT: 'modes:savePrompt',
    RESET_PROMPT_FIELD: 'modes:resetPromptField',
    SET_INSTRUCTIONS: 'modes:setInstructions',
    EXPORT: 'modes:export',
    IMPORT: 'modes:import',
    SYSTEM_PROMPT: 'modes:systemPrompt',
    RULES_HAS_CONTENT: 'modes:rulesHasContent',
    OPEN_CONFIG: 'modes:openConfig',
    OPEN_RULES_FILE: 'modes:openRulesFile',
    /** push (workspaceId): a mode file or rules folder changed (MSH-06); clients list the modes again */
    CHANGED: 'modes:changed',
  },
  statuses: {
    LIST: 'statuses:list',
    REORDER: 'statuses:reorder',
    CHANGED: 'statuses:changed',
  },
  labels: {
    LIST: 'labels:list',
    CREATE: 'labels:create',
    DELETE: 'labels:delete',
    CHANGED: 'labels:changed',
  },
  views: {
    LIST: 'views:list',
    SAVE: 'views:save',
  },
  toolIcons: {
    GET_MAPPINGS: 'toolIcons:getMappings',
  },
  logo: {
    GET_URL: 'logo:getUrl',
  },
  notification: {
    SHOW: 'notification:show',
    NAVIGATE: 'notification:navigate',
    GET_ENABLED: 'notification:getEnabled',
    SET_ENABLED: 'notification:setEnabled',
    GET_TYPES: 'notification:getTypes',
    SET_TYPE_ENABLED: 'notification:setTypeEnabled',
  },
  input: {
    SETTINGS_CHANGED: 'input:settingsChanged',
    GET_AUTO_CAPITALISATION: 'input:getAutoCapitalisation',
    SET_AUTO_CAPITALISATION: 'input:setAutoCapitalisation',
    GET_SEND_MESSAGE_KEY: 'input:getSendMessageKey',
    SET_SEND_MESSAGE_KEY: 'input:setSendMessageKey',
    GET_SPELL_CHECK: 'input:getSpellCheck',
    SET_SPELL_CHECK: 'input:setSpellCheck',
    /** Suggest next message (config.json `promptSuggestions`): the grey guess in the empty message box after a reply */
    GET_PROMPT_SUGGESTIONS: 'input:getPromptSuggestions',
    SET_PROMPT_SUGGESTIONS: 'input:setPromptSuggestions',
    /** Agent reactions (config.json `agentReactions`): the agent reacts to the person's messages with an emoji */
    GET_AGENT_REACTIONS: 'input:getAgentReactions',
    SET_AGENT_REACTIONS: 'input:setAgentReactions',
    /** Hints for a first message that leaves out something important (EVR-6, config.json `promptHints`) */
    GET_PROMPT_HINTS: 'input:getPromptHints',
    SET_PROMPT_HINTS: 'input:setPromptHints',
    /** Voice input: the connections that can transcribe, and one recording to text. */
    GET_VOICE_ENGINES: 'input:getVoiceEngines',
    TRANSCRIBE_VOICE: 'input:transcribeVoice',
  },
  power: {
    GET_KEEP_AWAKE: 'power:getKeepAwake',
    SET_KEEP_AWAKE: 'power:setKeepAwake',
  },
  privacy: {
    GET_CRASH_REPORTING: 'privacy:getCrashReporting',
    SET_CRASH_REPORTING: 'privacy:setCrashReporting',
    GET_CREDENTIAL_STORAGE: 'privacy:getCredentialStorage',
  },
  // Isolated execution for agent commands and local MCP servers (issue #11)
  sandbox: {
    GET_SETTINGS: 'sandbox:getSettings',
    SET_SETTINGS: 'sandbox:setSettings',
    GET_STATUS: 'sandbox:getStatus',
  },
  // Background running: tray / menu bar, launch at login, schedules with the window closed
  background: {
    GET_SETTINGS: 'background:getSettings',
    SET_SETTINGS: 'background:setSettings',
  },
  // User keyboard-shortcut overrides in <config dir>/keybindings.json (KR-17)
  keybindings: {
    GET: 'keybindings:get',
    UPDATE: 'keybindings:update',
    RESET_ALL: 'keybindings:resetAll',
    OPEN_FILE: 'keybindings:openFile',
    CHANGED: 'keybindings:changed',
  },
  // Code editor and terminal settings in <config dir>/editor-settings.json, VS Code names (#26)
  editorSettings: {
    GET: 'editorSettings:get',
    UPDATE: 'editorSettings:update',
    OPEN_FILE: 'editorSettings:openFile',
    CHANGED: 'editorSettings:changed',
  },
  // Import settings and keybindings from a local VS Code install (#26)
  vscodeImport: {
    DETECT: 'vscodeImport:detect',
    CHOOSE_FOLDER: 'vscodeImport:chooseFolder',
    PREVIEW: 'vscodeImport:preview',
    RUN: 'vscodeImport:run',
  },
  // VS Code-compatible extensions from an Open VSX registry, run in the extension host (#67)
  extensions: {
    GET_STATE: 'extensions:getState',
    SEARCH: 'extensions:search',
    INSTALL: 'extensions:install',
    INSTALL_VSIX: 'extensions:installVsix',
    UNINSTALL: 'extensions:uninstall',
    SET_ENABLED: 'extensions:setEnabled',
    SET_REGISTRY: 'extensions:setRegistry',
    SET_COLOR_THEME: 'extensions:setColorTheme',
    LIST_VSCODE: 'extensions:listVsCode',
    IMPORT_VSCODE: 'extensions:importVsCode',
    GET_LOG: 'extensions:getLog',
    GET_CONTRIBUTIONS: 'extensions:getContributions',
    READ_GRAMMAR: 'extensions:readGrammar',
    GET_THEME: 'extensions:getTheme',
    ACTIVATE: 'extensions:activate',
    EXECUTE_COMMAND: 'extensions:executeCommand',
    PROVIDE: 'extensions:provide',
    RESPOND: 'extensions:respond',
    SET_WORKSPACE_FOLDERS: 'extensions:setWorkspaceFolders',
    CHANGED: 'extensions:changed',
    CONTRIBUTIONS_CHANGED: 'extensions:contributionsChanged',
    REQUEST: 'extensions:request',
  },
  appearance: {
    GET_RICH_TOOL_DESCRIPTIONS: 'appearance:getRichToolDescriptions',
    SET_RICH_TOOL_DESCRIPTIONS: 'appearance:setRichToolDescriptions',
  },
  tools: {
    GET_BROWSER_TOOL_ENABLED: 'tools:getBrowserToolEnabled',
    SET_BROWSER_TOOL_ENABLED: 'tools:setBrowserToolEnabled',
    GET_CODE_GRAPH_SETTINGS: 'tools:getCodeGraphSettings',
    SET_CODE_GRAPH_ENABLED: 'tools:setCodeGraphEnabled',
    GET_COMPUTER_USE_SETTINGS: 'tools:getComputerUseSettings',
    SET_COMPUTER_USE_SETTINGS: 'tools:setComputerUseSettings',
    /** Whether computer use can work on this machine (missing tool, OS permission). */
    GET_COMPUTER_USE_STATUS: 'tools:getComputerUseStatus',
  },
  memory: {
    /** Memory view: settings, global (account) memory and each project's memory, with types. */
    GET_OVERVIEW: 'memory:getOverview',
    /** Memory mode (Use and learn / Use only / Off) and "Include sensitive topics in memory". */
    SET_SETTINGS: 'memory:setSettings',
    /** Delete one memory entry from the view. */
    DELETE_ENTRY: 'memory:deleteEntry',
    /** One project's memory for the Memory section of its page (PRJ-03). */
    GET_PROJECT: 'memory:getProject',
    /** Change the text of one project memory entry (PRJ-03). */
    UPDATE_ENTRY: 'memory:updateEntry',
    /** Empty one project's memory (PRJ-03). */
    CLEAR_PROJECT: 'memory:clearProject',
    /** WIS-7: the look through the notes: what it found, looking now, an answer to a proposal, taking a change back, the settings, and the push when any of it changed. */
    GET_TIDY: 'memory:getTidy',
    LOOK_TIDY: 'memory:lookTidy',
    ANSWER_TIDY: 'memory:answerTidy',
    UNDO_TIDY: 'memory:undoTidy',
    SET_TIDY: 'memory:setTidy',
    TIDY_CHANGED: 'memory:tidyChanged',
  },
  /** WIS-6: the look back at a chat that ended: its numbers with words and proposals, making it, an answer to a proposal, taking one back, the proposals of a workstream together, what holds for the workspace, and the push when any of it changed. */
  lookBack: {
    GET: 'lookBack:get',
    MAKE: 'lookBack:make',
    ANSWER: 'lookBack:answer',
    UNDO: 'lookBack:undo',
    GET_WORKSTREAM: 'lookBack:getWorkstream',
    GET_STATE: 'lookBack:getState',
    SET: 'lookBack:set',
    CHANGED: 'lookBack:changed',
  },
  caching: {
    GET_EXTENDED_PROMPT_CACHE: 'caching:getExtendedPromptCache',
    SET_EXTENDED_PROMPT_CACHE: 'caching:setExtendedPromptCache',
    GET_ENABLE_1M_CONTEXT: 'caching:getEnable1MContext',
    SET_ENABLE_1M_CONTEXT: 'caching:setEnable1MContext',
  },
  agentIgnore: {
    GET_SETTINGS: 'agentIgnore:getSettings',
    SET_SETTINGS: 'agentIgnore:setSettings',
    SAVE_GLOBAL_FILE: 'agentIgnore:saveGlobalFile',
  },
  rtk: {
    GET_ENABLED: 'rtk:getEnabled',
    SET_ENABLED: 'rtk:setEnabled',
    GET_STATUS: 'rtk:getStatus',
    GET_GAIN: 'rtk:getGain',
  },
  decisions: {
    GET_SETTINGS: 'decisions:getSettings',
    SET_SETTINGS: 'decisions:setSettings',
    GET_STATUS: 'decisions:getStatus',
    SET_API_KEY: 'decisions:setApiKey',
    DELETE_API_KEY: 'decisions:deleteApiKey',
    TEST: 'decisions:test',
    PROBE_SERVER: 'decisions:probeServer',
    GET_USAGE: 'decisions:getUsage',
  },
  badge: {
    REFRESH: 'badge:refresh',
    SET_ICON: 'badge:setIcon',
    DRAW: 'badge:draw',
    DRAW_WINDOWS: 'badge:draw-windows',
  },
  releaseNotes: {
    GET: 'releaseNotes:get',
    GET_LATEST_VERSION: 'releaseNotes:getLatestVersion',
  },
  git: {
    GET_BRANCH: 'git:getBranch',
    /** Coding mode's worktree picker: local repos + `gh repo list` (see protocol/git-repos.ts) */
    LIST_REPOS: 'git:listRepos',
    /** Creates a worktree (cloning first for a GitHub-only repo) for a new Coding session */
    CREATE_WORKTREE: 'git:createWorktree',
  },
  /** `#folder`, `#git diff`, `#url`, `#repository`, `#docs`, `#codebase` context for a prompt: see protocol/chat-context.ts */
  chatContext: {
    RESOLVE: 'chatContext:resolve',
    /** A provider's live status for the `#` menu (`#codebase`: index state and file count) */
    STATUS: 'chatContext:status',
    /** Argument suggestions while typing after a token (`#codebase` symbols) */
    SUGGEST: 'chatContext:suggest',
    /** Which files the agent ignore files exclude (`#current`, `#code`, Cmd/Ctrl+L editor content) */
    CHECK_FILES: 'chatContext:checkFiles',
    /** The names of a project's files, functions and packages, for dictation (EVR-3) */
    NAMES: 'chatContext:names',
  },
  /**
   * The hosted code index of a cloud workspace (SAG-07: protocol/code-index.ts), answered only by a cloud runner and
   * called only by platform-api's code-index service; the desktop registers no handler.
   */
  codebaseIndex: {
    // (workspaceId) → CodeIndexRepoStatus[]
    STATUS: 'codebaseIndex:status',
    // (workspaceId, CodeIndexRefreshRequest) → CodeIndexRepoStatus
    REFRESH: 'codebaseIndex:refresh',
    // (workspaceId, CodeIndexSearchRequest) → CodeIndexSearchResult
    SEARCH: 'codebaseIndex:search',
    // IMP-4 (protocol/api-calls.ts): (workspaceId, ApiCallsRequest) → ApiCallsAnswer
    API_CALLS: 'codebaseIndex:apiCalls',
    // WIS-1 (protocol/code-packs.ts): (workspaceId, CodePackRequest) → CodePackAnswer
    PACK: 'codebaseIndex:pack',
    // (workspaceId, CodePackReadRequest) → CodePackPiece
    PACK_READ: 'codebaseIndex:packRead',
  },
  /**
   * The code graphs of a cloud workspace for people (DBR-4: protocol/code-uses.ts, IMP-1: protocol/code-reach.ts,
   * DBR-2: protocol/code-settings.ts, DBR-5: protocol/code-flags.ts, DBR-8: protocol/code-unused.ts), answered only by a cloud runner and called only by platform-api's code-index service; the agent asks them with its
   * `nxgraph_*` tools.
   */
  codeGraph: {
    // (workspaceId, CodeUsesRequest) → CodeUsesAnswer
    USES: 'codeGraph:uses',
    // (workspaceId, CodeReachRequest) → CodeReachAnswer
    REACH: 'codeGraph:reach',
    // (workspaceId, CodeSettingsRequest) → CodeSettingsAnswer
    SETTING_TABLES: 'codeGraph:settingTables',
    // (workspaceId, CodeFlagsRequest) → CodeFlagsAnswer
    FLAG_READS: 'codeGraph:flagReads',
    // (workspaceId, CodeUnusedRequest) → CodeUnusedAnswer
    UNUSED: 'codeGraph:unused',
    // (workspaceId, CodeJobsRequest) → CodeJobsAnswer
    JOBS: 'codeGraph:jobs',
  },
  /**
   * SCN-2: what a repository holds before an agent searches it for weaknesses (@nexgile/shared/security-scan/survey), answered only by a cloud runner and
   * called only by platform-api's specs-agent service.
   */
  security: {
    // (workspaceId, SurveyRequest) → SurveyAnswer
    SURVEY_REPOSITORY: 'security:surveyRepository',
    // (workspaceId, ReadCodeRequest) → ReadCodeAnswer
    READ_CODE: 'security:readCode',
  },
  /**
   * The repositories a project's agent opens on demand (RPO-5.1: protocol/code-reading.ts), answered only by a cloud
   * runner and called only by platform-api's specs-agent service.
   */
  codeReading: {
    // (workspaceId, CodeReadingOpenRequest) → CodeReadingOpened
    OPEN: 'codeReading:open',
    // (workspaceId, { session? }) → CodeReadingStatus
    STATUS: 'codeReading:status',
    // (workspaceId, CodeReadingSearchRequest) → CodeReadingSearchResult
    SEARCH: 'codeReading:search',
    // (workspaceId, CodeReadingAgainRequest) → void
    AGAIN: 'codeReading:again',
  },
  /**
   * MCH-3: the build of an environment on a machine without people (protocol/environment-build.ts), answered only by a
   * cloud runner and called only by platform-api's environments service.
   */
  environmentBuild: {
    // (workspaceId, EnvironmentBuildRequest) → EnvironmentBuildStatus
    START: 'environmentBuild:start',
    // (workspaceId, { buildId, after? }) → EnvironmentBuildStatus
    STATUS: 'environmentBuild:status',
    // (workspaceId, { buildId }) → EnvironmentBuildStatus
    STOP: 'environmentBuild:stop',
  },
  /**
   * RPO-10: the code of a release of the project (a branch, tag or commit) beside the default branches
   * (protocol/code-releases.ts), answered only by a cloud runner and called only by platform-api's specs-agent service.
   */
  codeRelease: {
    // (workspaceId, CodeReleaseRequest) → CodeReleaseOpened
    OPEN: 'codeRelease:open',
    // (workspaceId, { session }) → CodeReleaseStatus
    STATUS: 'codeRelease:status',
    // (workspaceId, CodeReleaseSearchRequest) → CodeReleaseSearchResult
    SEARCH: 'codeRelease:search',
    // (workspaceId, CodeReleaseCompareRequest) → CodeReleaseCompareResult
    COMPARE: 'codeRelease:compare',
  },
  /**
   * Which commits changed some lines of a repository (DBR-3.2: protocol/code-history.ts), and what was merged into its
   * default branch (PAS-1: protocol/merged-work.ts), answered only by a cloud runner and called only by platform-api's
   * specs-agent service; the agent asks for the first with its `code_history` tool.
   */
  codeHistory: {
    // (workspaceId, CodeHistoryRequest) → CodeHistoryAnswer
    LINES: 'codeHistory:lines',
    // (workspaceId, MergedWorkRequest) → MergedWorkAnswer
    MERGED: 'codeHistory:merged',
  },
  /**
   * The workspace's machine stands still while its volume is copied for a thread, and says how much of it is in use
   * (MCH-1: protocol/machine.ts). Answered only by a cloud runner and called only by platform-api's thread-machines service.
   */
  machine: {
    // (MachineHoldRequest) → MachineHoldAnswer
    HOLD: 'machine:hold',
    // ({ id }) → MachineReleaseAnswer
    RELEASE: 'machine:release',
    // (MachineLoadRequest) → MachineLoad
    LOAD: 'machine:load',
    // MCH-2: (MachineThreadCall) → the answer of the thread's machine to its workspace
    THREAD: 'machine:thread',
    // MCH-2: (MachineHomeCall) → the answer of the workspace to the machine of one of its threads
    HOME: 'machine:home',
  },
  /**
   * The apps behind preview addresses (SHW-1, SHW-2); answered only by a cloud runner and called only by platform-api's
   * previews service. The arguments and answers are in platform-client/internal preview-calls.ts.
   */
  previews: {
    // (PreviewDescribeArgs) → PreviewDescribeResult: which app answers on a port, and whose it is
    DESCRIBE: 'previews:describe',
    // () → PreviewAppsResult: every app that answers now
    APPS: 'previews:apps',
    // (PreviewStartArgs) → PreviewStartResult: starts an app again as it was started before, or says how far it is
    START: 'previews:start',
    // (PreviewCommentArgs) → PreviewCommentResult: what a visitor wrote, for the app's chat
    COMMENT: 'previews:comment',
    // (PreviewLinkArgs) → PreviewLinkResult: the address in the text of the thread's pull request
    LINK: 'previews:link',
  },
  /**
   * The editor in the browser (SHW-6), one for each person; answered only by a cloud runner and called only by platform-api's web-editor service.
   * The arguments and answers are in platform-client/internal web-editor-calls.ts.
   */
  webEditor: {
    // (WebEditorOpenArgs) → WebEditorOpenResult: starts a person's editor, or opens a file in the one that runs
    OPEN: 'webEditor:open',
    // (WebEditorPersonArgs) → WebEditorStatus: how a person's editor is
    STATE: 'webEditor:state',
    // (WebEditorPersonArgs) → WebEditorStatus: ends it
    CLOSE: 'webEditor:close',
  },
  /**
   * The page of a creation that a person publishes (SHW-3); answered only by a cloud runner and called only by platform-api's publications
   * service. The arguments and answers are in platform-client/internal publications.ts.
   */
  publications: {
    // (PublicationsMakeArgs) → PublicationsMakeResult: draws the page of the newest version and looks for keys and personal data in it
    MAKE: 'publications:make',
    // (PublicationsPieceArgs) → PublicationsPieceResult: a piece of what was made
    PIECE: 'publications:piece',
  },
  /**
   * Chats that move here from a person's computer (CLI-5) and to it (CLI-6); answered only by a cloud runner and called only by platform-api's
   * chat-moves service. The arguments and answers are in platform-client/internal chat-moves.ts.
   */
  chatMoves: {
    // (ChatMovesPrepareArgs) → ChatMovesPrepareResult: which commits of the chat's folders the workspace has
    PREPARE: 'chatMoves:prepare',
    // (ChatMovesTakeArgs) → ChatMovesTakeResult: makes the chat, once for each move
    TAKE: 'chatMoves:take',
    // (ChatMovesDropArgs) → ChatMovesDropResult: takes away what a move that did not end has made
    DROP: 'chatMoves:drop',
    // (ChatMovesLookArgs) → ChatMovesLookResult: what a chat of the workspace is, for a computer that wants it
    LOOK: 'chatMoves:look',
    // (ChatMovesGiveArgs) → ChatMovesGiveResult: makes the file of a chat and stores it; answers at once how far that is
    GIVE: 'chatMoves:give',
    // (ChatMovesGoneArgs) → ChatMovesGoneResult: the chat is on the person's computer, and the one here says so
    GONE: 'chatMoves:gone',
  },
  /** Code editor and IDE views beside the chat: see protocol/workbench.ts */
  workbench: {
    READ_TEXT_FILE: 'workbench:readTextFile',
    WRITE_TEXT_FILE: 'workbench:writeTextFile',
    /** Replace the set of files the calling client watches (open editor tabs) */
    WATCH_FILES: 'workbench:watchFiles',
    /** Push to the watching client: absolute paths that changed on disk */
    FILES_CHANGED: 'workbench:filesChanged',
    /** Explorer: one folder's entries, with the ones git ignores marked */
    READ_DIRECTORY: 'workbench:readDirectory',
    /** Explorer: git status of every changed file under a folder, keyed by path relative to it */
    EXPLORER_STATUS: 'workbench:explorerStatus',
    /** Replace the set of folders the calling client watches (the explorer's expanded folders) */
    WATCH_FOLDERS: 'workbench:watchFolders',
    /** Push to the watching client: watched folders whose entries changed on disk */
    FOLDERS_CHANGED: 'workbench:foldersChanged',
    /** Files under a folder for Quick Open (ripgrep `--files`, .gitignore respected, capped) */
    LIST_FILES: 'workbench:listFiles',
    /** Search view: find text in a folder's files (see protocol/workbench-search.ts) */
    SEARCH_TEXT: 'workbench:searchText',
    /** Search view: replace matches in files, or preview what would change */
    REPLACE_TEXT: 'workbench:replaceText',
    /** SHW-7: what could come next at the cursor (see protocol/code-completion.ts) */
    COMPLETE_CODE: 'workbench:completeCode',
  },
  /** Source Control view: see protocol/source-control.ts. Each call takes the session's folder. */
  sourceControl: {
    STATUS: 'sourceControl:status',
    INIT: 'sourceControl:init',
    STAGE: 'sourceControl:stage',
    UNSTAGE: 'sourceControl:unstage',
    DISCARD: 'sourceControl:discard',
    FILE_DIFF: 'sourceControl:fileDiff',
    COMMIT: 'sourceControl:commit',
    BRANCHES: 'sourceControl:branches',
    CREATE_BRANCH: 'sourceControl:createBranch',
    SWITCH_BRANCH: 'sourceControl:switchBranch',
    FETCH: 'sourceControl:fetch',
    PULL: 'sourceControl:pull',
    PUSH: 'sourceControl:push',
    SYNC: 'sourceControl:sync',
    /** Ends the commit, push, pull or change of branch that runs there, with the repository's own checks (#2305) */
    STOP: 'sourceControl:stop',
    /** AI commit message from the staged changes: (sessionId, dir) */
    GENERATE_COMMIT_MESSAGE: 'sourceControl:generateCommitMessage',
  },
  /** Coding mode PR watcher (chat header PR chip): see protocol/pr-watch.ts */
  prWatch: {
    SUBSCRIBE: 'prWatch:subscribe',
    UNSUBSCRIBE: 'prWatch:unsubscribe',
    REFRESH: 'prWatch:refresh',
    /** Card details for one carousel entry: (sessionId, prId) */
    GET_DETAILS: 'prWatch:getDetails',
    /** Pin a PR to the session by URL or number (verifies before persisting) */
    BIND: 'prWatch:bind',
    /** Remove a pinned PR from the session */
    UNBIND: 'prWatch:unbind',
    /** Enable/disable GitHub auto-merge for one of the session's PRs */
    SET_AUTO_MERGE: 'prWatch:setAutoMerge',
    /** Turn auto-fix (the card's Fix toggle) on/off for one of the session's PRs: (sessionId, prId, enabled) */
    SET_AUTO_FIX: 'prWatch:setAutoFix',
    /** Server → client push: (sessionId, PrWatchSessionState) */
    CHANGED: 'prWatch:changed',
  },
  gitbash: {
    CHECK: 'gitbash:check',
    BROWSE: 'gitbash:browse',
    SET_PATH: 'gitbash:setPath',
  },
  browserPane: {
    CREATE: 'browser-pane:create',
    DESTROY: 'browser-pane:destroy',
    CLOSE_SESSION: 'browser-pane:close-session',
    TAKEOVER: 'browser-pane:takeover',
    ANSWER_PAGE_CARD: 'browser-pane:answer-page-card',
    SIGN_IN: 'browser-pane:sign-in',
    DIAGNOSTICS: 'browser-pane:diagnostics',
    CLEAR_DIAGNOSTICS: 'browser-pane:clear-diagnostics',
    STEPS: 'browser-pane:steps',
    OPEN_STEP_ARTIFACT: 'browser-pane:open-step-artifact',
    RECORD: 'browser-pane:record',
    PICK_ELEMENT: 'browser-pane:pick-element',
    CANCEL_PICK: 'browser-pane:cancel-pick',
    ELEMENT_AT: 'browser-pane:element-at',
    /** SHW-5, changes by hand on a page: the element at a path of the list (null: the panel is closed), */
    LOOK_AT_ELEMENT: 'browser-pane:look-at-element',
    /** the list of the changes as it is now, */
    PAGE_EDITS: 'browser-pane:page-edits',
    /** the whole list instead of the one with this number, */
    EDIT_PAGE: 'browser-pane:edit-page',
    /** and the page without them and with them, for the message to the agent. */
    EDIT_PICTURES: 'browser-pane:edit-pictures',
    CAPTURE_FOR_ANNOTATE: 'browser-pane:capture-for-annotate',
    LIST: 'browser-pane:list',
    NAVIGATE: 'browser-pane:navigate',
    GO_BACK: 'browser-pane:go-back',
    GO_FORWARD: 'browser-pane:go-forward',
    RELOAD: 'browser-pane:reload',
    STOP: 'browser-pane:stop',
    FOCUS: 'browser-pane:focus',
    DOCK: 'browser-pane:dock',
    UNDOCK: 'browser-pane:undock',
    SNAPSHOT: 'browser-pane:snapshot',
    CLICK: 'browser-pane:click',
    FILL: 'browser-pane:fill',
    SELECT: 'browser-pane:select',
    SCREENSHOT: 'browser-pane:screenshot',
    EVALUATE: 'browser-pane:evaluate',
    SCROLL: 'browser-pane:scroll',
    LAUNCH: 'browser-empty-state:launch',
    STATE_CHANGED: 'browser-pane:state-changed',
    REMOVED: 'browser-pane:removed',
    INTERACTED: 'browser-pane:interacted',
    // The live view of a cloud browser (RUN-14): the runner serves these; the desktop never sends them
    WATCH: 'browser-pane:watch',
    UNWATCH: 'browser-pane:unwatch',
    FRAME_ACK: 'browser-pane:frame-ack',
    INPUT: 'browser-pane:input',
    SET_VIEW_SIZE: 'browser-pane:set-view-size',
    FRAME: 'browser-pane:frame',
  },
  /** The screen of a cloud workspace for programs that are no web page (MCH-7): the runner serves these; the desktop has none */
  screen: {
    STATE: 'screen:state',
    START: 'screen:start',
    STOP: 'screen:stop',
    TAKEOVER: 'screen:takeover',
    SET_SIZE: 'screen:set-size',
    COPY: 'screen:copy',
    WATCH: 'screen:watch',
    UNWATCH: 'screen:unwatch',
    FRAME_ACK: 'screen:frame-ack',
    INPUT: 'screen:input',
    STATE_CHANGED: 'screen:state-changed',
    /** MCH-2: of the screen of a thread's own machine. A name of its own, or a page would take it for the workspace's */
    THREAD_STATE_CHANGED: 'screen:thread-state-changed',
    FRAME: 'screen:frame',
  },
  /** The phones of a cloud workspace for the apps that it builds (MCH-8): the runner serves these; the desktop has none */
  phone: {
    STATE: 'phone:state',
    START: 'phone:start',
    STOP: 'phone:stop',
    TAKEOVER: 'phone:takeover',
    DO: 'phone:do',
    WATCH: 'phone:watch',
    UNWATCH: 'phone:unwatch',
    FRAME_ACK: 'phone:frame-ack',
    INPUT: 'phone:input',
    STATE_CHANGED: 'phone:state-changed',
    FRAME: 'phone:frame',
  },
  /** Docker and the system packages of a cloud workspace (MCH-5): the runner serves these; the desktop has none */
  containers: {
    STATE: 'containers:state',
    SET_ON: 'containers:set-on',
    RESET: 'containers:reset',
    ADD_PACKAGES: 'containers:add-packages',
    REMOVE_PACKAGES: 'containers:remove-packages',
    RESET_PACKAGES: 'containers:reset-packages',
    STATE_CHANGED: 'containers:state-changed',
  },

  /** Databases beside the workspace (MCH-6, `side-services.ts`). */
  sideServices: {
    STATE: 'side-services:state',
    SET: 'side-services:set',
    EMPTY: 'side-services:empty',
    LOG: 'side-services:log',
    STATE_CHANGED: 'side-services:state-changed',
  },
  /** Cookie import into the built-in browser (issue #74) */
  browserCookies: {
    LIST_SOURCES: 'browser-cookies:list-sources',
    IMPORT: 'browser-cookies:import',
  },
  /** The user's own Chrome as the agent's browser, through the extension (issue #75) */
  chromeBrowser: {
    GET_STATUS: 'chrome-browser:get-status',
    SET_AGENT_BROWSER: 'chrome-browser:set-agent-browser',
    RESET_CODE: 'chrome-browser:reset-code',
    SHOW_EXTENSION_FOLDER: 'chrome-browser:show-extension-folder',
  },
  /** Settings > Browser (BRW-01): its switches, the project's .nexgile/browser.json, test accounts and saved sign-ins */
  browserSettings: {
    GET: 'browser-settings:get',
    SET: 'browser-settings:set',
    CHANGED: 'browser-settings:changed',
    CHECK_BROWSER: 'browser-settings:check-browser',
    GET_PROJECT_FILE: 'browser-settings:get-project-file',
    APPROVE_PROJECT_FILE: 'browser-settings:approve-project-file',
    REVOKE_PROJECT_FILE: 'browser-settings:revoke-project-file',
    CREATE_PROJECT_FILE: 'browser-settings:create-project-file',
    OPEN_PROJECT_FILE: 'browser-settings:open-project-file',
    GET_SAVED_SECRETS: 'browser-settings:get-saved-secrets',
    SET_SECRET: 'browser-settings:set-secret',
    DELETE_SECRET: 'browser-settings:delete-secret',
    LIST_SIGN_INS: 'browser-settings:list-sign-ins',
    FORGET_SIGN_IN: 'browser-settings:forget-sign-in',
    FORGET_ALL_SIGN_INS: 'browser-settings:forget-all-sign-ins',
  },
  /** Recording a workflow in the built-in browser for the agent to repeat (issue #76) */
  browserWorkflow: {
    START: 'browser-workflow:start',
    STOP: 'browser-workflow:stop',
    STATUS: 'browser-workflow:status',
    SAVE: 'browser-workflow:save',
    /** Record test (BRW-09): save the steps as a Playwright journey in the chat's e2e folder */
    SAVE_TEST: 'browser-workflow:save-test',
  },
  /** Integrated terminal: one PTY per session, in the desktop app's main process */
  terminal: {
    /** Open (or reattach to) the session's terminal: (sessionId, { cols, rows }) → TerminalInfo */
    OPEN: 'terminal:open',
    /** Keyboard input: (sessionId, data) */
    WRITE: 'terminal:write',
    /** (sessionId, cols, rows) */
    RESIZE: 'terminal:resize',
    /** Stop the shell and start a fresh one in the same folder: (sessionId, { cols, rows }) → TerminalInfo */
    RESTART: 'terminal:restart',
    /** Stop the shell and forget the terminal: (sessionId) */
    CLOSE: 'terminal:close',
    /** Recent output as plain text, for #terminal context: (terminalId, { maxLines? }) → TerminalOutput | null */
    GET_OUTPUT: 'terminal:getOutput',
    /** A session's terminals, shell first, then dev servers: (sessionId) → TerminalSummary[] */
    LIST: 'terminal:list',
    /** Stop a dev server, keeping its tab and output: (terminalId) → TerminalSummary | null */
    STOP: 'terminal:stop',
    /** Server → client push when a session's terminals change: (sessionId, TerminalSummary[]) */
    LIST_CHANGED: 'terminal:listChanged',
    /** Server → client push: (sessionId, data) */
    DATA: 'terminal:data',
    /** Server → client push: (sessionId, exitCode) */
    EXIT: 'terminal:exit',
  },
  /** Debug logging, and Run and Debug (issue #22): DAP debug sessions in the desktop app's main process (see protocol/debug.ts) */
  debug: {
    /** Renderer debug logging to the main log: (...args) */
    LOG: 'debug:log',
    /** Start a debug session, replacing the key's current one: (key, DebugStartRequest) → DebugSessionState */
    START: 'debug:start',
    /** Stop the key's session: (key) */
    STOP: 'debug:stop',
    /** Stop and start the key's session again with the same configuration: (key) → DebugSessionState | null */
    RESTART: 'debug:restart',
    /** Continue, step or pause: (key, DebugStepCommand) */
    COMMAND: 'debug:command',
    /** Replace a file's breakpoints in the running session: (key, path, DebugSourceBreakpoint[]) → DebugBreakpointResult[] */
    SET_BREAKPOINTS: 'debug:setBreakpoints',
    /** The key's session, if any: (key) → DebugSessionState | null */
    GET_STATE: 'debug:getState',
    /** Scopes of a stack frame: (key, frameId) → DebugScope[] */
    SCOPES: 'debug:scopes',
    /** Children of a scope or variable: (key, variablesReference) → DebugVariable[] */
    VARIABLES: 'debug:variables',
    /** Evaluate an expression (in a frame when stopped): (key, expression, frameId?) → DebugEvaluateResult */
    EVALUATE: 'debug:evaluate',
    /** Launch configurations of a folder's .vscode/launch.json: (root) → DebugLaunchConfigsResult */
    LAUNCH_CONFIGS: 'debug:launchConfigs',
    /** Server → client push: (DebugSessionState) */
    STATE: 'debug:state',
    /** Server → client push: (key, DebugOutput) */
    OUTPUT: 'debug:output',
  },
  /** Language servers (issue #28): LSP servers in the desktop app's main process, per editor folder (see protocol/lsp.ts) */
  lsp: {
    /** The editor opened a file: (LspTextDocument) → LspOpenResult */
    DID_OPEN: 'lsp:didOpen',
    /** An open file was edited: (root, path, version, LspContentChange[]) */
    DID_CHANGE: 'lsp:didChange',
    /** The editor closed a file: (root, path) */
    DID_CLOSE: 'lsp:didClose',
    /** A folder's servers and diagnostics: (root) → LspRootState */
    GET_STATE: 'lsp:getState',
    /** Definition, uses, rename, format or hover of an open file: (LspAskRequest) → LspAnswer */
    ASK: 'lsp:ask',
    /** The editor wrote files, open or not: (root, paths[]) */
    DID_SAVE: 'lsp:didSave',
    /** Server → client push: (LspFileDiagnostics) */
    DIAGNOSTICS: 'lsp:diagnostics',
    /** Server → client push: (LspServerStatus) */
    STATUS: 'lsp:status',
  },
  automations: {
    GET: 'automations:get',
    TEST: 'automations:test',
    SET_ENABLED: 'automations:setEnabled',
    DUPLICATE: 'automations:duplicate',
    DELETE: 'automations:delete',
    GET_HISTORY: 'automations:getHistory',
    GET_LAST_EXECUTED: 'automations:getLastExecuted',
    REPLAY: 'automations:replay',
    /** Add a scheduled task that belongs to a project (issue #78) */
    CREATE_SCHEDULE: 'automations:createSchedule',
    UPDATE_SCHEDULE: 'automations:updateSchedule',
    /** THR-20: Run now: one run of a scheduled task at once (a project's starts a thread while Threads is on). */
    RUN_SCHEDULE_NOW: 'automations:runScheduleNow',
    /** AUT-1: what came in from outside starts runs of tasks (workspaceId, TaskStart[]) → { results: TaskStartResult[] }; the platform alone calls it. */
    START_TASKS: 'automations:startTasks',
    /** AUT-4: scripts of the workspace look at what came in for tasks (workspaceId, TaskCheckRun[]) → { results: TaskCheckSaid[] }; the platform alone calls it. */
    CHECK_STARTS: 'automations:checkStarts',
    CHANGED: 'automations:changed',
    /** AUT-5: what a task may use at most, and what it used (workspaceId, taskId) → TaskLimitsView | null */
    GET_LIMITS: 'automations:getLimits',
    /** AUT-5: (workspaceId, taskId, TaskLimits, the ones the person saw) → TaskLimitsView */
    SET_LIMITS: 'automations:setLimits',
    /** AUT-5: "Raise for today" (workspaceId, taskId, RaisedLimits | null) → TaskLimitsView; null ends it */
    RAISE_LIMITS: 'automations:raiseLimits',
    /** AUT-5: what a task used, or whether it is full, changed (workspaceId, taskId) */
    LIMITS_CHANGED: 'automations:limitsChanged',
  },
  hooks: {
    LIST: 'hooks:list',
    GET: 'hooks:get',
    SAVE: 'hooks:save',
    DELETE: 'hooks:delete',
    SET_ENABLED: 'hooks:setEnabled',
    RUN: 'hooks:run',
    /** Project hook approvals (MSH-15): review, approve, never, revoke */
    GET_TRUST: 'hooks:getTrust',
    APPROVE: 'hooks:approve',
    NEVER: 'hooks:never',
    REVOKE: 'hooks:revoke',
    /** Settings → Hooks (MSH-17): switches, model for prompt hooks, create/open hooks.json */
    SET_SETTINGS: 'hooks:setSettings',
    OPEN_FILE: 'hooks:openFile',
    /** MSH-20: run the hook-file migration again after it failed */
    RETRY_MIGRATION: 'hooks:retryMigration',
    CHANGED: 'hooks:changed',
  },
  resources: {
    EXPORT: 'resources:export',
    IMPORT: 'resources:import',
  },
  review: {
    /** Per-file / per-hunk review of the file changes an agent turn made (#34). */
    GET_TURN: 'review:getTurn',
    APPLY: 'review:apply',
  },
  projects: {
    GET: 'projects:get',
    GET_ONE: 'projects:getOne',
    CREATE: 'projects:create',
    UPDATE: 'projects:update',
    DELETE: 'projects:delete',
    /** Hide a project and pause its scheduled tasks; its folder and sessions are kept (PRJ-04). */
    ARCHIVE: 'projects:archive',
    /** Bring an archived project back and restore its scheduled tasks' on/off state (PRJ-04). */
    UNARCHIVE: 'projects:unarchive',
    LIST_ASSETS: 'projects:listAssets',
    UPLOAD_ASSET: 'projects:uploadAsset',
    DELETE_ASSET: 'projects:deleteAsset',
    ADD_URL: 'projects:addUrl',
    REMOVE_URL: 'projects:removeUrl',
    CHECK_FOLDER: 'projects:checkFolder',
    /** Environment (PRJ-07): variables and commands; secrets one by one (values never come back). */
    SAVE_ENVIRONMENT: 'projects:saveEnvironment',
    SET_SECRET: 'projects:setSecret',
    DELETE_SECRET: 'projects:deleteSecret',
    /** Run / Run setup on the project page (PRJ-07). */
    RUN: 'projects:run',
    RUN_STATUS: 'projects:runStatus',
    STOP_RUN: 'projects:stopRun',
    /** Library (PRJ-05): Context → Files. */
    LIBRARY_LIST: 'projects:libraryList',
    LIBRARY_ADD_FILES: 'projects:libraryAddFiles',
    LIBRARY_ADD_FOLDER: 'projects:libraryAddFolder',
    LIBRARY_REPLACE: 'projects:libraryReplace',
    LIBRARY_REMOVE: 'projects:libraryRemove',
    /** ART-03: Restore an earlier version of a Library file, as a new version. */
    LIBRARY_RESTORE_VERSION: 'projects:libraryRestoreVersion',
    // Usage and cost limit (PRJ-10)
    GET_USAGE: 'projects:getUsage',
    CHANGED: 'projects:changed',
  },
  // Threads in projects (THR-01): the threads.* settings and a project's chat and threads
  threads: {
    GET_SETTINGS: 'threads:getSettings',
    SET_SETTINGS: 'threads:setSettings',
    SETTINGS_CHANGED: 'threads:settingsChanged',
    GET_PROJECT: 'threads:getProject',
    CHANGED: 'threads:changed',
    // THR-02: each project's thread line on the Projects page, and the gh check of New project
    GET_SUMMARIES: 'threads:getSummaries',
    CHECK_GITHUB_CLI: 'threads:checkGitHubCli',
    // THR-03: the person's message to the coordinator, and a project page opening (its first look)
    SEND_MESSAGE: 'threads:sendMessage',
    OPEN_PROJECT: 'threads:openProject',
    /** THR-04: Stop on a thread's card. */
    STOP_THREAD: 'threads:stopThread',
    /** THR-18: the person's Rename, Pin, Color and Snooze on an Overview row. */
    SET_THREAD_MARKS: 'threads:setThreadMarks',
    /** THR-18: a thread opened, or Mark all as read. */
    MARK_READ: 'threads:markRead',
    /** THR-05: Resolve (its worktree goes unless it must stay), Reopen (it comes back), Update from base, and a failed setup's Retry setup / Start anyway. */
    RESOLVE_THREAD: 'threads:resolveThread',
    REOPEN_THREAD: 'threads:reopenThread',
    UPDATE_FROM_BASE: 'threads:updateFromBase',
    RETRY_SETUP: 'threads:retrySetup',
    START_ANYWAY: 'threads:startAnyway',
    // THR-21: Project settings for threads
    UPDATE_PROJECT_SETTINGS: 'threads:updateProjectSettings',
    GET_SETTINGS_INFO: 'threads:getSettingsInfo',
    RESTART_COORDINATOR: 'threads:restartCoordinator',
    /** Stop (or Esc) in the project chat's box: the coordinator's reply stops. */
    STOP_COORDINATOR: 'threads:stopCoordinator',
    /** A file pasted into the project chat's box (a screenshot): saved in the project, attached by its path. */
    SAVE_PASTED_FILE: 'threads:savePastedFile',
    MEASURE_WORKTREES: 'threads:measureWorktrees',
    /** THR-06: Edit / Add on a thread's card: its "Done when" lines. */
    SET_DONE_WHEN: 'threads:setDoneWhen',
    /** THR-08: the person's action on a card: a suggestion's arrow, Start all, a plan's Start, a Decision option, or Dismiss. */
    CARD_ACTION: 'threads:cardAction',
    /** THR-07: the thread pane (steps, Show more, its message box, Profile of this thread) and What went wrong?. */
    GET_THREAD_STEPS: 'threads:getThreadSteps',
    /** THR-12: Rewind to here (Files and conversation, or Conversation only) */
    REWIND_THREAD: 'threads:rewindThread',
    /** THR-12: Undo rewind, until the thread runs again */
    UNDO_REWIND: 'threads:undoRewind',
    /** THR-14: Run / Stop on a thread's card, the apps running, and Open trace on a recording. */
    RUN_APP: 'threads:runApp',
    STOP_APP: 'threads:stopApp',
    GET_APPS: 'threads:getApps',
    OPEN_TRACE: 'threads:openTrace',
    /** THR-14: a recording's animation for its thumbnail on the report card */
    RECORDING_PREVIEW: 'threads:recordingPreview',
    GET_THREAD_STEP: 'threads:getThreadStep',
    SEND_TO_THREAD: 'threads:sendToThread',
    SET_THREAD_PROFILE: 'threads:setThreadProfile',
    /** MCH-2: where a thread that did not start will work, and what became of a note that one on a machine of its own wrote for the memory. */
    SET_THREAD_MACHINE: 'threads:setThreadMachine',
    ANSWER_MEMORY_NOTE: 'threads:answerMemoryNote',
    /** AUT-7: the goal of a workstream that is a number: what the page Goal shows, setting and changing it, what people do with it, and one measurement to try it. */
    GET_GOAL: 'threads:getGoal',
    SET_GOAL: 'threads:setGoal',
    ACT_ON_GOAL: 'threads:actOnGoal',
    TRY_GOAL: 'threads:tryGoal',
    /** #2470: the numbers of the company map that can measure a goal, as the person may ask for them. */
    FIND_GOAL_NUMBERS: 'threads:findGoalNumbers',
    RUN_INSIGHTS: 'threads:runInsights',
    USE_INSIGHTS_CHANGE: 'threads:useInsightsChange',
    REMEMBER_INSIGHTS: 'threads:rememberInsights',
    /** THR-15: a button on a thread's PR card (Resolve conflicts, Fix CI, Address comments, Merge it, Review PR, Create PR). */
    PR_ACTION: 'threads:prAction',
    /** THR-16: a PR card's switch: Tell the thread about failing checks and review comments, or Merge when ready. */
    SET_PR_SWITCH: 'threads:setPrSwitch',
    /** PRQ-10: merge a stack of pull requests from below, stop that, or say how a part goes on whose part below was closed. */
    STACK_ACTION: 'threads:stackAction',
    /** PRQ-8: the lines around the failure of a job that a PR card names. */
    GET_PR_JOB_LOG: 'threads:getPrJobLog',
    /** PRQ-11: what a pull request says, and whether it follows the team's template. */
    GET_PR_TEXT: 'threads:getPrText',
    /** THR-20: Copy wake link of a project's scheduled task. */
    GET_WAKE_LINK: 'threads:getWakeLink',
    /** THR-10: the person's Approve or Deny for a thread at its budget. */
    ANSWER_BUDGET: 'threads:answerBudget',
    /** THR-22: the person's answer to what a thread asks: Approve, Allow for this thread or Deny */
    ANSWER_ASK: 'threads:answerAsk',
    /** THR-13: the person's Allow reading / Allow changes / Deny on a thread's folder request. */
    ANSWER_FOLDER_REQUEST: 'threads:answerFolderRequest',
    // THR-23: Resume (a stopped thread, or Resume all) and which project page a window shows
    RESUME_THREADS: 'threads:resumeThreads',
    SET_VIEWING: 'threads:setViewing',
    /** THR-09: Edit one of the person's messages in the project chat. */
    EDIT_MESSAGE: 'threads:editMessage',
    /** THR-09: Delete one of the person's messages in the project chat. */
    DELETE_MESSAGE: 'threads:deleteMessage',
    /** An emoji reaction from the person on a message in the project chat (added, or taken back). */
    TOGGLE_REACTION: 'threads:toggleReaction',
    /** THR-09: Retry on a coordinator turn that failed. */
    RETRY_COORDINATOR: 'threads:retryCoordinator',
    /** THR-09: a /btw side question about the project. */
    ASK_SIDE_QUESTION: 'threads:askSideQuestion',
    /** THR-09: Stop a side answer. */
    STOP_SIDE_QUESTION: 'threads:stopSideQuestion',
    /** THR-09: the project's earlier side questions. */
    GET_SIDE_QUESTIONS: 'threads:getSideQuestions',
    /** THR-09: Clear the project's side questions. */
    CLEAR_SIDE_QUESTIONS: 'threads:clearSideQuestions',
    /** THR-11: Review changes, Apply to my folder, Move back to my folder, and Move This Chat to a Thread. */
    GET_THREAD_CHANGES: 'threads:getThreadChanges',
    APPLY_TO_FOLDER: 'threads:applyToFolder',
    MOVE_BACK_TO_FOLDER: 'threads:moveBackToFolder',
    GET_MOVE_TARGETS: 'threads:getMoveTargets',
    MOVE_CHAT_TO_THREAD: 'threads:moveChatToThread',
    /** THR-24: Threads: Pause / Resume the project on screen */
    SET_PAUSED: 'threads:setPaused',
    /** THR-24: Threads: Continue This Chat as a Project */
    CONTINUE_CHAT: 'threads:continueChat',
    /** THR-17: Compare side by side: each thread's result, changes and last steps. */
    COMPARE_THREADS: 'threads:compareThreads',
    /** THR-17: Keep this one: the other attempts of its card are resolved, their work saved. */
    KEEP_ATTEMPT: 'threads:keepAttempt',
    /** HND-02: a thread for a work item (Run in cloud from platform-api's handoff service; HND-03 on the desktop). */
    START_WORK_ITEM_THREAD: 'threads:startWorkItemThread',
    /** EVR-1: what a thread waits for now, and one of the answers it suggests (from a message on a phone, by platform-api's push service). */
    GET_WAIT: 'threads:getWait',
    ANSWER_WAIT: 'threads:answerWait',
    /** DOR-1: a thread that somebody starts from outside the app, and a later message for it (platform-api's cowork-doors service). */
    START_OUTSIDE_THREAD: 'threads:startOutsideThread',
    SEND_TO_OUTSIDE_THREAD: 'threads:sendToOutsideThread',
    /** DOR-2: its chat in pages, or the files that it changed. */
    READ_OUTSIDE_THREAD: 'threads:readOutsideThread',
    /** DOR-4: the answer to what it asks to approve, from a chat program (platform-api's cowork-chat service). */
    ANSWER_OUTSIDE_ASK: 'threads:answerOutsideAsk',
    /** AUT-8: a workstream that lives in a channel of a chat program: words, answers and presses from there (platform-api's cowork-doors service). */
    OUTSIDE_WORKSTREAM: 'threads:outsideWorkstream',
  },
  pages: {
    GET: 'pages:get',
    GET_ONE: 'pages:getOne',
    CREATE: 'pages:create',
    UPDATE: 'pages:update',
    DELETE: 'pages:delete',
    GET_CONTENT: 'pages:getContent',
    SET_CONTENT: 'pages:setContent',
    GET_DATA: 'pages:getData',
    LIST_GRANTS: 'pages:listGrants',
    ISSUE_GRANT: 'pages:issueGrant',
    REVOKE_GRANT: 'pages:revokeGrant',
    CREATE_LEASE: 'pages:createLease',
    RELEASE_LEASE: 'pages:releaseLease',
    EXECUTE_ACTION: 'pages:executeAction',
    CANCEL_ACTION: 'pages:cancelAction',
    EXPORT_HTML: 'pages:exportHtml',
    PUBLISH_CLAUDE_ARTIFACT: 'pages:publishClaudeArtifact',
    GET_THUMBNAIL: 'pages:getThumbnail',
    REGENERATE_THUMBNAIL: 'pages:regenerateThumbnail',
    CHANGED: 'pages:changed',
  },
  // Artifacts (ART-08): typed, versioned artifacts of the workspace, one service for every surface
  artifacts: {
    LIST: 'artifacts:list',
    /** A project's artifacts with the threads that made or changed each (ART-25) */
    LIST_FOR_PROJECT: 'artifacts:listForProject',
    THREAD_TITLES: 'artifacts:threadTitles',
    GET: 'artifacts:get',
    GET_VERSION: 'artifacts:getVersion',
    /** ART-68: the page a version of a page artifact shows (an app's built page, an html version's content) */
    GET_PAGE: 'artifacts:getPage',
    /** ART-20: one of a version's render check pictures, as a data: URL */
    CHECK_PICTURE: 'artifacts:checkPicture',
    /** Runs the render check on a version the person wrote (theirs are not checked on save) */
    RUN_CHECK: 'artifacts:runCheck',
    LIST_VERSIONS: 'artifacts:listVersions',
    CREATE: 'artifacts:create',
    UPDATE: 'artifacts:update',
    RESTORE_VERSION: 'artifacts:restoreVersion',
    // ART-49: Ask to change a selected part: sent to the owning chat or thread, edits held to the part
    ASK_TO_CHANGE: 'artifacts:askToChange',
    // ART-40: the person's comments, sent to whoever may change the artifact, and watching it
    ADD_COMMENT: 'artifacts:addComment',
    SEND_COMMENTS: 'artifacts:sendComments',
    DELETE_COMMENT: 'artifacts:deleteComment',
    SET_WATCHED: 'artifacts:setWatched',
    /** ART-45: a page's call to one of its capabilities (window.nexgile), checked and run here */
    CAPABILITY_CALL: 'artifacts:capabilityCall',
    /** ART-45: the person's Allow, Don't allow or Reset for one capability of one artifact */
    SET_CAPABILITY_GRANT: 'artifacts:setCapabilityGrant',
    /** ART-37: the policy in force (the person's switches, the organisation's values over them) */
    GET_POLICY: 'artifacts:getPolicy',
    /** ART-37: the person's switches in Settings → Artifacts; a key the organisation set is refused */
    SET_SETTINGS: 'artifacts:setSettings',
    RENAME: 'artifacts:rename',
    PIN: 'artifacts:pin',
    DUPLICATE: 'artifacts:duplicate',
    DELETE: 'artifacts:delete',
    /** The person's unsaved edits (ART-39): a draft, not a version */
    GET_DRAFT: 'artifacts:getDraft',
    SAVE_DRAFT: 'artifacts:saveDraft',
    DISCARD_DRAFT: 'artifacts:discardDraft',
    /** Three-way merge of the draft with the version the agent saved meanwhile */
    MERGE_DRAFT: 'artifacts:mergeDraft',
    /** A sheet artifact's version as an Excel workbook, built by the bundled xlsx tool (ART-43) */
    EXPORT_XLSX: 'artifacts:exportXlsx',
    /** ART-36: export to a format, handed back or into the project's Library or a folder */
    EXPORT: 'artifacts:export',
    /** ART-36: what Copy puts on the clipboard, after the secret check */
    COPY: 'artifacts:copy',
    /** Save as artifact on a .docx, .pptx or .xlsx file (ART-44): doc, slides or sheet, best effort */
    IMPORT_OFFICE_FILE: 'artifacts:importOfficeFile',
    /** ART-41: Send a copy, a `.nexgile-artifact` file of one version for the renderer to save */
    SHARE: 'artifacts:share',
    /** ART-41: open a shared artifact file (a path, or a dropped file's bytes): Shared with you, or a newer version */
    IMPORT_SHARED: 'artifacts:importShared',
    /** ART-41: File → Open Shared Artifact…: the open dialog, then each chosen file opened */
    OPEN_SHARED_FILE: 'artifacts:openSharedFile',
    /** ART-41: Publish to Claude for html, doc, svg, mermaid, slides and data */
    PUBLISH_CLAUDE: 'artifacts:publishClaude',
    /** Save as artifact on a chat answer or inline block (ART-31): the first save makes it, a save again its next version */
    SAVE_FROM_CHAT: 'artifacts:saveFromChat',
    /** Push to every window of the workspace: { id, version, change } after each write */
    CHANGED: 'artifacts:changed',
    /** The gallery thumbnail of the current version, light and dark (ART-28); null until captured */
    GET_THUMBNAIL: 'artifacts:getThumbnail',
    /** A data artifact's data store as `write_artifact_data` left it (its snapshot); null when nothing was written (ART-34) */
    GET_DATA: 'artifacts:getData',
    /** Push to every window of the workspace: { id, version } once a new thumbnail is written (ART-28) */
    THUMBNAIL_CHANGED: 'artifacts:thumbnailChanged',
  },
  // OpenTelemetry export of agent activity (#80)
  /** Managed settings an organization sets with MDM / Group Policy / a policy file (issue #79) */
  managedSettings: {
    GET: 'managedSettings:get',
    REFRESH: 'managedSettings:refresh',
    CHANGED: 'managedSettings:changed',
  },
  telemetry: {
    GET_OTEL_SETTINGS: 'telemetry:getOtelSettings',
    SET_OTEL_SETTINGS: 'telemetry:setOtelSettings',
    GET_OTEL_STATUS: 'telemetry:getOtelStatus',
    SEND_OTEL_TEST: 'telemetry:sendOtelTest',
  },
  // Design systems for artifacts (ART-32, #265): Settings → Artifacts → Design system
  designSystem: {
    GET: 'designSystem:get',
    SAVE_AS_DEFAULT: 'designSystem:saveAsDefault',
    EDIT: 'designSystem:edit',
  },
  // Office add-ins for Excel and PowerPoint (#71)
  office: {
    GET_STATE: 'office:getState',
    SET_SETTINGS: 'office:setSettings',
    NEW_PAIRING_CODE: 'office:newPairingCode',
    TRUST_CERTIFICATE: 'office:trustCertificate',
    INSTALL_ADDINS: 'office:installAddins',
    SHOW_MANIFEST: 'office:showManifest',
    DISCONNECT_DOCUMENT: 'office:disconnectDocument',
    REVOKE_ALL: 'office:revokeAll',
  },
  // Audit export of sessions and tool calls (#81)
  audit: {
    EXPORT: 'audit:export',
    VERIFY: 'audit:verify',
  },
  /** In-app feedback (issue #89), local only */
  feedback: {
    SUBMIT: 'feedback:submit',
    GET_STATUS: 'feedback:getStatus',
  },
  // Optional Nexgile account sign-in, used for licensing only (#82)
  account: {
    GET_STATUS: 'account:getStatus',
    START_SIGN_IN: 'account:startSignIn',
    CANCEL_SIGN_IN: 'account:cancelSignIn',
    SIGN_OUT: 'account:signOut',
    CHECK_LICENSE: 'account:checkLicense',
  },
  /**
   * Nexgile Cloud on this computer (HND-03, #435): Settings → Account → Nexgile Cloud. The cloud account (one consent
   * page for `/api` and `/mcp`) and each workspace's `nexgile-specs` source. Local only: the desktop signs in through
   * its browser and keeps the tokens in its credential store.
   */
  cloudSpecs: {
    GET_STATUS: 'cloudSpecs:getStatus',
    SIGN_IN: 'cloudSpecs:signIn',
    CANCEL_SIGN_IN: 'cloudSpecs:cancelSignIn',
    SIGN_OUT: 'cloudSpecs:signOut',
    SIGN_OUT_ACCOUNT: 'cloudSpecs:signOutAccount',
    SET_ADDRESS: 'cloudSpecs:setAddress',
    /** Push: a workspace's cloud status changed (signed in or out, or the account was refused) */
    CHANGED: 'cloudSpecs:changed',
  },
  /** What a chat knows of Specs by itself (CWK-1: shared `specs/cowork-specs.ts`), for whoever asks */
  coworkSpecs: {
    /** (workspaceId, sessionId | null) → CoworkSpecs */
    GET_STATUS: 'coworkSpecs:getStatus',
    /** The workspace's own switch: (workspaceId, on, sessionId | null) → CoworkSpecs */
    SET_ENABLED: 'coworkSpecs:setEnabled',
    /** Items and spec documents for the message box's "@": (workspaceId, sessionId | null, words) → CoworkSpecsFound[] */
    FIND: 'coworkSpecs:find',
    /** Push: ask again */
    CHANGED: 'coworkSpecs:changed',
  },
  /**
   * The computer's Nexgile Cloud account beyond Specs (HND-05, #470): the cloud workspaces the signed-in person may
   * open from the desktop, and the gateway tokens of the connections to them. Local only: the account, its tokens and
   * the `/api` calls stay on this computer.
   */
  cloudAccount: {
    LIST_WORKSPACES: 'cloudAccount:listWorkspaces',
    /** ({ again }?) → CloudAccountSignInResult: the account's own sign-in at the address in force (the Open a cloud workspace step). `again`: once more, for what the one of before did not ask for */
    SIGN_IN: 'cloudAccount:signIn',
    /** The account's sign-in with a code that the person types in a browser, on this computer or on another one (CLI-1) */
    SIGN_IN_WITH_CODE: 'cloudAccount:signInWithCode',
    /** How that sign-in stands; answers when it ends, or after a while */
    WAIT_FOR_CODE: 'cloudAccount:waitForCode',
    /** A ticket for SSH into a cloud workspace, or for one of its ports, as the person who is signed in (CLI-4) */
    OPEN_TUNNEL: 'cloudAccount:openTunnel',
    /** (OwnMapCall) → OwnMapAnswers: the company map for the chats of this computer (USE-2), asked with its sign-in; an answer stays in the memory of the app */
    COMPANY_MAP: 'cloudAccount:companyMap',
    /** Adds a cloud workspace to this computer's workspace list (a local entry with `cloud`) */
    ADD_WORKSPACE: 'cloudAccount:addWorkspace',
    /** A gateway token for the routed client, asked on every connect to a cloud workspace (never kept) */
    GET_GATEWAY_TOKEN: 'cloudAccount:getGatewayToken',
  },
  /**
   * Bring your setup (CLI-9: shared `setup-import/types.ts`): files of other tools, looked at and taken over. `home` is a home folder that was sent (a cloud
   * workspace has none of yours); `keys` are the desktop app's shortcuts.
   */
  setupImport: {
    /** (workspaceId, workingDirectory?, home?: SetupHome, keys?: SetupKeys) → SetupLook. Writes, runs and opens nothing. */
    LOOK: 'setupImport:look',
    /** (workspaceId, workingDirectory, SetupChoice[], home?, keys?) → SetupTakeResult. What it needs follows from the kinds of the choices. */
    TAKE: 'setupImport:take',
    /** (workspaceId, workingDirectory, id, values) → SetupWaitingSource[]: the keys of a source that was taken over */
    SET_KEYS: 'setupImport:setKeys',
    /** (workspaceId, workingDirectory, id, print) → SetupSwitchedOff[]: the commands of a command or a skill may run, as they were read */
    LET_RUN: 'setupImport:letRun',
    /** (repository?: name) → SetupHome: the home folder of this computer, without keys. Local only. */
    COLLECT_HOME: 'setupImport:collectHome',
  },
  /**
   * A chat of this computer goes on in a cloud workspace (CLI-5: shared `chat-moves/to-cloud.ts`). Local only: the folder,
   * its Git and the cloud account are on this computer.
   */
  chatToCloud: {
    /** () → MoveOverview: whether it is offered, and the moves that are under way */
    GET_OVERVIEW: 'chatToCloud:getOverview',
    /** (workspaceId, sessionId) → MoveLook | { problem }: what goes along, without sending anything */
    LOOK: 'chatToCloud:look',
    /** (workspaceId, sessionId) → MoveTargets: the workspaces it can go to */
    GET_TARGETS: 'chatToCloud:getTargets',
    /** (MoveRequest) → MoveUnderWay */
    SEND: 'chatToCloud:send',
    /** (id) → MoveUnderWay | null: tries again where it stopped */
    GO_ON: 'chatToCloud:goOn',
    /** (id) → MoveUnderWay | null: null when nothing of it is left; otherwise the chat is there already */
    STOP: 'chatToCloud:stop',
    /** Push: the overview */
    CHANGED: 'chatToCloud:changed',
  },
  /**
   * Folders of this computer that the person's own chats in the cloud may use (CLI-7: shared `local-folders`). All local only: the folders, the
   * questions and Stop belong to this computer, in whichever window it asks.
   */
  localFolders: {
    /** () → LocalFoldersState */
    GET_STATE: 'localFolders:getState',
    /** () → FolderCall[]: all that is kept of what chats did, the newest first. The state holds only the newest */
    GET_CALLS: 'localFolders:getCalls',
    /** () → FolderPlaces: the organisations it can be allowed for, and how far each one goes */
    GET_PLACES: 'localFolders:getPlaces',
    /** (path) → { real } | { why }: whether a folder can be picked */
    LOOK: 'localFolders:look',
    /** (ShareFoldersRequest) → ShareFoldersResult */
    SHARE: 'localFolders:share',
    /** () → void: at once */
    STOP: 'localFolders:stop',
    /** (question's id, 'yes' | 'no') → void */
    ANSWER: 'localFolders:answer',
    /** Push: the state */
    CHANGED: 'localFolders:changed',
  },
  /**
   * One list of all chats and threads of a person (CLI-8: shared `all-work/types.ts`). ANSWER and TELL are on the runner of a workspace, for
   * platform-api's all-work service. The others are local only, also in a window of a cloud workspace: they join what this computer has with what the
   * workspaces of its cloud account have.
   */
  allWork: {
    /** (AllWorkRunnerAnswer) → AllWorkAnswerResult */
    ANSWER: 'allWork:answer',
    /** (AllWorkRunnerTell) → AllWorkTellResult (EVR-4) */
    TELL: 'allWork:tell',
    /** (isOpen) → WorkList: `isOpen` keeps it as fresh as a page needs it, for a minute */
    LIST: 'allWork:list',
    /** (words) → FoundWork: in the cloud, also what is too old for the list */
    FIND: 'allWork:find',
    /** (key, askId, WorkAnswer) → WorkReply */
    REPLY: 'allWork:reply',
    /** () → void: asks every organisation again now */
    AGAIN: 'allWork:again',
    /** Push: a WorkChange */
    CHANGED: 'allWork:changed',
  },
  /** One chat of a cloud workspace, shared alone (SHW-4: `internal/shared-chats.ts` of the platform client). On the runner, for platform-api only. */
  sharedChats: {
    /** () → void: what is shared has changed */
    FOLLOW: 'sharedChats:follow',
    /** (SharedChatAskedLook) → SharedChatLooked */
    LOOK: 'sharedChats:look',
    /** (SharedChatWords) → SharedChatTaken; only for the chat that the token names (`one-chat.ts`) */
    SAY: 'sharedChats:say',
    /** (SharedChatRunnerAnswer) → SharedChatAnswerResult; the same */
    ANSWER: 'sharedChats:answer',
  },
  /** The program for the terminal (CLI-1) at the engine of this computer, which may be the desktop app's. Local only. */
  terminalProgram: {
    /** (sessionId, env, { endsWithClient?, answerReader? }) → boolean: the environment of the shell that the chat is used from, for the commands of its agent; whether it stops when this client is gone; who reads its last message where that is printed (`nexgile -p`) */
    SHELL: 'terminalProgram:shell',
    /** (isStopping) → HandOverAnswer: the desktop app opens, and the terminal's engine makes room for it */
    HAND_OVER: 'terminalProgram:handOver',
    /** (workspaceId, folder) → FolderParts: the hooks and the MCP servers that files of this folder bring, and which of them a person allowed */
    FOLDER_PARTS: 'terminalProgram:folderParts',
    /** (CloudThreadsCall) → CloudThreadsAnswer: threads in the cloud (CLI-2) with this computer's sign-in there, whose tokens stay in the engine */
    CLOUD_THREADS: 'terminalProgram:cloudThreads',
    /** (CloudMapCall) → CloudMapAnswer: a question to the company map (USE-2) with this computer's sign-in at Nexgile Cloud; the token stays in the engine, and nothing of the answer is kept */
    CLOUD_MAP: 'terminalProgram:cloudMap',
  },
  /**
   * A chat of a cloud workspace comes to this computer (CLI-6: shared `chat-moves/to-computer.ts`). Local only, also in a window of a cloud
   * workspace: the folders, their Git and the cloud account are on this computer.
   */
  chatToComputer: {
    /** () → ToComputerOverview: the organisations that offer it, and the chats that are on their way */
    GET_OVERVIEW: 'chatToComputer:getOverview',
    /** (CloudChat) → ToComputerAnswer: what would come and where it can go on, without bringing anything */
    LOOK: 'chatToComputer:look',
    /** (CloudChat, folder) → FolderAnswer: what another folder of this computer is to it */
    FOLDER: 'chatToComputer:folder',
    /** (BringRequest) → ComingChat */
    BRING: 'chatToComputer:bring',
    /** (id) → ComingChat | null: tries again where it stopped */
    GO_ON: 'chatToComputer:goOn',
    /** (id) → ComingChat | null: the agent does not end its step first, it stops now */
    STOP_STEP: 'chatToComputer:stopStep',
    /** (id) → ComingChat | null: null when nothing of it is left; otherwise the chat is here already */
    STOP: 'chatToComputer:stop',
    /** Push: the overview */
    CHANGED: 'chatToComputer:changed',
  },
  /**
   * The desktop's Work items (HND-03, #435): the signed-in person's items from Nexgile Cloud through the workspace's
   * `nexgile-specs` source, and runs of them on this computer. Local only: the web app has its own work item pages.
   */
  workItems: {
    LIST: 'workItems:list',
    GET: 'workItems:get',
    SET_STATUS: 'workItems:setStatus',
    START_THREAD: 'workItems:startThread',
    START_SPEC_TASK: 'workItems:startSpecTask',
    LOCAL_TARGETS: 'workItems:localTargets',
    /** Send again what waits for an item: its outbox entries and a comment shown as Not sent */
    RETRY: 'workItems:retry',
    /** Push: an item changed (its key), or the list (null) */
    CHANGED: 'workItems:changed',
  },
  /**
   * The cloud workspace's connected repositories (RUN-03): their checkouts and the sync, and whether each
   * checkout is trusted (RUN-05); its AI provider policy (RUN-11); its egress check and source list (WEB-16). Only the cloud runner answers them; the
   * desktop has no cloud workspace.
   */
  cloudWorkspace: {
    GET_STATUS: 'cloud-workspace:get-status',
    SYNC_REPOSITORIES: 'cloud-workspace:sync-repositories',
    /** Push: the status after a repository's state changed */
    STATUS_CHANGED: 'cloud-workspace:status-changed',
    /** What trusting a checkout would load, who trusted it and what changed since (RUN-05) */
    GET_TRUST_SUMMARY: 'cloud-workspace:get-trust-summary',
    /** Trust a checkout at the commit the caller reviewed (RUN-05) */
    TRUST_REPOSITORY: 'cloud-workspace:trust-repository',
    /** Stop trusting a checkout; its projects' threads pause (RUN-05) */
    UNTRUST_REPOSITORY: 'cloud-workspace:untrust-repository',
    /** What the provider setup may offer now: the sign-ins switched on, and WEB-17's organisation settings (RUN-11) */
    GET_PROVIDER_POLICY: 'cloud-workspace:get-provider-policy',
    /** Which of a source's hosts the workspace's egress allow-list lets through (WEB-16), as RUN-09's gateway decides */
    CHECK_EGRESS: 'cloud-workspace:check-egress',
    /** The workspace's sources by slug, name, type and state, never their URLs or credentials (WEB-16, for SAG-04) */
    LIST_SOURCES: 'cloud-workspace:list-sources',
  },
  /**
   * Drawn files the cloud runner makes for a client (RUN-15). Only the cloud runner answers them: the
   * desktop prints and draws in its own windows.
   */
  export: {
    /** (html, { cssPageSize? }) → { base64, bytes }: a person's own HTML document printed to PDF in a sealed page (WEB-09's "Save as PDF") */
    PRINT_HTML_TO_PDF: 'export:printHtmlToPdf',
  },
} as const

// IPC_CHANNELS compat alias removed — all consumers now use RPC_CHANNELS

/**
 * Flatten all channel string values from the nested RPC_CHANNELS object.
 * Used by the exhaustive routing test to ensure every channel is classified.
 */
export function getAllChannelValues(): string[] {
  const values: string[] = []
  for (const namespace of Object.values(RPC_CHANNELS)) {
    for (const channel of Object.values(namespace)) {
      values.push(channel)
    }
  }
  return values
}

/**
 * How long a request may wait on a person answering a native dialog (a file picker, a save
 * dialog, a confirmation). Nobody should lose their choice because they took a minute to find
 * the file: the 30 s request timeout used to fail "Verify a file…" while the picker was still open.
 */
export const USER_DIALOG_TIMEOUT_MS = 60 * 60_000

/** How long a connection test waits for the provider: the onboarding/edit form's (settings:testLlmConnectionSetup) and a saved connection's */
export const SETUP_CONNECTION_TEST_TIMEOUT_MS = 45_000

/**
 * How long `file:importTransfer` and `file:exportTransfer` may take (WEB-14): the runner moves the file in 5 MiB
 * parts, two transfers at a time with up to eight waiting, so a 2 GiB file, or one behind others, outlasts the default
 * request and handler timeouts. A part that stalls ends the transfer sooner (each part request has its own timeout).
 */
export const FILE_TRANSFER_TIMEOUT_MS = 30 * 60_000

/** How long a request may wait for one answer of a model, which itself stops after two minutes. */
const MODEL_ANSWER_TIMEOUT_MS = 130_000

/** How long a request may wait for a worktree of a large repository. */
const WORKTREE_TIMEOUT_MS = 390_000

/** A Git command that runs the repository's own checks (#2305) is ended after 15 minutes (`HOOKS_TIMEOUT_MS`), and the person is told which check it was. */
const REPOSITORY_CHECKS_TIMEOUT_MS = 16 * 60_000

/** What a workspace and the machine of a thread ask each other (MCH-2): longer than the longest wait that the platform lets them name. */
const THREAD_LINE_TIMEOUT_MS = 6 * 60_000

/**
 * Channels whose work can outlast the client's default request timeout (REQUEST_TIMEOUT_MS) and
 * the server's handler timeout: network git commands and commit hooks run up to their own
 * server-side limits, an AI commit message waits for the model, and the dialog channels wait for
 * the person ({@link USER_DIALOG_TIMEOUT_MS}).
 */
export const SLOW_CHANNEL_TIMEOUTS_MS: Readonly<Record<string, number>> = {
  // MCH-2: whoever asks says how long they wait for the answer
  [RPC_CHANNELS.machine.THREAD]: THREAD_LINE_TIMEOUT_MS,
  [RPC_CHANNELS.machine.HOME]: THREAD_LINE_TIMEOUT_MS,
  [RPC_CHANNELS.dialog.OPEN_FOLDER]: USER_DIALOG_TIMEOUT_MS,
  [RPC_CHANNELS.dialog.SAVE_TEXT_FILE]: USER_DIALOG_TIMEOUT_MS,
  [RPC_CHANNELS.dialog.SAVE_PDF_FILE]: USER_DIALOG_TIMEOUT_MS,
  [RPC_CHANNELS.file.OPEN_DIALOG]: USER_DIALOG_TIMEOUT_MS,
  [RPC_CHANNELS.gitbash.BROWSE]: USER_DIALOG_TIMEOUT_MS,
  [RPC_CHANNELS.auth.SHOW_LOGOUT_CONFIRMATION]: USER_DIALOG_TIMEOUT_MS,
  [RPC_CHANNELS.auth.SHOW_DELETE_SESSION_CONFIRMATION]: USER_DIALOG_TIMEOUT_MS,
  [RPC_CHANNELS.audit.EXPORT]: USER_DIALOG_TIMEOUT_MS,
  [RPC_CHANNELS.modes.IMPORT]: USER_DIALOG_TIMEOUT_MS,
  [RPC_CHANNELS.audit.VERIFY]: USER_DIALOG_TIMEOUT_MS,
  [RPC_CHANNELS.vscodeImport.CHOOSE_FOLDER]: USER_DIALOG_TIMEOUT_MS,
  [RPC_CHANNELS.extensions.INSTALL_VSIX]: USER_DIALOG_TIMEOUT_MS,
  // The request must outlast the test itself, so the test's own error reaches onboarding rather
  // than a bare request timeout (QA 2026-11-10 item 13).
  [RPC_CHANNELS.settings.TEST_LLM_CONNECTION_SETUP]: SETUP_CONNECTION_TEST_TIMEOUT_MS + 30_000,
  [RPC_CHANNELS.llmConnections.TEST]: SETUP_CONNECTION_TEST_TIMEOUT_MS + 30_000,
  [RPC_CHANNELS.file.IMPORT_TRANSFER]: FILE_TRANSFER_TIMEOUT_MS,
  [RPC_CHANNELS.file.EXPORT_TRANSFER]: FILE_TRANSFER_TIMEOUT_MS,
  [RPC_CHANNELS.file.EXPORT_FOLDER]: FILE_TRANSFER_TIMEOUT_MS,
  [RPC_CHANNELS.sourceControl.FETCH]: 190_000,
  [RPC_CHANNELS.sourceControl.PULL]: REPOSITORY_CHECKS_TIMEOUT_MS,
  [RPC_CHANNELS.sourceControl.PUSH]: REPOSITORY_CHECKS_TIMEOUT_MS,
  [RPC_CHANNELS.sourceControl.SYNC]: 2 * REPOSITORY_CHECKS_TIMEOUT_MS,
  [RPC_CHANNELS.sourceControl.COMMIT]: REPOSITORY_CHECKS_TIMEOUT_MS,
  [RPC_CHANNELS.sourceControl.CREATE_BRANCH]: REPOSITORY_CHECKS_TIMEOUT_MS,
  [RPC_CHANNELS.sourceControl.STAGE]: 70_000,
  [RPC_CHANNELS.sourceControl.UNSTAGE]: 70_000,
  [RPC_CHANNELS.sourceControl.DISCARD]: 70_000,
  [RPC_CHANNELS.sourceControl.SWITCH_BRANCH]: REPOSITORY_CHECKS_TIMEOUT_MS,
  [RPC_CHANNELS.sourceControl.GENERATE_COMMIT_MESSAGE]: 120_000,
  // A print waits its turn among the runner's render checks and exports, then has 20 s (RUN-15)
  [RPC_CHANNELS.export.PRINT_HTML_TO_PDF]: 120_000,
  // CLI-2: a call that waits for a change of a thread, or gets all that it changed
  [RPC_CHANNELS.terminalProgram.CLOUD_THREADS]: 170_000,
  // USE-2: the platform gives a question two and a half minutes
  [RPC_CHANNELS.terminalProgram.CLOUD_MAP]: 170_000,
  // The same from a card in a chat, which sends a question again after a line that broke
  [RPC_CHANNELS.cloudAccount.COMPANY_MAP]: 380_000,
  // A page's button may run a script, which gets a minute
  [RPC_CHANNELS.pages.EXECUTE_ACTION]: 75_000,
  // The first `#codebase` of a large folder waits until its index is built: half a minute for 20,000 files
  [RPC_CHANNELS.chatContext.RESOLVE]: 120_000,
  // An answer of a model, up to the time the work itself allows it
  [RPC_CHANNELS.threads.RUN_INSIGHTS]: 310_000,
  [RPC_CHANNELS.threads.ASK_SIDE_QUESTION]: MODEL_ANSWER_TIMEOUT_MS,
  [RPC_CHANNELS.sessions.RUN_UTILITY_COMPLETION]: MODEL_ANSWER_TIMEOUT_MS,
  // A worktree of a large repository: its branch is fetched (60 s), then its files are written, moved or removed (5 min)
  [RPC_CHANNELS.threads.RESOLVE_THREAD]: WORKTREE_TIMEOUT_MS,
  [RPC_CHANNELS.threads.REOPEN_THREAD]: WORKTREE_TIMEOUT_MS,
  [RPC_CHANNELS.threads.UPDATE_FROM_BASE]: WORKTREE_TIMEOUT_MS,
  [RPC_CHANNELS.threads.GET_THREAD_CHANGES]: WORKTREE_TIMEOUT_MS,
  [RPC_CHANNELS.threads.APPLY_TO_FOLDER]: WORKTREE_TIMEOUT_MS,
  [RPC_CHANNELS.threads.MOVE_BACK_TO_FOLDER]: WORKTREE_TIMEOUT_MS,
  [RPC_CHANNELS.threads.MOVE_CHAT_TO_THREAD]: WORKTREE_TIMEOUT_MS,
  [RPC_CHANNELS.threads.REWIND_THREAD]: WORKTREE_TIMEOUT_MS,
  [RPC_CHANNELS.threads.UNDO_REWIND]: WORKTREE_TIMEOUT_MS,
  [RPC_CHANNELS.threads.KEEP_ATTEMPT]: WORKTREE_TIMEOUT_MS,
  // It lays the repository out, runs the setup command and measures once, which may take 10 min
  [RPC_CHANNELS.threads.TRY_GOAL]: 11 * 60_000,
  // It clones a repository that is not on the machine yet (10 min)
  [RPC_CHANNELS.git.CREATE_WORKTREE]: 12 * 60_000,
}

/** The chat commands (`sessions:command`) that wait for a model's answer; every other one keeps the default. */
const MODEL_SESSION_COMMANDS: ReadonlySet<string> = new Set([
  'continueInNewSession', 'editorCommand', 'planPreviewEdit', 'refreshTitle', 'skillProposalAction',
])

/** How long a request on `channel` may take: `defaultMs`, or the longer time its work needs. The client and the server ask the same. */
export function requestTimeoutMs(channel: string, args: readonly unknown[] | undefined, defaultMs: number): number {
  const command = channel === RPC_CHANNELS.sessions.COMMAND ? (args?.[1] as { type?: unknown } | null | undefined)?.type : undefined
  const model = typeof command === 'string' && MODEL_SESSION_COMMANDS.has(command) ? MODEL_ANSWER_TIMEOUT_MS : 0
  return Math.max(defaultMs, SLOW_CHANNEL_TIMEOUTS_MS[channel] ?? 0, model)
}
