/**
 * Exhaustive channel routing table for hybrid local/remote transport.
 *
 * Every RPC channel must belong to exactly one of two sets:
 * - LOCAL_ONLY: Always runs on the local Electron server, never proxied.
 * - REMOTE_ELIGIBLE: Runs on whichever server owns the workspace.
 *
 * An exhaustiveness test ensures new channels fail CI until classified.
 */

import { RPC_CHANNELS } from './channels'

// ---------------------------------------------------------------------------
// LOCAL_ONLY — fundamentally requires local OS / Electron
// ---------------------------------------------------------------------------

export const LOCAL_ONLY_CHANNELS = new Set<string>([
  // workspaces — local workspace CRUD (workspace list is local config)
  RPC_CHANNELS.workspaces.GET,
  RPC_CHANNELS.workspaces.CREATE,
  RPC_CHANNELS.workspaces.CHECK_SLUG,

  // trust — trusted folders on this machine (issue #15); in a desktop cloud workspace the runner's (HND-05 routing rule 1)
  RPC_CHANNELS.trust.LIST,
  RPC_CHANNELS.trust.ADD,
  RPC_CHANNELS.trust.REMOVE,
  RPC_CHANNELS.trust.CHECK,
  RPC_CHANNELS.trust.REFUSAL,
  RPC_CHANNELS.trust.CHANGED,

  // background — tray icon, launch at login, background schedules (local OS)
  RPC_CHANNELS.background.GET_SETTINGS,
  RPC_CHANNELS.background.SET_SETTINGS,

  // window — Electron window management
  RPC_CHANNELS.window.GET_WORKSPACE,
  RPC_CHANNELS.window.GET_MODE,
  RPC_CHANNELS.window.OPEN_WORKSPACE,
  RPC_CHANNELS.window.OPEN_SESSION_IN_NEW_WINDOW,
  RPC_CHANNELS.window.OPEN_ARTIFACT_IN_BROWSER,
  RPC_CHANNELS.window.SHOW_IN_MAIN_WINDOW,
  RPC_CHANNELS.window.SWITCH_WORKSPACE,
  RPC_CHANNELS.window.CLOSE,
  RPC_CHANNELS.window.CLOSE_REQUESTED,
  RPC_CHANNELS.window.CONFIRM_CLOSE,
  RPC_CHANNELS.window.CANCEL_CLOSE,
  RPC_CHANNELS.window.SET_TRAFFIC_LIGHTS,
  RPC_CHANNELS.window.FOCUS_STATE,
  RPC_CHANNELS.window.GET_FOCUS_STATE,

  // file — native file dialog
  RPC_CHANNELS.file.OPEN_DIALOG,
  // file — draft hydration for user-attached paths. Paths in drafts.json were captured
  // via webUtils.getPathForFile in the renderer, so they point at the user's local machine
  // — even when the workspace itself lives on a remote server. Routing this REMOTE_ELIGIBLE
  // would send the local path to a remote filesystem that can't resolve it.
  RPC_CHANNELS.file.READ_USER_ATTACHMENT,

  // dialog — native folder dialog, and saving a file on this machine
  RPC_CHANNELS.dialog.OPEN_FOLDER,
  RPC_CHANNELS.dialog.SAVE_TEXT_FILE,
  RPC_CHANNELS.dialog.SAVE_PDF_FILE,

  // auth — local auth state + native dialogs
  RPC_CHANNELS.auth.LOGOUT,
  RPC_CHANNELS.auth.SHOW_LOGOUT_CONFIRMATION,
  RPC_CHANNELS.auth.SHOW_DELETE_SESSION_CONFIRMATION,

  // shell — local OS shell (openFile/showInFolder guarded for remote)
  RPC_CHANNELS.shell.OPEN_URL,
  RPC_CHANNELS.shell.OPEN_FILE,
  RPC_CHANNELS.shell.SHOW_IN_FOLDER,

  // skills — local filesystem actions (guarded for remote)
  RPC_CHANNELS.skills.OPEN_EDITOR,
  RPC_CHANNELS.skills.OPEN_FINDER,
  // skills — Publish to organisation: this computer's skill folder, sent with this computer's cloud account (SAG-03)
  RPC_CHANNELS.skills.PUBLISH_TO_LIBRARY,
  // skills — Install for me: this computer's cloud account installs a library skill for the person (SAG-03)
  RPC_CHANNELS.skills.LIBRARY_CATALOG,
  RPC_CHANNELS.skills.LIBRARY_INSTALL_FOR_ME,

  // plugins — reveal folder in the local OS (guarded for remote)
  RPC_CHANNELS.plugins.OPEN_FOLDER,
  // specs — local filesystem actions (guarded for remote, like skills)
  RPC_CHANNELS.specs.OPEN_EDITOR,
  RPC_CHANNELS.specs.OPEN_FINDER,

  // catalog — registries are app settings of this machine
  RPC_CHANNELS.catalog.GET_SETTINGS,
  RPC_CHANNELS.catalog.ADD_REGISTRY,
  RPC_CHANNELS.catalog.REMOVE_REGISTRY,
  RPC_CHANNELS.catalog.SET_REGISTRY_ENABLED,
  // marketplaces (#64) — cloned into this machine's config folder
  RPC_CHANNELS.marketplaces.LIST,
  RPC_CHANNELS.marketplaces.ADD,
  RPC_CHANNELS.marketplaces.REMOVE,
  RPC_CHANNELS.marketplaces.SET_ENABLED,
  RPC_CHANNELS.marketplaces.REFRESH,

  // system — local OS info
  RPC_CHANNELS.system.VERSIONS,
  RPC_CHANNELS.system.HOME_DIR,
  RPC_CHANNELS.system.IS_DEBUG_MODE,

  // keybindings — per-device keyboard shortcuts in the local config dir, edited by the desktop app
  RPC_CHANNELS.keybindings.GET,
  RPC_CHANNELS.keybindings.UPDATE,
  RPC_CHANNELS.keybindings.RESET_ALL,
  RPC_CHANNELS.keybindings.OPEN_FILE,
  RPC_CHANNELS.keybindings.CHANGED,

  // editor settings and the VS Code import — local config dir and the local VS Code install
  RPC_CHANNELS.editorSettings.GET,
  RPC_CHANNELS.editorSettings.UPDATE,
  RPC_CHANNELS.editorSettings.OPEN_FILE,
  RPC_CHANNELS.editorSettings.CHANGED,
  RPC_CHANNELS.vscodeImport.DETECT,
  RPC_CHANNELS.vscodeImport.CHOOSE_FOLDER,
  RPC_CHANNELS.vscodeImport.PREVIEW,
  RPC_CHANNELS.vscodeImport.RUN,
  // Extensions live in this device's config dir and run in its extension host (#67)
  ...Object.values(RPC_CHANNELS.extensions),

  // theme — app/OS-level preferences, not workspace content
  RPC_CHANNELS.theme.GET_SYSTEM_PREFERENCE,
  RPC_CHANNELS.theme.SYSTEM_CHANGED,
  RPC_CHANNELS.theme.APP_CHANGED,
  RPC_CHANNELS.theme.GET_APP,
  RPC_CHANNELS.theme.GET_PRESETS,
  RPC_CHANNELS.theme.LOAD_PRESET,
  RPC_CHANNELS.theme.GET_COLOR_THEME,
  RPC_CHANNELS.theme.SET_COLOR_THEME,
  RPC_CHANNELS.theme.BROADCAST_PREFERENCES,
  RPC_CHANNELS.theme.PREFERENCES_CHANGED,
  RPC_CHANNELS.theme.GET_WORKSPACE_COLOR_THEME,
  RPC_CHANNELS.theme.SET_WORKSPACE_COLOR_THEME,
  RPC_CHANNELS.theme.GET_ALL_WORKSPACE_THEMES,
  RPC_CHANNELS.theme.BROADCAST_WORKSPACE_THEME,
  RPC_CHANNELS.theme.WORKSPACE_THEME_CHANGED,
  RPC_CHANNELS.theme.SET_FRAME_THEME,
  RPC_CHANNELS.theme.COLLECT_FRAME_FORM_STATE,
  RPC_CHANNELS.theme.RESTORE_FRAME_FORM_STATE,
  RPC_CHANNELS.file.GRANT_HTML_PREVIEW_FOLDER,

  // update — local auto-update
  RPC_CHANNELS.update.CHECK,
  RPC_CHANNELS.update.GET_INFO,
  RPC_CHANNELS.update.INSTALL,
  RPC_CHANNELS.update.DISMISS,
  RPC_CHANNELS.update.GET_DISMISSED,
  RPC_CHANNELS.update.LIST_VERSIONS,
  RPC_CHANNELS.update.INSTALL_VERSION,
  RPC_CHANNELS.update.GET_CHANNEL,
  RPC_CHANNELS.update.SET_CHANNEL,
  RPC_CHANNELS.update.AVAILABLE,
  RPC_CHANNELS.update.DOWNLOAD_PROGRESS,

  // output — local MCP/hook logs and log files of this app
  RPC_CHANNELS.output.LIST,
  RPC_CHANNELS.output.CLEAR,
  RPC_CHANNELS.output.APPENDED,
  RPC_CHANNELS.output.GET_LOGS_INFO,
  RPC_CHANNELS.output.EXPORT_LOGS,
  RPC_CHANNELS.output.OPEN_LOGS_FOLDER,

  // about — the app's own licences and notices folder (DSK-14)
  RPC_CHANNELS.about.OPEN_NOTICES,

  // releaseNotes — local app info
  RPC_CHANNELS.releaseNotes.GET,
  RPC_CHANNELS.releaseNotes.GET_LATEST_VERSION,

  // badge — local dock badge
  RPC_CHANNELS.badge.REFRESH,
  RPC_CHANNELS.badge.SET_ICON,
  RPC_CHANNELS.badge.DRAW,
  RPC_CHANNELS.badge.DRAW_WINDOWS,

  // menu — local menu events
  RPC_CHANNELS.menu.NEW_CHAT,
  RPC_CHANNELS.menu.NEW_WINDOW,
  RPC_CHANNELS.menu.OPEN_SETTINGS,
  RPC_CHANNELS.menu.KEYBOARD_SHORTCUTS,
  RPC_CHANNELS.menu.OPEN_OUTPUT,
  RPC_CHANNELS.menu.TOGGLE_FOCUS_MODE,
  RPC_CHANNELS.menu.TOGGLE_SIDEBAR,
  RPC_CHANNELS.menu.TOGGLE_SIDEBAR_POSITION,
  RPC_CHANNELS.menu.TOGGLE_EDITOR_POSITION,
  RPC_CHANNELS.menu.QUIT,
  RPC_CHANNELS.menu.MINIMIZE,
  RPC_CHANNELS.menu.MAXIMIZE,
  RPC_CHANNELS.menu.GET_WINDOW_STATE,
  RPC_CHANNELS.menu.ZOOM_IN,
  RPC_CHANNELS.menu.ZOOM_OUT,
  RPC_CHANNELS.menu.ZOOM_RESET,
  RPC_CHANNELS.menu.TOGGLE_DEV_TOOLS,
  RPC_CHANNELS.menu.UNDO,
  RPC_CHANNELS.menu.REDO,
  RPC_CHANNELS.menu.CUT,
  RPC_CHANNELS.menu.COPY,
  RPC_CHANNELS.menu.PASTE,
  RPC_CHANNELS.menu.SELECT_ALL,
  RPC_CHANNELS.menu.OPEN_SHARED_ARTIFACT,

  // deeplink — local deep link handling
  RPC_CHANNELS.deeplink.NAVIGATE,
  RPC_CHANNELS.deeplink.LISTENER_READY,

  // docs — bundled docs open in the local app
  RPC_CHANNELS.docs.OPEN,

  // notification — local OS notifications
  RPC_CHANNELS.notification.SHOW,
  RPC_CHANNELS.notification.NAVIGATE,
  RPC_CHANNELS.notification.GET_ENABLED,
  RPC_CHANNELS.notification.SET_ENABLED,
  RPC_CHANNELS.notification.GET_TYPES,
  RPC_CHANNELS.notification.SET_TYPE_ENABLED,

  // input — local input preferences
  RPC_CHANNELS.input.GET_AUTO_CAPITALISATION,
  RPC_CHANNELS.input.SETTINGS_CHANGED,
  RPC_CHANNELS.input.SET_AUTO_CAPITALISATION,
  RPC_CHANNELS.input.GET_SEND_MESSAGE_KEY,
  RPC_CHANNELS.input.SET_SEND_MESSAGE_KEY,
  RPC_CHANNELS.input.GET_SPELL_CHECK,
  RPC_CHANNELS.input.SET_SPELL_CHECK,
  RPC_CHANNELS.input.GET_PROMPT_SUGGESTIONS,
  RPC_CHANNELS.input.SET_PROMPT_SUGGESTIONS,
  RPC_CHANNELS.input.GET_AGENT_REACTIONS,
  RPC_CHANNELS.input.SET_AGENT_REACTIONS,
  RPC_CHANNELS.input.GET_PROMPT_HINTS,
  RPC_CHANNELS.input.SET_PROMPT_HINTS,
  RPC_CHANNELS.input.GET_VOICE_ENGINES,
  RPC_CHANNELS.input.TRANSCRIBE_VOICE,

  // power — local power management
  RPC_CHANNELS.power.GET_KEEP_AWAKE,
  RPC_CHANNELS.power.SET_KEEP_AWAKE,

  // privacy — crash reporting consent (Sentry client lives in the local main process)
  RPC_CHANNELS.privacy.GET_CRASH_REPORTING,
  RPC_CHANNELS.privacy.SET_CRASH_REPORTING,
  RPC_CHANNELS.privacy.GET_CREDENTIAL_STORAGE,
  // sandbox — settings live in this machine's config.json and the probe checks this machine
  RPC_CHANNELS.sandbox.GET_SETTINGS,
  RPC_CHANNELS.sandbox.SET_SETTINGS,
  RPC_CHANNELS.sandbox.GET_STATUS,

  // appearance — local UI preferences
  RPC_CHANNELS.appearance.GET_RICH_TOOL_DESCRIPTIONS,
  RPC_CHANNELS.appearance.SET_RICH_TOOL_DESCRIPTIONS,

  // caching — prompt cache and context settings
  RPC_CHANNELS.caching.GET_EXTENDED_PROMPT_CACHE,
  RPC_CHANNELS.caching.SET_EXTENDED_PROMPT_CACHE,
  RPC_CHANNELS.caching.GET_ENABLE_1M_CONTEXT,
  RPC_CHANNELS.caching.SET_ENABLE_1M_CONTEXT,

  // agentIgnore — app-level agent ignore settings and the global ignore file
  RPC_CHANNELS.agentIgnore.GET_SETTINGS,
  RPC_CHANNELS.agentIgnore.SET_SETTINGS,
  RPC_CHANNELS.agentIgnore.SAVE_GLOBAL_FILE,

  // rtk — token-optimization opt-in
  RPC_CHANNELS.rtk.GET_ENABLED,
  RPC_CHANNELS.rtk.SET_ENABLED,
  RPC_CHANNELS.rtk.GET_STATUS,
  RPC_CHANNELS.rtk.GET_GAIN,

  // tools — local tool settings
  RPC_CHANNELS.tools.GET_BROWSER_TOOL_ENABLED,
  RPC_CHANNELS.tools.SET_BROWSER_TOOL_ENABLED,
  RPC_CHANNELS.tools.GET_CODE_GRAPH_SETTINGS,
  RPC_CHANNELS.tools.SET_CODE_GRAPH_ENABLED,
  RPC_CHANNELS.tools.GET_COMPUTER_USE_SETTINGS,
  RPC_CHANNELS.tools.SET_COMPUTER_USE_SETTINGS,
  RPC_CHANNELS.tools.GET_COMPUTER_USE_STATUS,

  // browserPane — Electron BrowserView
  RPC_CHANNELS.browserPane.CREATE,
  RPC_CHANNELS.browserPane.DESTROY,
  RPC_CHANNELS.browserPane.CLOSE_SESSION,
  RPC_CHANNELS.browserPane.TAKEOVER,
  RPC_CHANNELS.browserPane.ANSWER_PAGE_CARD,
  RPC_CHANNELS.browserPane.SIGN_IN,
  RPC_CHANNELS.browserPane.DIAGNOSTICS,
  RPC_CHANNELS.browserPane.CLEAR_DIAGNOSTICS,
  RPC_CHANNELS.browserPane.STEPS,
  RPC_CHANNELS.browserPane.OPEN_STEP_ARTIFACT,
  RPC_CHANNELS.browserPane.RECORD,
  RPC_CHANNELS.browserPane.PICK_ELEMENT,
  RPC_CHANNELS.browserPane.CANCEL_PICK,
  RPC_CHANNELS.browserPane.ELEMENT_AT,
  RPC_CHANNELS.browserPane.LOOK_AT_ELEMENT,
  RPC_CHANNELS.browserPane.PAGE_EDITS,
  RPC_CHANNELS.browserPane.EDIT_PAGE,
  RPC_CHANNELS.browserPane.EDIT_PICTURES,
  RPC_CHANNELS.browserPane.CAPTURE_FOR_ANNOTATE,
  RPC_CHANNELS.browserPane.LIST,
  RPC_CHANNELS.browserPane.NAVIGATE,
  RPC_CHANNELS.browserPane.GO_BACK,
  RPC_CHANNELS.browserPane.GO_FORWARD,
  RPC_CHANNELS.browserPane.RELOAD,
  RPC_CHANNELS.browserPane.STOP,
  RPC_CHANNELS.browserPane.FOCUS,
  RPC_CHANNELS.browserPane.DOCK,
  RPC_CHANNELS.browserPane.UNDOCK,
  RPC_CHANNELS.browserPane.SNAPSHOT,
  RPC_CHANNELS.browserPane.CLICK,
  RPC_CHANNELS.browserPane.FILL,
  RPC_CHANNELS.browserPane.SELECT,
  RPC_CHANNELS.browserPane.SCREENSHOT,
  RPC_CHANNELS.browserPane.EVALUATE,
  RPC_CHANNELS.browserPane.SCROLL,
  RPC_CHANNELS.browserPane.LAUNCH,
  RPC_CHANNELS.browserPane.STATE_CHANGED,
  RPC_CHANNELS.browserPane.REMOVED,
  RPC_CHANNELS.browserPane.INTERACTED,
  // The cloud browser's live view (RUN-14): served by the runner only; the desktop never sends them
  RPC_CHANNELS.browserPane.WATCH,
  RPC_CHANNELS.browserPane.UNWATCH,
  RPC_CHANNELS.browserPane.FRAME_ACK,
  RPC_CHANNELS.browserPane.INPUT,
  RPC_CHANNELS.browserPane.SET_VIEW_SIZE,
  RPC_CHANNELS.browserPane.FRAME,

  // The screen of a cloud workspace (MCH-7): served by the runner only; the desktop never sends them
  RPC_CHANNELS.screen.STATE,
  RPC_CHANNELS.screen.START,
  RPC_CHANNELS.screen.STOP,
  RPC_CHANNELS.screen.TAKEOVER,
  RPC_CHANNELS.screen.SET_SIZE,
  RPC_CHANNELS.screen.COPY,
  RPC_CHANNELS.screen.WATCH,
  RPC_CHANNELS.screen.UNWATCH,
  RPC_CHANNELS.screen.FRAME_ACK,
  RPC_CHANNELS.screen.INPUT,
  RPC_CHANNELS.screen.STATE_CHANGED,
  RPC_CHANNELS.screen.THREAD_STATE_CHANGED,
  RPC_CHANNELS.screen.FRAME,
  // The phones of a cloud workspace (MCH-8): served by the runner only
  RPC_CHANNELS.phone.STATE,
  RPC_CHANNELS.phone.START,
  RPC_CHANNELS.phone.STOP,
  RPC_CHANNELS.phone.TAKEOVER,
  RPC_CHANNELS.phone.DO,
  RPC_CHANNELS.phone.WATCH,
  RPC_CHANNELS.phone.UNWATCH,
  RPC_CHANNELS.phone.FRAME_ACK,
  RPC_CHANNELS.phone.INPUT,
  RPC_CHANNELS.phone.STATE_CHANGED,
  RPC_CHANNELS.phone.FRAME,
  // Docker and the system packages of a cloud workspace (MCH-5): served by the runner only
  RPC_CHANNELS.containers.STATE,
  RPC_CHANNELS.containers.SET_ON,
  RPC_CHANNELS.containers.RESET,
  RPC_CHANNELS.containers.ADD_PACKAGES,
  RPC_CHANNELS.containers.REMOVE_PACKAGES,
  RPC_CHANNELS.containers.RESET_PACKAGES,
  RPC_CHANNELS.containers.STATE_CHANGED,
  RPC_CHANNELS.sideServices.STATE,
  RPC_CHANNELS.sideServices.SET,
  RPC_CHANNELS.sideServices.EMPTY,
  RPC_CHANNELS.sideServices.LOG,
  RPC_CHANNELS.sideServices.STATE_CHANGED,

  // browserCookies — reads browser profiles on this computer, writes the built-in browser's session
  RPC_CHANNELS.browserCookies.LIST_SOURCES,
  RPC_CHANNELS.browserCookies.IMPORT,
  // terminal — PTY processes run in the local desktop app (node-pty); in a desktop cloud workspace on the runner (HND-05 routing rule 1)
  RPC_CHANNELS.terminal.OPEN,
  RPC_CHANNELS.terminal.WRITE,
  RPC_CHANNELS.terminal.RESIZE,
  RPC_CHANNELS.terminal.RESTART,
  RPC_CHANNELS.terminal.CLOSE,
  RPC_CHANNELS.terminal.GET_OUTPUT,
  RPC_CHANNELS.terminal.LIST,
  RPC_CHANNELS.terminal.STOP,
  RPC_CHANNELS.terminal.LIST_CHANGED,
  RPC_CHANNELS.terminal.DATA,
  RPC_CHANNELS.terminal.EXIT,

  // debug — debug adapters and the programs they run are local processes (Run and Debug, #22)
  RPC_CHANNELS.debug.START,
  RPC_CHANNELS.debug.STOP,
  RPC_CHANNELS.debug.RESTART,
  RPC_CHANNELS.debug.COMMAND,
  RPC_CHANNELS.debug.SET_BREAKPOINTS,
  RPC_CHANNELS.debug.GET_STATE,
  RPC_CHANNELS.debug.SCOPES,
  RPC_CHANNELS.debug.VARIABLES,
  RPC_CHANNELS.debug.EVALUATE,
  RPC_CHANNELS.debug.LAUNCH_CONFIGS,
  RPC_CHANNELS.debug.STATE,
  RPC_CHANNELS.debug.OUTPUT,

  // lsp — language servers are local processes reading this computer's files (#28)
  RPC_CHANNELS.lsp.DID_OPEN,
  RPC_CHANNELS.lsp.DID_CHANGE,
  RPC_CHANNELS.lsp.DID_CLOSE,
  RPC_CHANNELS.lsp.GET_STATE,
  RPC_CHANNELS.lsp.ASK,
  RPC_CHANNELS.lsp.DID_SAVE,
  RPC_CHANNELS.lsp.DIAGNOSTICS,
  RPC_CHANNELS.lsp.STATUS,

  // browserSettings — Settings > Browser, applied to the local browser (BRW-01)
  RPC_CHANNELS.browserSettings.GET,
  RPC_CHANNELS.browserSettings.SET,
  RPC_CHANNELS.browserSettings.CHANGED,
  RPC_CHANNELS.browserSettings.CHECK_BROWSER,
  RPC_CHANNELS.browserSettings.GET_PROJECT_FILE,
  RPC_CHANNELS.browserSettings.APPROVE_PROJECT_FILE,
  RPC_CHANNELS.browserSettings.REVOKE_PROJECT_FILE,
  RPC_CHANNELS.browserSettings.CREATE_PROJECT_FILE,
  RPC_CHANNELS.browserSettings.OPEN_PROJECT_FILE,
  RPC_CHANNELS.browserSettings.GET_SAVED_SECRETS,
  RPC_CHANNELS.browserSettings.SET_SECRET,
  RPC_CHANNELS.browserSettings.DELETE_SECRET,
  RPC_CHANNELS.browserSettings.LIST_SIGN_INS,
  RPC_CHANNELS.browserSettings.FORGET_SIGN_IN,
  RPC_CHANNELS.browserSettings.FORGET_ALL_SIGN_INS,

  // chromeBrowser — local server for the Chrome extension, files on this computer
  RPC_CHANNELS.chromeBrowser.GET_STATUS,
  RPC_CHANNELS.chromeBrowser.SET_AGENT_BROWSER,
  RPC_CHANNELS.chromeBrowser.RESET_CODE,
  RPC_CHANNELS.chromeBrowser.SHOW_EXTENSION_FOLDER,

  // browserWorkflow — records the built-in browser on this computer
  RPC_CHANNELS.browserWorkflow.START,
  RPC_CHANNELS.browserWorkflow.STOP,
  RPC_CHANNELS.browserWorkflow.STATUS,
  RPC_CHANNELS.browserWorkflow.SAVE,
  RPC_CHANNELS.browserWorkflow.SAVE_TEST,

  // gitbash — Windows-specific local
  RPC_CHANNELS.gitbash.CHECK,
  RPC_CHANNELS.gitbash.BROWSE,
  RPC_CHANNELS.gitbash.SET_PATH,

  // debug — local debug logging
  RPC_CHANNELS.debug.LOG,

  // feedback — the user's in-app feedback, saved and sent from this computer
  RPC_CHANNELS.feedback.SUBMIT,
  RPC_CHANNELS.feedback.GET_STATUS,

  // onboarding — local auth setup flow
  RPC_CHANNELS.onboarding.GET_AUTH_STATE,
  RPC_CHANNELS.onboarding.VALIDATE_MCP,
  RPC_CHANNELS.onboarding.START_MCP_OAUTH,
  RPC_CHANNELS.onboarding.DEFER_SETUP,
  RPC_CHANNELS.settings.GET_NETWORK_PROXY,
  RPC_CHANNELS.settings.SET_NETWORK_PROXY,

  // built-in browser site allow-list / block-list (issue #16) — enforced by the local browser
  RPC_CHANNELS.settings.GET_BROWSER_SITE_POLICY,
  RPC_CHANNELS.settings.SET_BROWSER_SITE_POLICY,
  RPC_CHANNELS.settings.GET_MCP_APPROVED_ENV_VARS,
  RPC_CHANNELS.settings.SET_MCP_APPROVED_ENV_VARS,

  // managed settings — the organization's policies on this computer (issue #79)
  RPC_CHANNELS.managedSettings.GET,
  RPC_CHANNELS.managedSettings.REFRESH,
  RPC_CHANNELS.managedSettings.CHANGED,

  // telemetry — OpenTelemetry export settings of this app (#80)
  RPC_CHANNELS.telemetry.GET_OTEL_SETTINGS,
  RPC_CHANNELS.telemetry.SET_OTEL_SETTINGS,
  RPC_CHANNELS.telemetry.GET_OTEL_STATUS,
  RPC_CHANNELS.telemetry.SEND_OTEL_TEST,

  // office — the Office add-ins bridge runs on this computer (#71)
  RPC_CHANNELS.office.GET_STATE,
  RPC_CHANNELS.office.SET_SETTINGS,
  RPC_CHANNELS.office.NEW_PAIRING_CODE,
  RPC_CHANNELS.office.TRUST_CERTIFICATE,
  RPC_CHANNELS.office.INSTALL_ADDINS,
  RPC_CHANNELS.office.SHOW_MANIFEST,
  RPC_CHANNELS.office.DISCONNECT_DOCUMENT,
  RPC_CHANNELS.office.REVOKE_ALL,

  // audit — exports this machine's sessions through native save dialogs (#81)
  RPC_CHANNELS.audit.EXPORT,
  RPC_CHANNELS.audit.VERIFY,

  // account — the optional Nexgile account of this device, signed in through its browser (#82)
  RPC_CHANNELS.account.GET_STATUS,
  RPC_CHANNELS.account.START_SIGN_IN,
  RPC_CHANNELS.account.CANCEL_SIGN_IN,
  RPC_CHANNELS.account.SIGN_OUT,
  RPC_CHANNELS.account.CHECK_LICENSE,

  // cloudSpecs — Nexgile Cloud's sign-in on this computer: its browser, loopback callback and credential store (HND-03)
  RPC_CHANNELS.cloudSpecs.GET_STATUS,
  RPC_CHANNELS.cloudSpecs.SIGN_IN,
  RPC_CHANNELS.cloudSpecs.CANCEL_SIGN_IN,
  RPC_CHANNELS.cloudSpecs.SIGN_OUT,
  RPC_CHANNELS.cloudSpecs.SIGN_OUT_ACCOUNT,
  RPC_CHANNELS.cloudSpecs.SET_ADDRESS,
  RPC_CHANNELS.cloudSpecs.CHANGED,

  // cloudAccount — the cloud workspaces this computer's Nexgile Cloud account may open, read with its `/api` token (HND-05)
  RPC_CHANNELS.cloudAccount.LIST_WORKSPACES,
  RPC_CHANNELS.cloudAccount.SIGN_IN,
  RPC_CHANNELS.cloudAccount.SIGN_IN_WITH_CODE,
  RPC_CHANNELS.cloudAccount.WAIT_FOR_CODE,
  RPC_CHANNELS.cloudAccount.OPEN_TUNNEL,
  RPC_CHANNELS.cloudAccount.COMPANY_MAP,
  RPC_CHANNELS.cloudAccount.ADD_WORKSPACE,
  RPC_CHANNELS.cloudAccount.GET_GATEWAY_TOKEN,

  // setupImport — the home folder of this computer, for a workspace that has none (CLI-9)
  RPC_CHANNELS.setupImport.COLLECT_HOME,

  // chatToCloud — a chat of this computer, its folder and this computer's Nexgile Cloud account (CLI-5)
  RPC_CHANNELS.chatToCloud.GET_OVERVIEW,
  RPC_CHANNELS.chatToCloud.LOOK,
  RPC_CHANNELS.chatToCloud.GET_TARGETS,
  RPC_CHANNELS.chatToCloud.SEND,
  RPC_CHANNELS.chatToCloud.GO_ON,
  RPC_CHANNELS.chatToCloud.STOP,
  RPC_CHANNELS.chatToCloud.CHANGED,

  // localFolders — folders of this computer for the person's own chats in the cloud (CLI-7)
  RPC_CHANNELS.localFolders.GET_STATE,
  RPC_CHANNELS.localFolders.GET_CALLS,
  RPC_CHANNELS.localFolders.GET_PLACES,
  RPC_CHANNELS.localFolders.LOOK,
  RPC_CHANNELS.localFolders.SHARE,
  RPC_CHANNELS.localFolders.STOP,
  RPC_CHANNELS.localFolders.ANSWER,
  RPC_CHANNELS.localFolders.CHANGED,

  // allWork — the list of all work: this computer's chats and threads, and this computer's Nexgile Cloud account (CLI-8)
  RPC_CHANNELS.allWork.LIST,
  RPC_CHANNELS.allWork.FIND,
  RPC_CHANNELS.allWork.REPLY,
  RPC_CHANNELS.allWork.AGAIN,
  RPC_CHANNELS.allWork.CHANGED,

  // terminalProgram — the program for the terminal at the engine of this computer (CLI-1)
  RPC_CHANNELS.terminalProgram.SHELL,
  RPC_CHANNELS.terminalProgram.HAND_OVER,
  RPC_CHANNELS.terminalProgram.FOLDER_PARTS,
  RPC_CHANNELS.terminalProgram.CLOUD_THREADS,
  RPC_CHANNELS.terminalProgram.CLOUD_MAP,

  // chatToComputer — a chat of a cloud workspace comes into a folder of this computer, with this computer's Nexgile Cloud account (CLI-6)
  RPC_CHANNELS.chatToComputer.GET_OVERVIEW,
  RPC_CHANNELS.chatToComputer.LOOK,
  RPC_CHANNELS.chatToComputer.FOLDER,
  RPC_CHANNELS.chatToComputer.BRING,
  RPC_CHANNELS.chatToComputer.GO_ON,
  RPC_CHANNELS.chatToComputer.STOP_STEP,
  RPC_CHANNELS.chatToComputer.STOP,
  RPC_CHANNELS.chatToComputer.CHANGED,

  // workItems — Nexgile Cloud's work items on this computer, run in its local projects (HND-03)
  RPC_CHANNELS.workItems.LIST,
  RPC_CHANNELS.workItems.GET,
  RPC_CHANNELS.workItems.SET_STATUS,
  RPC_CHANNELS.workItems.START_THREAD,
  RPC_CHANNELS.workItems.START_SPEC_TASK,
  RPC_CHANNELS.workItems.LOCAL_TARGETS,
  RPC_CHANNELS.workItems.RETRY,
  RPC_CHANNELS.workItems.CHANGED,
])

// ---------------------------------------------------------------------------
// REMOTE_ELIGIBLE — runs on whichever server owns the workspace
// ---------------------------------------------------------------------------

export const REMOTE_ELIGIBLE_CHANNELS = new Set<string>([
  // cloud workspace — the cloud runner's connected repositories (RUN-03), their trust (RUN-05) and its AI
  // provider policy (RUN-11)
  RPC_CHANNELS.cloudWorkspace.GET_STATUS,
  RPC_CHANNELS.cloudWorkspace.SYNC_REPOSITORIES,
  RPC_CHANNELS.cloudWorkspace.STATUS_CHANGED,
  RPC_CHANNELS.cloudWorkspace.GET_TRUST_SUMMARY,
  RPC_CHANNELS.cloudWorkspace.TRUST_REPOSITORY,
  RPC_CHANNELS.cloudWorkspace.UNTRUST_REPOSITORY,
  RPC_CHANNELS.cloudWorkspace.GET_PROVIDER_POLICY,
  RPC_CHANNELS.cloudWorkspace.CHECK_EGRESS,
  RPC_CHANNELS.cloudWorkspace.LIST_SOURCES,
  // export — drawn on the runner's sealed pages (RUN-15)
  RPC_CHANNELS.export.PRINT_HTML_TO_PDF,

  // server — server-level operations (no workspace context needed)
  RPC_CHANNELS.server.GET_WORKSPACES,
  RPC_CHANNELS.server.CREATE_WORKSPACE,
  RPC_CHANNELS.server.GET_STATUS,
  RPC_CHANNELS.server.GET_HEALTH,
  RPC_CHANNELS.server.GET_ACTIVE_SESSIONS,
  RPC_CHANNELS.server.SHUTTING_DOWN,
  RPC_CHANNELS.server.STATUS_CHANGED,
  RPC_CHANNELS.server.HOME_DIR,

  // system — files of the server that holds the workspace
  RPC_CHANNELS.system.GET_BROKEN_FILES,

  // sessions — core session runtime
  RPC_CHANNELS.sessions.GET,
  RPC_CHANNELS.sessions.GET_UNREAD_SUMMARY,
  RPC_CHANNELS.sessions.MARK_ALL_READ,
  RPC_CHANNELS.sessions.UNREAD_SUMMARY_CHANGED,
  RPC_CHANNELS.sessions.CREATE,
  RPC_CHANNELS.sessions.DELETE,
  RPC_CHANNELS.sessions.GET_MESSAGES,
  RPC_CHANNELS.sessions.GET_METADATA,
  RPC_CHANNELS.sessions.RUN_UTILITY_COMPLETION,
  RPC_CHANNELS.sessions.SEND_MESSAGE,
  RPC_CHANNELS.sessions.CANCEL,
  RPC_CHANNELS.sessions.KILL_SHELL,
  RPC_CHANNELS.sessions.GET_BACKGROUND_TASK_OUTPUT,
  RPC_CHANNELS.sessions.STOP_BACKGROUND_TASK,
  RPC_CHANNELS.sessions.RESPOND_TO_PERMISSION,
  RPC_CHANNELS.sessions.RESPOND_TO_USER_QUESTION,
  RPC_CHANNELS.sessions.RESPOND_TO_CREDENTIAL,
  RPC_CHANNELS.sessions.RESPOND_TO_ELICITATION,
  RPC_CHANNELS.sessions.COMMAND,
  RPC_CHANNELS.sessions.GET_PENDING_PLAN_EXECUTION,
  RPC_CHANNELS.sessions.GET_PERMISSION_MODE_STATE,
  RPC_CHANNELS.sessions.EVENT,
  RPC_CHANNELS.sessions.GET_MODEL,
  RPC_CHANNELS.sessions.SET_MODEL,
  RPC_CHANNELS.sessions.GET_FILES,
  RPC_CHANNELS.sessions.GET_NOTES,
  RPC_CHANNELS.sessions.SET_NOTES,
  RPC_CHANNELS.sessions.WATCH_FILES,
  RPC_CHANNELS.sessions.UNWATCH_FILES,
  RPC_CHANNELS.sessions.FILES_CHANGED,
  RPC_CHANNELS.sessions.SEARCH_CONTENT,
  RPC_CHANNELS.sessions.EXPORT,
  RPC_CHANNELS.sessions.GET_COPY,
  RPC_CHANNELS.sessions.IMPORT,
  RPC_CHANNELS.sessions.EXPORT_REMOTE_TRANSFER,
  RPC_CHANNELS.sessions.IMPORT_REMOTE_TRANSFER,

  // transfer — chunked large-payload import (sessions, resources)
  RPC_CHANNELS.transfer.START,
  RPC_CHANNELS.transfer.CHUNK,
  RPC_CHANNELS.transfer.COMMIT,
  RPC_CHANNELS.transfer.ABORT,

  // tasks — workspace content (Conductor DAG runs on the workspace server)
  RPC_CHANNELS.tasks.VALIDATE,
  RPC_CHANNELS.tasks.CREATE,
  RPC_CHANNELS.tasks.GENERATE,
  RPC_CHANNELS.tasks.GENERATED,
  RPC_CHANNELS.tasks.RUN,
  RPC_CHANNELS.tasks.PAUSE,
  RPC_CHANNELS.tasks.RESUME,
  RPC_CHANNELS.tasks.STOP,
  RPC_CHANNELS.tasks.GET,
  RPC_CHANNELS.tasks.LIST,
  RPC_CHANNELS.tasks.GET_RESULTS,
  RPC_CHANNELS.tasks.LIST_WORKFLOWS,
  RPC_CHANNELS.tasks.GET_WORKFLOW_RUN,
  RPC_CHANNELS.tasks.START_WORKFLOW,
  RPC_CHANNELS.tasks.DECIDE_APPROVAL,
  RPC_CHANNELS.tasks.INSTALL_RECIPE,

  // file — workspace files (not openDialog which is native)
  RPC_CHANNELS.file.EXISTS,
  RPC_CHANNELS.file.READ,
  RPC_CHANNELS.file.READ_DATA_URL,
  RPC_CHANNELS.file.READ_PREVIEW_DATA_URL,
  RPC_CHANNELS.file.READ_BINARY,
  // WEB-09: the size before a read, so the browser never asks for more than one message carries
  RPC_CHANNELS.file.STAT,
  RPC_CHANNELS.file.READ_ATTACHMENT,
  RPC_CHANNELS.file.STORE_ATTACHMENT,
  RPC_CHANNELS.file.GENERATE_THUMBNAIL,
  RPC_CHANNELS.file.OFFICE_PREVIEW,
  // WEB-02: the browser's file picks, uploaded into the workspace that owns them
  RPC_CHANNELS.file.UPLOAD_TO_WORKSPACE,
  // WEB-14: files larger than one message, through object storage (served by the cloud runner only)
  RPC_CHANNELS.file.IMPORT_TRANSFER,
  RPC_CHANNELS.file.EXPORT_TRANSFER,
  RPC_CHANNELS.file.EXPORT_FOLDER,
  RPC_CHANNELS.file.TRANSFER_ROOM,

  // fs — workspace filesystem
  RPC_CHANNELS.fs.SEARCH,
  RPC_CHANNELS.fs.LIST_DIRECTORY,

  // credentials — remote server's credential state
  RPC_CHANNELS.credentials.HEALTH_CHECK,

  // llmConnections — LLM config lives on server running workspace
  RPC_CHANNELS.llmConnections.LIST,
  RPC_CHANNELS.llmConnections.LIST_WITH_STATUS,
  RPC_CHANNELS.llmConnections.GET,
  RPC_CHANNELS.llmConnections.GET_API_KEY,
  RPC_CHANNELS.llmConnections.SAVE,
  RPC_CHANNELS.llmConnections.DELETE,
  RPC_CHANNELS.llmConnections.TEST,
  RPC_CHANNELS.llmConnections.SET_DEFAULT,
  RPC_CHANNELS.llmConnections.SET_WORKSPACE_DEFAULT,
  RPC_CHANNELS.llmConnections.REFRESH_MODELS,
  RPC_CHANNELS.llmConnections.LIST_PROVIDER_MODELS,
  RPC_CHANNELS.llmConnections.GET_USAGE,
  RPC_CHANNELS.llmConnections.DUPLICATE,
  RPC_CHANNELS.llmConnections.CHANGED,

  // chatgpt — OAuth via capability passthrough
  RPC_CHANNELS.chatgpt.START_OAUTH,
  RPC_CHANNELS.chatgpt.COMPLETE_OAUTH,
  RPC_CHANNELS.chatgpt.COMPLETE_OAUTH_FROM_URL,
  RPC_CHANNELS.chatgpt.CANCEL_OAUTH,
  RPC_CHANNELS.chatgpt.GET_AUTH_STATUS,
  RPC_CHANNELS.chatgpt.LOGOUT,

  // copilot — OAuth via capability passthrough
  RPC_CHANNELS.copilot.START_OAUTH,
  RPC_CHANNELS.copilot.CANCEL_OAUTH,
  RPC_CHANNELS.copilot.GET_AUTH_STATUS,
  RPC_CHANNELS.copilot.LOGOUT,
  RPC_CHANNELS.copilot.DEVICE_CODE,

  // Claude OAuth — runs on workspace server so credentials and connection config
  // end up on the same server that will use them. Browser opening is client-side.
  // (ChatGPT and Copilot OAuth are REMOTE_ELIGIBLE too, above: the desktop's preload runs the
  // localhost callback server and passes the result on; the cloud's flows are RUN-11's.)
  RPC_CHANNELS.onboarding.START_CLAUDE_OAUTH,
  RPC_CHANNELS.onboarding.EXCHANGE_CLAUDE_CODE,
  RPC_CHANNELS.onboarding.HAS_CLAUDE_OAUTH_STATE,
  RPC_CHANNELS.onboarding.CLEAR_CLAUDE_OAUTH_STATE,

  // settings — workspace-level settings
  RPC_CHANNELS.settings.SETUP_LLM_CONNECTION,
  RPC_CHANNELS.settings.TEST_LLM_CONNECTION_SETUP,
  RPC_CHANNELS.settings.GET_DEFAULT_THINKING_LEVEL,
  RPC_CHANNELS.settings.SET_DEFAULT_THINKING_LEVEL,
  RPC_CHANNELS.settings.GET_AUTO_COMPACT_WINDOW,
  RPC_CHANNELS.settings.SET_AUTO_COMPACT_WINDOW,
  RPC_CHANNELS.settings.GET_TERMINAL_COMMAND_TIMEOUT,
  RPC_CHANNELS.settings.SET_TERMINAL_COMMAND_TIMEOUT,
  RPC_CHANNELS.settings.GET_TERMINAL_PROFILES,
  RPC_CHANNELS.settings.SET_DEFAULT_TERMINAL_PROFILE,
  RPC_CHANNELS.settings.GET_NEW_SESSION_MODEL_CHOICE,
  RPC_CHANNELS.settings.SET_NEW_SESSION_MODEL_CHOICE,
  RPC_CHANNELS.settings.GET_MODEL_CHOICE,
  RPC_CHANNELS.settings.SET_MODEL_CHOICE,
  RPC_CHANNELS.settings.GET_SUBAGENT_MODEL,
  RPC_CHANNELS.settings.SET_SUBAGENT_MODEL,
  RPC_CHANNELS.settings.GET_HOOK_MODEL,
  RPC_CHANNELS.settings.SET_HOOK_MODEL,
  RPC_CHANNELS.settings.GET_CODE_COMPLETION,
  RPC_CHANNELS.settings.SET_CODE_COMPLETION,
  RPC_CHANNELS.settings.GET_INTENT_DETECTION,
  RPC_CHANNELS.settings.SET_INTENT_DETECTION,
  RPC_CHANNELS.settings.GET_DELEGATION_AUTO_APPROVALS,
  RPC_CHANNELS.settings.SET_DELEGATION_AUTO_APPROVALS,
  RPC_CHANNELS.settings.GET_AUTO_MODE,
  RPC_CHANNELS.settings.SET_AUTO_MODE,
  RPC_CHANNELS.settings.GET_SPINNER_VERBS,
  RPC_CHANNELS.settings.SET_SPINNER_VERBS,
  RPC_CHANNELS.settings.GET_SPEC_DEFAULT_WORKFLOW,
  RPC_CHANNELS.settings.SET_SPEC_DEFAULT_WORKFLOW,

  // decisions — the decision layer's settings and keys live on the server whose sessions ask the
  // model (it can reuse that server's LLM connections); the Laya probe tests what that server reaches
  RPC_CHANNELS.decisions.GET_SETTINGS,
  RPC_CHANNELS.decisions.SET_SETTINGS,
  RPC_CHANNELS.decisions.GET_STATUS,
  RPC_CHANNELS.decisions.SET_API_KEY,
  RPC_CHANNELS.decisions.DELETE_API_KEY,
  RPC_CHANNELS.decisions.TEST,
  RPC_CHANNELS.decisions.PROBE_SERVER,
  RPC_CHANNELS.decisions.GET_USAGE,

  // pi — provider config on workspace server
  RPC_CHANNELS.pi.GET_API_KEY_PROVIDERS,
  RPC_CHANNELS.pi.GET_PROVIDER_BASE_URL,
  RPC_CHANNELS.pi.GET_PROVIDER_MODELS,

  // preferences — workspace-level preferences
  RPC_CHANNELS.preferences.READ,
  RPC_CHANNELS.preferences.WRITE,

  // drafts — workspace content
  RPC_CHANNELS.drafts.GET,
  RPC_CHANNELS.drafts.SET,
  RPC_CHANNELS.drafts.DELETE,
  RPC_CHANNELS.drafts.GET_ALL,

  // sources — source config per-workspace
  RPC_CHANNELS.sources.GET,
  RPC_CHANNELS.sources.CREATE,
  RPC_CHANNELS.sources.DELETE,
  RPC_CHANNELS.sources.START_OAUTH,
  RPC_CHANNELS.sources.SAVE_CREDENTIALS,
  RPC_CHANNELS.sources.CHANGED,
  RPC_CHANNELS.sources.GET_PERMISSIONS,
  RPC_CHANNELS.sources.GET_MCP_TOOLS,
  RPC_CHANNELS.sources.SET_TOOL_PERMISSION,
  RPC_CHANNELS.sources.TEST,

  // oauth — OAuth state management
  RPC_CHANNELS.oauth.START,
  RPC_CHANNELS.oauth.COMPLETE,
  RPC_CHANNELS.oauth.CANCEL,
  RPC_CHANNELS.oauth.STATUS,
  RPC_CHANNELS.oauth.REVOKE,
  RPC_CHANNELS.oauth.COMPLETE_HOSTED,

  // workspace — workspace config + images (sharp on headless)
  RPC_CHANNELS.workspace.GET_PERMISSIONS,
  RPC_CHANNELS.workspace.READ_IMAGE,
  RPC_CHANNELS.workspace.WRITE_IMAGE,
  RPC_CHANNELS.workspace.SETTINGS_GET,
  RPC_CHANNELS.workspace.SETTINGS_UPDATE,
  RPC_CHANNELS.workspace.SETTINGS_CHANGED,

  // permissions — workspace permissions
  RPC_CHANNELS.permissions.GET_DEFAULTS,
  RPC_CHANNELS.permissions.DEFAULTS_CHANGED,
  RPC_CHANNELS.permissions.SET_PRESET,
  RPC_CHANNELS.permissions.REMOVE_RULE,
  RPC_CHANNELS.permissions.WORKSPACE_CHANGED,

  // skills — skill content per-workspace (not openEditor/openFinder which are local OS)
  RPC_CHANNELS.skills.GET,
  RPC_CHANNELS.skills.GET_FILES,
  RPC_CHANNELS.skills.DELETE,
  RPC_CHANNELS.skills.CHANGED,
  RPC_CHANNELS.skills.GET_SETTINGS,
  RPC_CHANNELS.skills.SET_OVERRIDE,
  RPC_CHANNELS.skills.SET_LIST_BUDGET,
  RPC_CHANNELS.skills.SET_SHELL_ENABLED,
  RPC_CHANNELS.skills.SET_SUGGESTIONS_ENABLED,
  RPC_CHANNELS.skills.CREATE,
  RPC_CHANNELS.skills.DELETE_AT,
  RPC_CHANNELS.skills.SET_MODES,
  // the Skills Marketplace is read by the server, with its GitHub token (SKL-01)
  RPC_CHANNELS.skills.MARKETPLACE_SEARCH,
  RPC_CHANNELS.skills.MARKETPLACE_SET_GITHUB_TOKEN,
  RPC_CHANNELS.skills.MARKETPLACE_DETAIL,
  RPC_CHANNELS.skills.MARKETPLACE_INSTALL,
  RPC_CHANNELS.skills.MARKETPLACE_UPDATE,
  RPC_CHANNELS.skills.MARKETPLACE_UNINSTALL,
  RPC_CHANNELS.skills.MARKETPLACE_INSTALLED,
  RPC_CHANNELS.skills.MARKETPLACE_RESOLVE_URL,
  RPC_CHANNELS.skills.MARKETPLACE_SCAN_CANCEL,
  RPC_CHANNELS.skills.MARKETPLACE_SCAN_PROGRESS,
  RPC_CHANNELS.skills.GET_POLICY,
  RPC_CHANNELS.skills.ORG_SYNC,
  RPC_CHANNELS.skills.ORG_ADD,
  RPC_CHANNELS.skills.ORG_REMOVE,
  // the Skills Library on the cloud runner, for platform-api's skills service (SAG-03)
  RPC_CHANNELS.skills.EXPORT_BUNDLE,
  RPC_CHANNELS.skills.SYNC_LIBRARY,
  RPC_CHANNELS.skills.MCP_LIST,
  RPC_CHANNELS.skills.MCP_DECIDE,
  RPC_CHANNELS.skills.MCP_CHANGED,

  // plugins — per-workspace plugin packages (installFromFolder reads a path on the workspace's server)
  RPC_CHANNELS.plugins.LIST,
  RPC_CHANNELS.plugins.GET,
  RPC_CHANNELS.plugins.INSTALL_FROM_FOLDER,
  RPC_CHANNELS.plugins.UNINSTALL,
  RPC_CHANNELS.plugins.SET_ENABLED,
  RPC_CHANNELS.plugins.UPDATE_CUSTOMIZATION,
  RPC_CHANNELS.plugins.VALIDATE,
  RPC_CHANNELS.plugins.LIST_INVOCATIONS,
  RPC_CHANNELS.plugins.RESOLVE_INVOCATION,
  RPC_CHANNELS.plugins.COMMANDS_LIST,
  RPC_CHANNELS.plugins.COMMANDS_CREATE,
  RPC_CHANNELS.plugins.COMMANDS_DELETE,
  RPC_CHANNELS.plugins.COMMANDS_SET_RUN_SLASH_COMMAND,
  RPC_CHANNELS.plugins.INSTALL_FROM_GIT,
  RPC_CHANNELS.plugins.INSTALL_FROM_ARCHIVE,
  RPC_CHANNELS.plugins.CHECK_UPDATES,
  RPC_CHANNELS.plugins.UPDATE,
  RPC_CHANNELS.plugins.APPROVE_REVIEW,
  RPC_CHANNELS.plugins.LIST_OF_ORGANIZATION,
  RPC_CHANNELS.plugins.INSTALL_FROM_ORGANIZATION,
  RPC_CHANNELS.plugins.CHANGED,
  RPC_CHANNELS.plugins.COMMAND_FILES_CHANGED,
  // specs — the project's .nexgile/specs/ folder (per-workspace)
  RPC_CHANNELS.specs.LIST,
  RPC_CHANNELS.specs.GET,
  RPC_CHANNELS.specs.CREATE,
  RPC_CHANNELS.specs.DELETE,
  RPC_CHANNELS.specs.APPROVE_PHASE,
  RPC_CHANNELS.specs.REOPEN_PHASE,
  RPC_CHANNELS.specs.RUN_TASKS,
  RPC_CHANNELS.specs.STOP_TASKS,
  RPC_CHANNELS.specs.SYNC_FILES,
  RPC_CHANNELS.specs.SYNCED,
  RPC_CHANNELS.specs.PREPARE_PROPERTY_TESTS,
  RPC_CHANNELS.specs.TASK_STOPPED,
  RPC_CHANNELS.specs.CHANGED,
  RPC_CHANNELS.specs.RUN_AGENT_JOB,
  RPC_CHANNELS.specs.CANCEL_AGENT_JOB,
  RPC_CHANNELS.specs.AGENT_JOB_FINISHED,
  RPC_CHANNELS.specs.AGENT_CHAT_SEND,
  RPC_CHANNELS.specs.AGENT_CHAT_CANCEL,
  RPC_CHANNELS.specs.AGENT_CHAT_STEER,
  RPC_CHANNELS.specs.AGENT_CHAT_LIMITS,
  RPC_CHANNELS.specs.AGENT_CHAT_HELPER_STOP,
  RPC_CHANNELS.specs.AGENT_CHAT_EVENT,
  RPC_CHANNELS.specs.RUN_TEST_EXECUTION,
  RPC_CHANNELS.specs.CANCEL_TEST_EXECUTION,
  RPC_CHANNELS.specs.TEST_EXECUTION_FINISHED,
  RPC_CHANNELS.specs.TEST_EXECUTION_EVIDENCE,
  RPC_CHANNELS.specs.RELEASE_TEST_EXECUTION_EVIDENCE,
  RPC_CHANNELS.specs.CLOSE_TEST_RUN,
  RPC_CHANNELS.specs.AGENT_WEB_OPEN,
  RPC_CHANNELS.specs.TEST_ACCOUNTS_FILE,
  // setupImport — reads the workspace's folder and writes its settings, where the workspace is (CLI-9)
  RPC_CHANNELS.setupImport.LOOK,
  RPC_CHANNELS.setupImport.TAKE,
  RPC_CHANNELS.setupImport.SET_KEYS,
  RPC_CHANNELS.setupImport.LET_RUN,
  // steering — files live in the project folder / config folder of the workspace's server
  RPC_CHANNELS.steering.LIST,
  RPC_CHANNELS.steering.GET,
  RPC_CHANNELS.steering.CREATE,
  RPC_CHANNELS.steering.SAVE,
  RPC_CHANNELS.steering.DELETE,
  RPC_CHANNELS.steering.CHANGED,

  // Claude Code sync — runs on the machine that holds the workspace, against its ~/.claude
  RPC_CHANNELS.claudeCodeSync.GET_STATUS,
  RPC_CHANNELS.claudeCodeSync.UPDATE_SETTINGS,
  RPC_CHANNELS.claudeCodeSync.SYNC_NOW,
  RPC_CHANNELS.claudeCodeSync.RESOLVE_CONFLICT,
  RPC_CHANNELS.claudeCodeSync.REVIEW,
  RPC_CHANNELS.claudeCodeSync.CHANGED,

  // mcpConfig — user/workspace mcp.json on the workspace's server (#69)
  RPC_CHANNELS.mcpConfig.OPEN_FILE,
  RPC_CHANNELS.mcpConfig.PREVIEW_INSTALL,
  RPC_CHANNELS.mcpConfig.INSTALL,
  RPC_CHANNELS.mcpConfig.PROJECT_LIST,
  RPC_CHANNELS.mcpConfig.PROJECT_DECIDE,
  RPC_CHANNELS.mcpConfig.PROJECT_CHANGED,
  RPC_CHANNELS.mcpConfig.MARKETPLACE_INFO,
  RPC_CHANNELS.mcpConfig.MARKETPLACE_INSTALL,
  RPC_CHANNELS.mcpConfig.MARKETPLACE_INSTALLED,
  RPC_CHANNELS.mcpConfig.MARKETPLACE_UPDATE,
  RPC_CHANNELS.mcpConfig.MARKETPLACE_UNINSTALL,
  RPC_CHANNELS.mcpConfig.SERVERS_LIST,
  RPC_CHANNELS.mcpConfig.SERVERS_SET_ENABLED,
  RPC_CHANNELS.mcpConfig.SERVERS_SET_TOOL_SETTINGS,
  RPC_CHANNELS.mcpConfig.SERVERS_REFRESH,
  RPC_CHANNELS.mcpConfig.SERVER_START,
  RPC_CHANNELS.mcpConfig.SERVER_SET_ENABLED,
  RPC_CHANNELS.mcpConfig.SERVER_DELETE,
  RPC_CHANNELS.mcpConfig.SERVER_DETAIL,
  RPC_CHANNELS.mcpConfig.SERVER_SET_TOOL_ENABLED,
  RPC_CHANNELS.mcpConfig.SERVER_SET_TOOL_ALWAYS_ALLOW,
  RPC_CHANNELS.mcpConfig.SERVER_SET_TIMEOUT,
  RPC_CHANNELS.mcpConfig.SERVERS_CHANGED,

  // catalog — listing and installing entries into the workspace
  RPC_CHANNELS.catalog.LIST,
  RPC_CHANNELS.catalog.INSTALL,
  RPC_CHANNELS.catalog.SEARCH_MCP,
  // steeringDocs — writes .nexgile/steering on the workspace's server (E6-2)
  RPC_CHANNELS.steeringDocs.GENERATE,

  // customAgents — .nexgile/agents and ~/.nexgile-opencode/agents on the workspace's server (E9-7)
  RPC_CHANNELS.customAgents.LIST,
  RPC_CHANNELS.customAgents.CREATE,
  RPC_CHANNELS.customAgents.SET_DEFAULT,
  // modes — custom_modes.yaml, .nexgilemodes and mode-prompts.json on the workspace's server (MSH-05)
  RPC_CHANNELS.modes.LIST,
  RPC_CHANNELS.modes.SAVE,
  RPC_CHANNELS.modes.DELETE_CHECK,
  RPC_CHANNELS.modes.DELETE,
  RPC_CHANNELS.modes.SAVE_PROMPT,
  RPC_CHANNELS.modes.RESET_PROMPT_FIELD,
  RPC_CHANNELS.modes.SET_INSTRUCTIONS,
  RPC_CHANNELS.modes.EXPORT,
  RPC_CHANNELS.modes.IMPORT,
  RPC_CHANNELS.modes.SYSTEM_PROMPT,
  RPC_CHANNELS.modes.RULES_HAS_CONTENT,
  RPC_CHANNELS.modes.OPEN_CONFIG,
  RPC_CHANNELS.modes.OPEN_RULES_FILE,
  RPC_CHANNELS.modes.CHANGED,

  // statuses — workspace metadata
  RPC_CHANNELS.statuses.LIST,
  RPC_CHANNELS.statuses.REORDER,
  RPC_CHANNELS.statuses.CHANGED,

  // labels — workspace metadata
  RPC_CHANNELS.labels.LIST,
  RPC_CHANNELS.labels.CREATE,
  RPC_CHANNELS.labels.DELETE,
  RPC_CHANNELS.labels.CHANGED,

  // views — workspace UI views
  RPC_CHANNELS.views.LIST,
  RPC_CHANNELS.views.SAVE,

  // toolIcons — workspace config
  RPC_CHANNELS.toolIcons.GET_MAPPINGS,

  // logo — workspace config
  RPC_CHANNELS.logo.GET_URL,

  // automations — workspace automations
  RPC_CHANNELS.automations.GET,
  RPC_CHANNELS.automations.TEST,
  RPC_CHANNELS.automations.SET_ENABLED,
  RPC_CHANNELS.automations.DUPLICATE,
  RPC_CHANNELS.automations.DELETE,
  RPC_CHANNELS.automations.GET_HISTORY,
  RPC_CHANNELS.automations.GET_LAST_EXECUTED,
  RPC_CHANNELS.automations.REPLAY,
  RPC_CHANNELS.automations.CREATE_SCHEDULE,
  RPC_CHANNELS.automations.UPDATE_SCHEDULE,
  RPC_CHANNELS.automations.RUN_SCHEDULE_NOW,
  RPC_CHANNELS.automations.START_TASKS,
  RPC_CHANNELS.automations.CHECK_STARTS,
  RPC_CHANNELS.automations.CHANGED,
  RPC_CHANNELS.automations.GET_LIMITS,
  RPC_CHANNELS.automations.SET_LIMITS,
  RPC_CHANNELS.automations.RAISE_LIMITS,
  RPC_CHANNELS.automations.LIMITS_CHANGED,

  // memory — memory view and settings (runs where the workspace's agents run)
  RPC_CHANNELS.memory.GET_OVERVIEW,
  RPC_CHANNELS.memory.SET_SETTINGS,
  RPC_CHANNELS.memory.DELETE_ENTRY,
  RPC_CHANNELS.memory.GET_PROJECT,
  RPC_CHANNELS.memory.UPDATE_ENTRY,
  RPC_CHANNELS.memory.CLEAR_PROJECT,
  RPC_CHANNELS.memory.GET_TIDY,
  RPC_CHANNELS.memory.LOOK_TIDY,
  RPC_CHANNELS.memory.ANSWER_TIDY,
  RPC_CHANNELS.memory.UNDO_TIDY,
  RPC_CHANNELS.memory.SET_TIDY,
  RPC_CHANNELS.memory.TIDY_CHANGED,
  RPC_CHANNELS.lookBack.GET,
  RPC_CHANNELS.lookBack.MAKE,
  RPC_CHANNELS.lookBack.ANSWER,
  RPC_CHANNELS.lookBack.UNDO,
  RPC_CHANNELS.lookBack.GET_WORKSTREAM,
  RPC_CHANNELS.lookBack.GET_STATE,
  RPC_CHANNELS.lookBack.SET,
  RPC_CHANNELS.lookBack.CHANGED,
  // hooks — hook files (.nexgile/hooks, global hooks) resolved on the workspace's server
  RPC_CHANNELS.hooks.LIST,
  RPC_CHANNELS.hooks.GET,
  RPC_CHANNELS.hooks.SAVE,
  RPC_CHANNELS.hooks.DELETE,
  RPC_CHANNELS.hooks.SET_ENABLED,
  RPC_CHANNELS.hooks.RUN,
  RPC_CHANNELS.hooks.GET_TRUST,
  RPC_CHANNELS.hooks.APPROVE,
  RPC_CHANNELS.hooks.NEVER,
  RPC_CHANNELS.hooks.REVOKE,
  RPC_CHANNELS.hooks.SET_SETTINGS,
  RPC_CHANNELS.hooks.OPEN_FILE,
  RPC_CHANNELS.hooks.RETRY_MIGRATION,
  RPC_CHANNELS.hooks.CHANGED,

  // projects — workspace projects
  RPC_CHANNELS.projects.GET,
  RPC_CHANNELS.projects.GET_ONE,
  RPC_CHANNELS.projects.CREATE,
  RPC_CHANNELS.projects.UPDATE,
  RPC_CHANNELS.projects.DELETE,
  RPC_CHANNELS.projects.ARCHIVE,
  RPC_CHANNELS.projects.UNARCHIVE,
  RPC_CHANNELS.projects.LIST_ASSETS,
  RPC_CHANNELS.projects.UPLOAD_ASSET,
  RPC_CHANNELS.projects.DELETE_ASSET,
  RPC_CHANNELS.projects.ADD_URL,
  RPC_CHANNELS.projects.REMOVE_URL,
  RPC_CHANNELS.projects.CHECK_FOLDER,
  RPC_CHANNELS.projects.SAVE_ENVIRONMENT,
  RPC_CHANNELS.projects.SET_SECRET,
  RPC_CHANNELS.projects.DELETE_SECRET,
  RPC_CHANNELS.projects.RUN,
  RPC_CHANNELS.projects.RUN_STATUS,
  RPC_CHANNELS.projects.STOP_RUN,
  RPC_CHANNELS.projects.LIBRARY_LIST,
  RPC_CHANNELS.projects.LIBRARY_ADD_FILES,
  RPC_CHANNELS.projects.LIBRARY_ADD_FOLDER,
  RPC_CHANNELS.projects.LIBRARY_REPLACE,
  RPC_CHANNELS.projects.LIBRARY_REMOVE,
  RPC_CHANNELS.projects.LIBRARY_RESTORE_VERSION,
  RPC_CHANNELS.projects.GET_USAGE,
  RPC_CHANNELS.projects.CHANGED,

  // threads — threads in projects (THR-01): run where the workspace's projects are
  RPC_CHANNELS.threads.GET_SETTINGS,
  RPC_CHANNELS.threads.SET_SETTINGS,
  RPC_CHANNELS.threads.SETTINGS_CHANGED,
  RPC_CHANNELS.threads.GET_PROJECT,
  RPC_CHANNELS.threads.CHANGED,
  RPC_CHANNELS.threads.GET_SUMMARIES,
  RPC_CHANNELS.threads.CHECK_GITHUB_CLI,
  RPC_CHANNELS.threads.SEND_MESSAGE,
  RPC_CHANNELS.threads.OPEN_PROJECT,
  RPC_CHANNELS.threads.STOP_THREAD,
  RPC_CHANNELS.threads.SET_THREAD_MARKS,
  RPC_CHANNELS.threads.MARK_READ,
  RPC_CHANNELS.threads.RESOLVE_THREAD,
  RPC_CHANNELS.threads.REOPEN_THREAD,
  RPC_CHANNELS.threads.UPDATE_FROM_BASE,
  RPC_CHANNELS.threads.RETRY_SETUP,
  RPC_CHANNELS.threads.START_ANYWAY,
  RPC_CHANNELS.threads.UPDATE_PROJECT_SETTINGS,
  RPC_CHANNELS.threads.GET_SETTINGS_INFO,
  RPC_CHANNELS.threads.RESTART_COORDINATOR,
  RPC_CHANNELS.threads.STOP_COORDINATOR,
  RPC_CHANNELS.threads.SAVE_PASTED_FILE,
  RPC_CHANNELS.threads.MEASURE_WORKTREES,
  RPC_CHANNELS.threads.SET_DONE_WHEN,
  RPC_CHANNELS.threads.CARD_ACTION,
  RPC_CHANNELS.threads.GET_THREAD_STEPS,
  RPC_CHANNELS.threads.REWIND_THREAD,
  RPC_CHANNELS.threads.UNDO_REWIND,
  RPC_CHANNELS.threads.RUN_APP,
  RPC_CHANNELS.threads.STOP_APP,
  RPC_CHANNELS.threads.GET_APPS,
  RPC_CHANNELS.threads.OPEN_TRACE,
  RPC_CHANNELS.threads.RECORDING_PREVIEW,
  RPC_CHANNELS.threads.GET_THREAD_STEP,
  RPC_CHANNELS.threads.SEND_TO_THREAD,
  RPC_CHANNELS.threads.SET_THREAD_PROFILE,
  RPC_CHANNELS.threads.SET_THREAD_MACHINE,
  RPC_CHANNELS.threads.ANSWER_MEMORY_NOTE,
  RPC_CHANNELS.threads.GET_GOAL,
  RPC_CHANNELS.threads.SET_GOAL,
  RPC_CHANNELS.threads.ACT_ON_GOAL,
  RPC_CHANNELS.threads.TRY_GOAL,
  RPC_CHANNELS.threads.FIND_GOAL_NUMBERS,
  RPC_CHANNELS.threads.RUN_INSIGHTS,
  RPC_CHANNELS.threads.USE_INSIGHTS_CHANGE,
  RPC_CHANNELS.threads.REMEMBER_INSIGHTS,
  RPC_CHANNELS.threads.PR_ACTION,
  RPC_CHANNELS.threads.SET_PR_SWITCH,
  RPC_CHANNELS.threads.STACK_ACTION,
  RPC_CHANNELS.threads.GET_PR_JOB_LOG,
  RPC_CHANNELS.threads.GET_PR_TEXT,
  RPC_CHANNELS.threads.GET_WAKE_LINK,
  RPC_CHANNELS.threads.ANSWER_BUDGET,
  RPC_CHANNELS.threads.ANSWER_ASK,
  RPC_CHANNELS.threads.ANSWER_FOLDER_REQUEST,
  RPC_CHANNELS.threads.RESUME_THREADS,
  RPC_CHANNELS.threads.SET_VIEWING,
  RPC_CHANNELS.threads.EDIT_MESSAGE,
  RPC_CHANNELS.threads.DELETE_MESSAGE,
  RPC_CHANNELS.threads.TOGGLE_REACTION,
  RPC_CHANNELS.threads.RETRY_COORDINATOR,
  RPC_CHANNELS.threads.ASK_SIDE_QUESTION,
  RPC_CHANNELS.threads.STOP_SIDE_QUESTION,
  RPC_CHANNELS.threads.GET_SIDE_QUESTIONS,
  RPC_CHANNELS.threads.CLEAR_SIDE_QUESTIONS,
  RPC_CHANNELS.threads.GET_THREAD_CHANGES,
  RPC_CHANNELS.threads.APPLY_TO_FOLDER,
  RPC_CHANNELS.threads.MOVE_BACK_TO_FOLDER,
  RPC_CHANNELS.threads.GET_MOVE_TARGETS,
  RPC_CHANNELS.threads.MOVE_CHAT_TO_THREAD,
  RPC_CHANNELS.threads.SET_PAUSED,
  RPC_CHANNELS.threads.CONTINUE_CHAT,
  RPC_CHANNELS.threads.COMPARE_THREADS,
  RPC_CHANNELS.threads.KEEP_ATTEMPT,
  RPC_CHANNELS.threads.START_WORK_ITEM_THREAD,
  RPC_CHANNELS.threads.GET_WAIT,
  RPC_CHANNELS.threads.ANSWER_WAIT,
  RPC_CHANNELS.threads.START_OUTSIDE_THREAD,
  RPC_CHANNELS.threads.SEND_TO_OUTSIDE_THREAD,
  RPC_CHANNELS.threads.READ_OUTSIDE_THREAD,
  RPC_CHANNELS.threads.ANSWER_OUTSIDE_ASK,
  RPC_CHANNELS.threads.OUTSIDE_WORKSTREAM,

  // pages — workspace pages (mini dashboards)
  RPC_CHANNELS.pages.GET,
  RPC_CHANNELS.pages.GET_ONE,
  RPC_CHANNELS.pages.CREATE,
  RPC_CHANNELS.pages.UPDATE,
  RPC_CHANNELS.pages.DELETE,
  RPC_CHANNELS.pages.GET_CONTENT,
  RPC_CHANNELS.pages.SET_CONTENT,
  RPC_CHANNELS.pages.GET_DATA,
  RPC_CHANNELS.pages.LIST_GRANTS,
  RPC_CHANNELS.pages.ISSUE_GRANT,
  RPC_CHANNELS.pages.REVOKE_GRANT,
  RPC_CHANNELS.pages.CREATE_LEASE,
  RPC_CHANNELS.pages.RELEASE_LEASE,
  RPC_CHANNELS.pages.EXECUTE_ACTION,
  RPC_CHANNELS.pages.CANCEL_ACTION,
  // Export reads the page files on the workspace server; the client saves the result.
  RPC_CHANNELS.pages.EXPORT_HTML,
  // claude.ai artifact: runs Claude Code where the page files and the Claude credential live.
  RPC_CHANNELS.pages.PUBLISH_CLAUDE_ARTIFACT,
  // Thumbnails: the poster file lives on the workspace server; regeneration is
  // a no-op unless that host injected a capturer (Electron main).
  RPC_CHANNELS.pages.GET_THUMBNAIL,
  RPC_CHANNELS.pages.REGENERATE_THUMBNAIL,
  RPC_CHANNELS.pages.CHANGED,

  // artifacts — the store lives in the workspace data folder on the workspace server (ART-08)
  RPC_CHANNELS.artifacts.LIST,
  RPC_CHANNELS.artifacts.LIST_FOR_PROJECT,
  RPC_CHANNELS.artifacts.THREAD_TITLES,
  RPC_CHANNELS.artifacts.GET,
  RPC_CHANNELS.artifacts.GET_VERSION,
  RPC_CHANNELS.artifacts.GET_PAGE,
  RPC_CHANNELS.artifacts.LIST_VERSIONS,
  RPC_CHANNELS.artifacts.CREATE,
  RPC_CHANNELS.artifacts.UPDATE,
  RPC_CHANNELS.artifacts.RESTORE_VERSION,
  RPC_CHANNELS.artifacts.ASK_TO_CHANGE,
  RPC_CHANNELS.artifacts.ADD_COMMENT,
  RPC_CHANNELS.artifacts.SEND_COMMENTS,
  RPC_CHANNELS.artifacts.DELETE_COMMENT,
  RPC_CHANNELS.artifacts.SET_WATCHED,
  // page capabilities (ART-45/46): decided where the store, the rows and the project folder are
  RPC_CHANNELS.artifacts.CAPABILITY_CALL,
  RPC_CHANNELS.artifacts.SET_CAPABILITY_GRANT,
  // ART-37: the policy is enforced where the store is, so it is read and set there
  RPC_CHANNELS.artifacts.GET_POLICY,
  RPC_CHANNELS.artifacts.SET_SETTINGS,
  RPC_CHANNELS.artifacts.RENAME,
  RPC_CHANNELS.artifacts.PIN,
  RPC_CHANNELS.artifacts.DUPLICATE,
  RPC_CHANNELS.artifacts.DELETE,
  RPC_CHANNELS.artifacts.GET_DRAFT,
  RPC_CHANNELS.artifacts.SAVE_DRAFT,
  RPC_CHANNELS.artifacts.DISCARD_DRAFT,
  RPC_CHANNELS.artifacts.MERGE_DRAFT,
  RPC_CHANNELS.artifacts.EXPORT_XLSX,
  RPC_CHANNELS.artifacts.EXPORT,
  RPC_CHANNELS.artifacts.COPY,
  RPC_CHANNELS.artifacts.IMPORT_OFFICE_FILE,
  RPC_CHANNELS.artifacts.SHARE,
  RPC_CHANNELS.artifacts.IMPORT_SHARED,
  RPC_CHANNELS.artifacts.OPEN_SHARED_FILE,
  RPC_CHANNELS.artifacts.PUBLISH_CLAUDE,
  RPC_CHANNELS.artifacts.SAVE_FROM_CHAT,
  RPC_CHANNELS.artifacts.CHANGED,
  RPC_CHANNELS.artifacts.GET_THUMBNAIL,
  RPC_CHANNELS.artifacts.CHECK_PICTURE,
  RPC_CHANNELS.artifacts.RUN_CHECK,
  RPC_CHANNELS.artifacts.GET_DATA,
  RPC_CHANNELS.artifacts.THUMBNAIL_CHANGED,

  // designSystem — the folder's .nexgile/design-system and the config folder of the workspace's server (ART-32)
  RPC_CHANNELS.designSystem.GET,
  RPC_CHANNELS.designSystem.SAVE_AS_DEFAULT,
  RPC_CHANNELS.designSystem.EDIT,

  // chatContext — `#folder`, `#git diff`, `#url`, `#repository` read from the session's working directory
  RPC_CHANNELS.chatContext.RESOLVE,
  RPC_CHANNELS.chatContext.STATUS,
  RPC_CHANNELS.chatContext.SUGGEST,
  RPC_CHANNELS.chatContext.CHECK_FILES,
  RPC_CHANNELS.chatContext.NAMES,

  // coworkSpecs — the specs of the repositories that the workspace's chats work in (CWK-1): the workspace's server has the access
  RPC_CHANNELS.coworkSpecs.GET_STATUS,
  RPC_CHANNELS.coworkSpecs.SET_ENABLED,
  RPC_CHANNELS.coworkSpecs.FIND,
  RPC_CHANNELS.coworkSpecs.CHANGED,

  // codebaseIndex — SAG-07: the hosted code index, on the cloud runner, for platform-api's code-index service
  RPC_CHANNELS.codebaseIndex.STATUS,
  RPC_CHANNELS.codebaseIndex.REFRESH,
  RPC_CHANNELS.codebaseIndex.SEARCH,
  RPC_CHANNELS.codebaseIndex.API_CALLS,
  RPC_CHANNELS.codebaseIndex.PACK,
  RPC_CHANNELS.codebaseIndex.PACK_READ,
  // codeGraph — DBR-4: what uses a piece of code or data; IMP-1: what a change reaches; DBR-2: tables that look like settings; on the cloud runner, for the same service
  RPC_CHANNELS.codeGraph.USES,
  RPC_CHANNELS.codeGraph.REACH,
  RPC_CHANNELS.codeGraph.SETTING_TABLES,
  RPC_CHANNELS.codeGraph.FLAG_READS,
  RPC_CHANNELS.codeGraph.UNUSED,
  RPC_CHANNELS.codeGraph.JOBS,
  // security — SCN-2: what a repository holds, on the cloud runner, for platform-api's specs-agent service
  RPC_CHANNELS.security.SURVEY_REPOSITORY,
  RPC_CHANNELS.security.READ_CODE,
  // codeReading — RPO-5.1: the repositories the Specs agent opens on demand, on the cloud runner, for platform-api's specs-agent service
  RPC_CHANNELS.codeReading.OPEN,
  RPC_CHANNELS.codeReading.STATUS,
  RPC_CHANNELS.codeReading.SEARCH,
  RPC_CHANNELS.codeReading.AGAIN,

  // environmentBuild — MCH-3: the build of an environment, on the cloud runner that was started for it, for platform-api's environments service
  RPC_CHANNELS.environmentBuild.START,
  RPC_CHANNELS.environmentBuild.STATUS,
  RPC_CHANNELS.environmentBuild.STOP,
  // codeRelease — RPO-10: the code of a project's releases, on the cloud runner, for the same service
  RPC_CHANNELS.codeRelease.OPEN,
  RPC_CHANNELS.codeRelease.STATUS,
  RPC_CHANNELS.codeRelease.SEARCH,
  RPC_CHANNELS.codeRelease.COMPARE,
  // codeHistory — DBR-3.2: which commits changed some lines; PAS-1: what was merged; on the cloud runner, for the same service
  RPC_CHANNELS.codeHistory.LINES,
  RPC_CHANNELS.codeHistory.MERGED,
  // machine — MCH-1: the workspace stands still while its volume is copied, and what of its machine is in use; MCH-2: what a workspace and the
  // machines of its threads say to each other; on the cloud runner, for platform-api
  RPC_CHANNELS.machine.HOLD,
  RPC_CHANNELS.machine.RELEASE,
  RPC_CHANNELS.machine.LOAD,
  RPC_CHANNELS.machine.THREAD,
  RPC_CHANNELS.machine.HOME,
  // previews — SHW-1 and SHW-2: the apps behind preview addresses, on the cloud runner, for platform-api's previews service
  RPC_CHANNELS.previews.DESCRIBE,
  RPC_CHANNELS.previews.APPS,
  RPC_CHANNELS.previews.START,
  RPC_CHANNELS.previews.COMMENT,
  RPC_CHANNELS.previews.LINK,
  // webEditor — SHW-6: a person's editor in the browser, on the cloud runner, for platform-api's web-editor service
  RPC_CHANNELS.webEditor.OPEN,
  RPC_CHANNELS.webEditor.STATE,
  RPC_CHANNELS.webEditor.CLOSE,

  // chatMoves — CLI-5: a chat that comes from a person's computer, on the cloud runner, for platform-api's chat-moves service
  RPC_CHANNELS.chatMoves.PREPARE,
  RPC_CHANNELS.chatMoves.TAKE,
  RPC_CHANNELS.chatMoves.DROP,
  RPC_CHANNELS.chatMoves.LOOK,
  RPC_CHANNELS.chatMoves.GIVE,
  RPC_CHANNELS.chatMoves.GONE,

  // publications — SHW-3: the page of a creation that a person publishes, on the cloud runner, for platform-api's publications service
  RPC_CHANNELS.publications.MAKE,
  RPC_CHANNELS.publications.PIECE,

  // allWork — CLI-8: a person's answer from the list of all work, and what somebody who talks with the agent says to one of them (EVR-4), on the cloud
  // runner, for platform-api's all-work service
  RPC_CHANNELS.allWork.ANSWER,
  RPC_CHANNELS.allWork.TELL,

  // sharedChats — SHW-4: a chat that is shared alone, on the cloud runner, for platform-api's shared-chats service
  RPC_CHANNELS.sharedChats.FOLLOW,
  RPC_CHANNELS.sharedChats.LOOK,
  RPC_CHANNELS.sharedChats.SAY,
  RPC_CHANNELS.sharedChats.ANSWER,

  // git — workspace filesystem
  // workbench — the editor reads and writes files where the workspace (and its sessions) live
  RPC_CHANNELS.workbench.READ_TEXT_FILE,
  RPC_CHANNELS.workbench.WRITE_TEXT_FILE,
  RPC_CHANNELS.workbench.WATCH_FILES,
  RPC_CHANNELS.workbench.FILES_CHANGED,
  RPC_CHANNELS.workbench.READ_DIRECTORY,
  RPC_CHANNELS.workbench.EXPLORER_STATUS,
  RPC_CHANNELS.workbench.WATCH_FOLDERS,
  RPC_CHANNELS.workbench.FOLDERS_CHANGED,
  RPC_CHANNELS.workbench.LIST_FILES,
  RPC_CHANNELS.workbench.SEARCH_TEXT,
  RPC_CHANNELS.workbench.COMPLETE_CODE,
  RPC_CHANNELS.workbench.REPLACE_TEXT,
  RPC_CHANNELS.git.GET_BRANCH,
  RPC_CHANNELS.git.LIST_REPOS,
  RPC_CHANNELS.git.CREATE_WORKTREE,

  // sourceControl — the repository is on the workspace server's disk; the commit message uses the session's model
  RPC_CHANNELS.sourceControl.STATUS,
  RPC_CHANNELS.sourceControl.INIT,
  RPC_CHANNELS.sourceControl.STAGE,
  RPC_CHANNELS.sourceControl.UNSTAGE,
  RPC_CHANNELS.sourceControl.DISCARD,
  RPC_CHANNELS.sourceControl.FILE_DIFF,
  RPC_CHANNELS.sourceControl.COMMIT,
  RPC_CHANNELS.sourceControl.BRANCHES,
  RPC_CHANNELS.sourceControl.CREATE_BRANCH,
  RPC_CHANNELS.sourceControl.SWITCH_BRANCH,
  RPC_CHANNELS.sourceControl.FETCH,
  RPC_CHANNELS.sourceControl.PULL,
  RPC_CHANNELS.sourceControl.PUSH,
  RPC_CHANNELS.sourceControl.SYNC,
  RPC_CHANNELS.sourceControl.STOP,
  RPC_CHANNELS.sourceControl.GENERATE_COMMIT_MESSAGE,

  // prWatch — the PR watcher runs where the session's repo, source credentials and `gh` live
  RPC_CHANNELS.prWatch.SUBSCRIBE,
  RPC_CHANNELS.prWatch.UNSUBSCRIBE,
  RPC_CHANNELS.prWatch.REFRESH,
  RPC_CHANNELS.prWatch.GET_DETAILS,
  RPC_CHANNELS.prWatch.BIND,
  RPC_CHANNELS.prWatch.UNBIND,
  RPC_CHANNELS.prWatch.SET_AUTO_MERGE,
  RPC_CHANNELS.prWatch.SET_AUTO_FIX,
  RPC_CHANNELS.prWatch.CHANGED,

  // resources — workspace resource export/import
  RPC_CHANNELS.resources.EXPORT,
  RPC_CHANNELS.resources.IMPORT,

  // review — reads and restores files where the session's agent edited them
  RPC_CHANNELS.review.GET_TURN,
  RPC_CHANNELS.review.APPLY,
])

// ---------------------------------------------------------------------------
// Query helpers
// ---------------------------------------------------------------------------

export function isLocalOnly(channel: string): boolean {
  return LOCAL_ONLY_CHANNELS.has(channel)
}

export function isRemoteEligible(channel: string): boolean {
  return REMOTE_ELIGIBLE_CHANNELS.has(channel)
}
