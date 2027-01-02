/**
 * What every `ElectronAPI` method does in the web app (WEB-02): `browser` (the web host answers it,
 * `./methods/`), `runner` (left to `buildClientApi`: the runner answers it) or `hidden` (it rejects
 * with `HostFeatureUnavailableError` and the screens leave out the controls that call it, through
 * FND-03's `isMethodAvailable`). Each hidden method has a reason:
 *
 * - `desktop-only`: it needs the person's own computer (windows, the tray, updates, the person's
 *   Chrome, Office pairing, Git Bash, VS Code extensions, opening files in a desktop editor);
 * - `replaced-by-cloud`: the cloud offers it elsewhere (sign-in, workspaces, the audit log);
 * - `runner-channel`: it comes back by itself once RUN-10's table marks `showWhenChannel` runner
 *   and available and the runner registers it (`until` names the issue that delivers it);
 * - `later-issue`: the issue in `until` gives it a web version and changes its entry here.
 *
 * The dispositions follow RUN-10's channel table (`CLOUD_CHANNELS`): methods on remote-eligible
 * channels are derived from it below; local-only methods (the desktop's main process answers
 * them) and the methods the desktop preload answers itself are written out one by one.
 * `__tests__/method-coverage.test.ts` fails when a method has no entry, when an entry disagrees
 * with RUN-10's table (except the channels of `KNOWN_RUN10_DIFFERENCES`), when a `browser` method
 * has no implementation, or when a `runner` method's channel would never be answered.
 *
 * To add a method: add it to `ElectronAPI` and `CHANNEL_MAP` as usual; a remote-eligible channel
 * needs nothing here, a local-only one needs a line in `LOCAL_ONLY_DISPOSITIONS` and a method the
 * preload answers itself a line in `PRELOAD_ONLY_DISPOSITIONS` (the type check asks for it).
 * `bun run apps/web/scripts/print-dispositions.ts` prints the table and writes
 * `docs/cloud/features-in-the-browser.md`.
 */
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'
import { CHANNEL_MAP } from '@nexgile/app-ui/transport/channel-map'
import { isLocalOnly as isLocalOnlyChannel, RPC_CHANNELS } from '@nexgile/shared/protocol'
import { cloudChannel } from '@nexgile/shared/protocol/cloud-availability'

export type HiddenReason =
  | 'desktop-only' // needs the person's own computer (tray, Office pairing, local Chrome, Git Bash, app updates)
  | 'replaced-by-cloud' // the cloud offers it elsewhere (sign-out, workspaces, audit log, logs)
  | 'runner-channel' // shown as soon as the runner offers `showWhenChannel` (RUN-10 and its follow-ups)
  | 'later-issue' // a named issue adds it (`until`)

export type Disposition =
  | {
      kind: 'browser' // implemented in apps/web/src/host/methods/
      /** Offered only while the runner offers this channel, which the browser version calls (WEB-09: `savePdfFile` prints on the runner) */
      whenChannel?: string
    }
  | { kind: 'runner' } // left to buildClientApi: the runner answers
  | {
      kind: 'hidden'
      reason: HiddenReason
      /** The plan issue that brings it back (#367 maps each ID to its issue) */
      until?: string
      /** A channel whose offer on the runner (RUN-10's table and the runner's handshake) brings it back */
      showWhenChannel?: string
      /** On the development runner (a headless server with no channel guard) the runner answers it */
      devRunner?: 'runner'
      /** Why, for methods without a channel in RUN-10's table (its note is the reason otherwise) */
      note?: string
    }

type AnyFn = (...args: any[]) => any
type FunctionKeys<T> = { [K in keyof T]-?: Extract<T[K], AnyFn> extends never ? never : K }[keyof T] & string

/** The namespaces `buildClientApi` builds from dotted `CHANNEL_MAP` keys (`browserPane.list`). */
export const API_NAMESPACES = [
  'browserPane',
  'screen',
  'phone',
  'containers',
  'sideServices',
  'browserCookies',
  'chromeBrowser',
  'browserWorkflow',
  'terminal',
  'debug',
  'lsp',
  'browserSettings',
  'threads',
] as const satisfies ReadonlyArray<keyof ElectronAPI>
type ApiNamespace = (typeof API_NAMESPACES)[number]
type NamespacedMethod = { [N in ApiNamespace]: `${N}.${FunctionKeys<ElectronAPI[N]>}` }[ApiNamespace]

/** Every method of `ElectronAPI`, namespaced ones as `browserPane.list`. */
export type ApiMethod = FunctionKeys<ElectronAPI> | NamespacedMethod
export type ChannelMapMethod = keyof typeof CHANNEL_MAP & string
/** The methods the desktop preload answers itself (the parity test's exclusion list). */
export type PreloadOnlyMethod = Exclude<ApiMethod, ChannelMapMethod>

const BROWSER: Disposition = { kind: 'browser' }
const RUNNER: Disposition = { kind: 'runner' }
const DESKTOP_ONLY: Disposition = { kind: 'hidden', reason: 'desktop-only' }
const REPLACED: Disposition = { kind: 'hidden', reason: 'replaced-by-cloud' }
/** One engine workspace per runner (RUN-03); the development server still creates its own. */
const REPLACED_EXCEPT_DEV_RUNNER: Disposition = { kind: 'hidden', reason: 'replaced-by-cloud', devRunner: 'runner' }
const REPLACED_UNTIL = (until: string): Disposition => ({ kind: 'hidden', reason: 'replaced-by-cloud', until })
const LATER = (until: string): Disposition => ({ kind: 'hidden', reason: 'later-issue', until })
/** Shown once the runner offers the method's own channel (filled in by `withChannel`). */
const RUNNER_CHANNEL = (until: string): Disposition => ({ kind: 'hidden', reason: 'runner-channel', until })

/**
 * Local-only channels (`LOCAL_ONLY_CHANNELS`): the desktop's main process answers them. Grouped by
 * channel group; RUN-10's note for each channel is the reason shown in the docs.
 */
export const LOCAL_ONLY_DISPOSITIONS: Readonly<Partial<Record<ChannelMapMethod, Disposition>>> = {
  // about (1)
  // OPS-14: the web app's notices page, /legal/notices, in a new tab (methods/open-url.ts)
  openNotices: BROWSER,
  // account (5)
  getNexgileAccountStatus: REPLACED_UNTIL('WEB-03'),
  startNexgileSignIn: REPLACED_UNTIL('WEB-03'),
  cancelNexgileSignIn: REPLACED_UNTIL('WEB-03'),
  signOutNexgileAccount: REPLACED_UNTIL('WEB-03'),
  checkNexgileLicense: REPLACED_UNTIL('WEB-03'),
  // cloudSpecs (7): the desktop's own sign-in to Nexgile Cloud (HND-03); the web app is the cloud, already signed in
  getCloudSpecsStatus: REPLACED,
  signInToCloudSpecs: REPLACED,
  cancelCloudSpecsSignIn: REPLACED,
  signOutCloudSpecs: REPLACED,
  signOutCloudAccount: REPLACED,
  setCloudAddress: REPLACED,
  onCloudSpecsChanged: REPLACED,
  // cloudAccount (5): the cloud workspaces the desktop may open (HND-05); the web app lists them itself
  listCloudWorkspaces: REPLACED,
  ownCompanyMap: REPLACED,
  signInToCloudAccount: REPLACED,
  signInToCloudWithCode: REPLACED,
  waitForCloudCode: REPLACED,
  openCloudTunnel: REPLACED,
  addCloudWorkspace: REPLACED,
  // setupImport (1): the home folder of the own computer (CLI-9); in the web app a person picks the folders
  collectHomeSetup: DESKTOP_ONLY,
  // chatToCloud (7): a chat of the own computer goes on in the cloud (CLI-5); a chat of the web app is there already
  getChatsToCloud: DESKTOP_ONLY,
  lookAtChatToCloud: DESKTOP_ONLY,
  getChatToCloudTargets: DESKTOP_ONLY,
  sendChatToCloud: DESKTOP_ONLY,
  goOnWithChatToCloud: DESKTOP_ONLY,
  stopChatToCloud: DESKTOP_ONLY,
  onChatsToCloudChanged: DESKTOP_ONLY,
  // localFolders (7): folders of the own computer for chats in the cloud (CLI-7); the web app has the list of computers with Stop (cloud/computers)
  getLocalFolders: DESKTOP_ONLY,
  getLocalFolderCalls: DESKTOP_ONLY,
  getPlacesForLocalFolders: DESKTOP_ONLY,
  lookAtLocalFolder: DESKTOP_ONLY,
  shareLocalFolders: DESKTOP_ONLY,
  stopLocalFolders: DESKTOP_ONLY,
  answerLocalFolders: DESKTOP_ONLY,
  onLocalFoldersChanged: DESKTOP_ONLY,
  // allWork (5): the list of all work with the chats of the own computer (CLI-8); the web app's page asks platform-api itself
  getAllWork: REPLACED,
  findWork: REPLACED,
  replyToWork: REPLACED,
  readAllWorkAgain: REPLACED,
  onAllWorkChanged: REPLACED,
  // chatToComputer (8): a chat of the cloud comes to the own computer (CLI-6); the web app opens the desktop app for it
  getChatsToComputer: DESKTOP_ONLY,
  lookAtCloudChat: DESKTOP_ONLY,
  lookInFolderForCloudChat: DESKTOP_ONLY,
  bringCloudChat: DESKTOP_ONLY,
  goOnWithCloudChat: DESKTOP_ONLY,
  stopStepOfCloudChat: DESKTOP_ONLY,
  stopCloudChat: DESKTOP_ONLY,
  onChatsToComputerChanged: DESKTOP_ONLY,
  // workItems (8): the desktop's Work items view runs items on this computer (HND-03); the web app has SPC-10's pages
  listWorkItems: REPLACED,
  getWorkItem: REPLACED,
  setWorkItemStatus: REPLACED,
  startWorkItemThread: REPLACED,
  startWorkItemSpecTask: REPLACED,
  getWorkItemLocalTargets: REPLACED,
  retryWorkItem: REPLACED,
  onWorkItemsChanged: REPLACED,
  // agentIgnore (3)
  getAgentIgnoreSettings: RUNNER,
  setAgentIgnoreSettings: RUNNER,
  saveGlobalIgnoreFile: RUNNER,
  // appearance (2)
  getRichToolDescriptions: RUNNER,
  setRichToolDescriptions: RUNNER,
  // audit (2)
  exportAuditRecord: REPLACED_UNTIL('PLT-10'),
  verifyAuditRecord: REPLACED_UNTIL('PLT-10'),
  // auth (3)
  showLogoutConfirmation: REPLACED,
  showDeleteSessionConfirmation: RUNNER,
  logout: REPLACED,
  // background (2)
  getBackgroundSettings: DESKTOP_ONLY,
  setBackgroundSettings: DESKTOP_ONLY,
  // badge (4)
  refreshBadge: BROWSER,
  setDockIconWithBadge: BROWSER,
  onBadgeDraw: DESKTOP_ONLY,
  onBadgeDrawWindows: DESKTOP_ONLY,
  // browser-cookies (2)
  'browserCookies.listSources': DESKTOP_ONLY,
  'browserCookies.import': DESKTOP_ONLY,
  // browser-empty-state (1)
  'browserPane.emptyStateLaunch': RUNNER,
  // browser-pane (33)
  'browserPane.create': RUNNER,
  'browserPane.destroy': RUNNER,
  'browserPane.closeSession': RUNNER,
  'browserPane.takeover': RUNNER,
  'browserPane.answerPageCard': RUNNER,
  'browserPane.signIn': RUNNER,
  'browserPane.diagnostics': RUNNER,
  'browserPane.clearDiagnostics': RUNNER,
  'browserPane.steps': RUNNER,
  'browserPane.openStepArtifact': RUNNER,
  'browserPane.record': RUNNER,
  'browserPane.pickElement': RUNNER,
  'browserPane.cancelPick': RUNNER,
  'browserPane.elementAt': RUNNER,
  'browserPane.lookAtElement': RUNNER,
  'browserPane.pageEdits': RUNNER,
  'browserPane.editPage': RUNNER,
  'browserPane.editPictures': RUNNER,
  'browserPane.captureForAnnotate': RUNNER,
  'browserPane.list': RUNNER,
  'browserPane.navigate': RUNNER,
  'browserPane.goBack': RUNNER,
  'browserPane.goForward': RUNNER,
  'browserPane.reload': RUNNER,
  'browserPane.stop': RUNNER,
  'browserPane.focus': RUNNER,
  'browserPane.dock': RUNNER,
  'browserPane.undock': RUNNER,
  'browserPane.onStateChanged': RUNNER,
  'browserPane.onRemoved': RUNNER,
  'browserPane.onInteracted': RUNNER,
  // RUN-14's live view: the Browser panel draws the runner's browser and sends the person's input (WEB-08)
  'browserPane.watch': RUNNER,
  'browserPane.unwatch': RUNNER,
  'browserPane.frameAck': RUNNER,
  'browserPane.input': RUNNER,
  'browserPane.setViewSize': RUNNER,
  'browserPane.onFrame': RUNNER,
  // The phones for the apps that the workspace builds (MCH-8), drawn by the web app's Phone panel
  'phone.state': RUNNER,
  'phone.start': RUNNER,
  'phone.stop': RUNNER,
  'phone.takeover': RUNNER,
  'phone.do': RUNNER,
  'phone.watch': RUNNER,
  'phone.unwatch': RUNNER,
  'phone.frameAck': RUNNER,
  'phone.input': RUNNER,
  'phone.onStateChanged': RUNNER,
  'phone.onFrame': RUNNER,
  // The workspace's screen (MCH-7), drawn by the web app's Screen panel
  'screen.state': RUNNER,
  'screen.start': RUNNER,
  'screen.stop': RUNNER,
  'screen.takeover': RUNNER,
  'screen.setSize': RUNNER,
  'screen.copy': RUNNER,
  'screen.watch': RUNNER,
  'screen.unwatch': RUNNER,
  'screen.frameAck': RUNNER,
  'screen.input': RUNNER,
  'screen.onStateChanged': RUNNER,
  'screen.onThreadStateChanged': RUNNER,
  'screen.onFrame': RUNNER,
  // Docker and the system packages (MCH-5), in the Environment of a project's settings
  'containers.state': RUNNER,
  'containers.setOn': RUNNER,
  'containers.reset': RUNNER,
  'containers.addPackages': RUNNER,
  'containers.removePackages': RUNNER,
  'containers.resetPackages': RUNNER,
  'containers.onStateChanged': RUNNER,
  'sideServices.state': RUNNER,
  'sideServices.set': RUNNER,
  'sideServices.empty': RUNNER,
  'sideServices.log': RUNNER,
  'sideServices.onStateChanged': RUNNER,
  // browser-settings (15)
  'browserSettings.get': RUNNER,
  'browserSettings.set': RUNNER,
  'browserSettings.onChanged': RUNNER,
  'browserSettings.checkBrowser': RUNNER,
  'browserSettings.getProjectFile': RUNNER,
  'browserSettings.approveProjectFile': RUNNER,
  'browserSettings.revokeProjectFile': RUNNER,
  'browserSettings.createProjectFile': RUNNER,
  'browserSettings.openProjectFile': RUNNER,
  'browserSettings.getSavedSecrets': RUNNER,
  'browserSettings.setSecret': RUNNER,
  'browserSettings.deleteSecret': RUNNER,
  'browserSettings.listSignIns': RUNNER,
  'browserSettings.forgetSignIn': RUNNER,
  'browserSettings.forgetAllSignIns': RUNNER,
  // browser-workflow (5)
  'browserWorkflow.start': RUNNER,
  'browserWorkflow.stop': RUNNER,
  'browserWorkflow.status': RUNNER,
  'browserWorkflow.save': RUNNER,
  'browserWorkflow.saveTest': RUNNER,
  // caching (4)
  getExtendedPromptCache: RUNNER,
  setExtendedPromptCache: RUNNER,
  getEnable1MContext: RUNNER,
  setEnable1MContext: RUNNER,
  // catalog (4)
  getCatalogSettings: RUNNER,
  addCatalogRegistry: RUNNER,
  removeCatalogRegistry: RUNNER,
  setCatalogRegistryEnabled: RUNNER,
  // chrome-browser (4)
  'chromeBrowser.getStatus': DESKTOP_ONLY,
  'chromeBrowser.setAgentBrowser': DESKTOP_ONLY,
  'chromeBrowser.resetConnectionCode': DESKTOP_ONLY,
  'chromeBrowser.showExtensionFolder': DESKTOP_ONLY,
  // debug (13)
  debugLog: BROWSER,
  'debug.start': RUNNER,
  'debug.stop': RUNNER,
  'debug.restart': RUNNER,
  'debug.command': RUNNER,
  'debug.setBreakpoints': RUNNER,
  'debug.getState': RUNNER,
  'debug.scopes': RUNNER,
  'debug.variables': RUNNER,
  'debug.evaluate': RUNNER,
  'debug.launchConfigs': RUNNER,
  'debug.onState': RUNNER,
  'debug.onOutput': RUNNER,
  // deeplink (2)
  onDeepLinkNavigate: BROWSER,
  deepLinkListenerReady: BROWSER,
  // dialog (3)
  openFolderDialog: BROWSER,
  saveTextFile: BROWSER,
  // WEB-09: printed on the runner (RUN-15) and downloaded; offered while the runner prints
  savePdfFile: { kind: 'browser', whenChannel: RPC_CHANNELS.export.PRINT_HTML_TO_PDF },
  // docs (1)
  onOpenDocs: DESKTOP_ONLY,
  // editorSettings (4)
  getEditorSettings: BROWSER,
  updateEditorSetting: DESKTOP_ONLY,
  openEditorSettingsFile: DESKTOP_ONLY,
  onEditorSettingsChanged: DESKTOP_ONLY,
  // extensions (22)
  getExtensionsState: DESKTOP_ONLY,
  searchExtensions: DESKTOP_ONLY,
  installExtension: DESKTOP_ONLY,
  installExtensionVsix: DESKTOP_ONLY,
  uninstallExtension: DESKTOP_ONLY,
  setExtensionEnabled: DESKTOP_ONLY,
  setExtensionRegistry: DESKTOP_ONLY,
  setExtensionColorTheme: DESKTOP_ONLY,
  listVsCodeExtensions: DESKTOP_ONLY,
  importVsCodeExtensions: DESKTOP_ONLY,
  getExtensionLog: DESKTOP_ONLY,
  getExtensionContributions: DESKTOP_ONLY,
  readExtensionGrammar: DESKTOP_ONLY,
  getExtensionTheme: DESKTOP_ONLY,
  activateExtensions: DESKTOP_ONLY,
  executeExtensionCommand: DESKTOP_ONLY,
  provideExtensionFeature: DESKTOP_ONLY,
  respondToExtension: DESKTOP_ONLY,
  setExtensionWorkspaceFolders: DESKTOP_ONLY,
  onExtensionsChanged: DESKTOP_ONLY,
  onExtensionContributionsChanged: DESKTOP_ONLY,
  onExtensionRequest: DESKTOP_ONLY,
  // feedback (2)
  submitFeedback: LATER('OPS-09'),
  getFeedbackStatus: LATER('OPS-09'),
  // file (3)
  openFileDialog: BROWSER,
  readUserAttachment: RUNNER,
  // WEB-09: the preview reads the page's files through the runner and puts them inside the page (`inlinePreviewAssets`)
  grantHtmlPreviewFolder: REPLACED,
  // gitbash (3)
  checkGitBash: DESKTOP_ONLY,
  browseForGitBash: DESKTOP_ONLY,
  setGitBashPath: DESKTOP_ONLY,
  // input (13)
  getAutoCapitalisation: BROWSER,
  onInputSettingsChanged: BROWSER,
  setAutoCapitalisation: BROWSER,
  getSendMessageKey: BROWSER,
  setSendMessageKey: BROWSER,
  getSpellCheck: BROWSER,
  setSpellCheck: BROWSER,
  getPromptHints: BROWSER,
  setPromptHints: BROWSER,
  getPromptSuggestions: RUNNER,
  setPromptSuggestions: RUNNER,
  getAgentReactions: RUNNER,
  setAgentReactions: RUNNER,
  getVoiceEngines: RUNNER,
  transcribeVoice: RUNNER,
  // keybindings (5)
  getKeybindings: BROWSER,
  updateKeybinding: DESKTOP_ONLY,
  resetAllKeybindings: DESKTOP_ONLY,
  openKeybindingsFile: DESKTOP_ONLY,
  onKeybindingsChanged: BROWSER,
  // lsp (8)
  'lsp.didOpen': RUNNER,
  'lsp.didChange': RUNNER,
  'lsp.didClose': RUNNER,
  'lsp.getState': RUNNER,
  'lsp.ask': RUNNER,
  'lsp.didSave': RUNNER,
  'lsp.onDiagnostics': RUNNER,
  'lsp.onStatus': RUNNER,
  // managedSettings (3)
  getManagedSettings: RUNNER,
  refreshManagedSettings: RUNNER,
  onManagedSettingsChanged: RUNNER,
  // marketplaces (5)
  listMarketplaces: RUNNER,
  addMarketplace: RUNNER,
  removeMarketplace: RUNNER,
  setMarketplaceEnabled: RUNNER,
  refreshMarketplaces: RUNNER,
  // menu (24)
  onMenuNewChat: DESKTOP_ONLY,
  onMenuOpenSharedArtifact: DESKTOP_ONLY,
  onMenuOpenSettings: DESKTOP_ONLY,
  onMenuKeyboardShortcuts: DESKTOP_ONLY,
  onMenuOpenOutput: DESKTOP_ONLY,
  onMenuToggleFocusMode: DESKTOP_ONLY,
  onMenuToggleSidebar: DESKTOP_ONLY,
  onMenuToggleSidebarPosition: DESKTOP_ONLY,
  onMenuToggleEditorPosition: DESKTOP_ONLY,
  menuQuit: DESKTOP_ONLY,
  menuNewWindow: BROWSER,
  menuMinimize: DESKTOP_ONLY,
  menuMaximize: DESKTOP_ONLY,
  menuGetWindowState: BROWSER,
  menuZoomIn: DESKTOP_ONLY,
  menuZoomOut: DESKTOP_ONLY,
  menuZoomReset: DESKTOP_ONLY,
  menuToggleDevTools: DESKTOP_ONLY,
  menuUndo: BROWSER,
  menuRedo: BROWSER,
  menuCut: BROWSER,
  menuCopy: BROWSER,
  menuPaste: BROWSER,
  menuSelectAll: BROWSER,
  // notification (6)
  showNotification: BROWSER,
  getNotificationsEnabled: BROWSER,
  setNotificationsEnabled: BROWSER,
  getNotificationTypes: BROWSER,
  setNotificationTypeEnabled: BROWSER,
  onNotificationNavigate: BROWSER,
  // office (8)
  getOfficeState: DESKTOP_ONLY,
  setOfficeSettings: DESKTOP_ONLY,
  newOfficePairingCode: DESKTOP_ONLY,
  trustOfficeCertificate: DESKTOP_ONLY,
  installOfficeAddins: DESKTOP_ONLY,
  showOfficeManifest: DESKTOP_ONLY,
  disconnectOfficeDocument: DESKTOP_ONLY,
  revokeOfficeClients: DESKTOP_ONLY,
  // onboarding (4)
  getAuthState: RUNNER,
  getSetupNeeds: RUNNER,
  startWorkspaceMcpOAuth: DESKTOP_ONLY,
  deferSetup: RUNNER,
  // output (6)
  // RUN-12: the workspace's MCP and hook output, for owners; the runner's own log is the platform's (OPS-04)
  listOutputLogs: RUNNER,
  clearOutputLogs: RUNNER,
  onOutputLogsAppended: REPLACED,
  getLogsInfo: REPLACED,
  exportLogs: REPLACED,
  openLogsFolder: DESKTOP_ONLY,
  // plugins (1)
  openPluginFolder: DESKTOP_ONLY,
  // power (2)
  getKeepAwakeWhileRunning: DESKTOP_ONLY,
  setKeepAwakeWhileRunning: DESKTOP_ONLY,
  // privacy (3)
  getCrashReportingStatus: BROWSER,
  setCrashReportingConsent: BROWSER,
  // The cloud runner answers it with its own handler (RUN-04's secret protector)
  getCredentialStorageStatus: RUNNER,
  // releaseNotes (2)
  getReleaseNotes: REPLACED,
  getLatestReleaseVersion: REPLACED,
  // rtk (4)
  getRtkEnabled: RUNNER,
  setRtkEnabled: RUNNER,
  getRtkStatus: RUNNER,
  getRtkGain: RUNNER,
  // sandbox (3)
  getSandboxSettings: RUNNER,
  setSandboxSettings: RUNNER,
  getSandboxStatus: RUNNER,
  // settings (6)
  getNetworkProxySettings: DESKTOP_ONLY,
  setNetworkProxySettings: DESKTOP_ONLY,
  getBrowserSitePolicy: RUNNER,
  setBrowserSitePolicy: RUNNER,
  getMcpApprovedEnvVars: RUNNER,
  setMcpApprovedEnvVars: RUNNER,
  // shell (3)
  openUrl: BROWSER,
  // WEB-09: a download of the runner file; the path with Copy path and Download
  openFile: BROWSER,
  showInFolder: BROWSER,
  // skills (3)
  openSkillInEditor: DESKTOP_ONLY,
  openSkillInFinder: DESKTOP_ONLY,
  // SAG-03: Publish to organisation through the platform's route for the page's workspace (methods/skill-publish.ts)
  publishSkillToLibrary: BROWSER,
  // SAG-03: the desktop's Install for me with its own cloud sign-in; the web app installs from a skill's library page
  getLibraryCatalog: REPLACED,
  setLibraryInstallForMe: REPLACED,
  // specs (2)
  openSpecInEditor: DESKTOP_ONLY,
  openSpecInFinder: DESKTOP_ONLY,
  // system (3)
  getVersions: RUNNER,
  getHomeDir: RUNNER,
  isDebugMode: RUNNER,
  // telemetry (4)
  getOpenTelemetrySettings: RUNNER,
  setOpenTelemetrySettings: RUNNER,
  getOpenTelemetryStatus: RUNNER,
  sendOpenTelemetryTest: RUNNER,
  // terminal (11)
  'terminal.open': RUNNER,
  'terminal.write': RUNNER,
  'terminal.resize': RUNNER,
  'terminal.restart': RUNNER,
  'terminal.close': RUNNER,
  'terminal.getOutput': RUNNER,
  'terminal.list': RUNNER,
  'terminal.stop': RUNNER,
  'terminal.onListChanged': RUNNER,
  'terminal.onData': RUNNER,
  'terminal.onExit': RUNNER,
  // theme (18)
  getSystemTheme: BROWSER,
  setArtifactFrameTheme: BROWSER,
  collectArtifactFrameFormState: BROWSER,
  restoreArtifactFrameFormState: BROWSER,
  onSystemThemeChange: BROWSER,
  getAppTheme: RUNNER,
  loadPresetThemes: RUNNER,
  loadPresetTheme: RUNNER,
  getColorTheme: BROWSER,
  setColorTheme: BROWSER,
  getWorkspaceColorTheme: RUNNER,
  setWorkspaceColorTheme: RUNNER,
  getAllWorkspaceThemes: RUNNER,
  onAppThemeChange: RUNNER,
  broadcastThemePreferences: BROWSER,
  onThemePreferencesChange: BROWSER,
  broadcastWorkspaceThemeChange: RUNNER,
  onWorkspaceThemeChange: RUNNER,
  // tools (7)
  getBrowserToolEnabled: RUNNER,
  setBrowserToolEnabled: RUNNER,
  getCodeGraphSettings: RUNNER,
  setCodeGraphEnabled: RUNNER,
  getComputerUseSettings: RUNNER,
  setComputerUseSettings: RUNNER,
  getComputerUseStatus: RUNNER,
  // trust (6)
  listTrustedFolders: RUNNER,
  addTrustedFolder: RUNNER,
  removeTrustedFolder: RUNNER,
  isFolderTrusted: RUNNER,
  getTrustRefusal: RUNNER,
  onTrustChanged: RUNNER,
  // update (11): the tab answers the version question (no update, the web release); the rest is the desktop's
  checkForUpdates: DESKTOP_ONLY,
  getUpdateInfo: BROWSER,
  installUpdate: DESKTOP_ONLY,
  dismissUpdate: DESKTOP_ONLY,
  getDismissedUpdateVersion: DESKTOP_ONLY,
  listUpdateVersions: DESKTOP_ONLY,
  installUpdateVersion: DESKTOP_ONLY,
  getUpdateChannel: DESKTOP_ONLY,
  setUpdateChannel: DESKTOP_ONLY,
  onUpdateAvailable: DESKTOP_ONLY,
  onUpdateDownloadProgress: DESKTOP_ONLY,
  // vscodeImport (4)
  detectVsCode: DESKTOP_ONLY,
  chooseVsCodeFolder: DESKTOP_ONLY,
  previewVsCodeImport: DESKTOP_ONLY,
  runVsCodeImport: DESKTOP_ONLY,
  // window (14)
  getWindowWorkspace: BROWSER,
  getWindowMode: BROWSER,
  openWorkspace: BROWSER,
  openSessionInNewWindow: BROWSER,
  openArtifactInBrowser: BROWSER,
  showInMainWindow: BROWSER,
  switchWorkspace: BROWSER,
  closeWindow: BROWSER,
  confirmCloseWindow: BROWSER,
  cancelCloseWindow: BROWSER,
  onCloseRequested: DESKTOP_ONLY,
  setTrafficLightsVisible: BROWSER,
  getWindowFocusState: BROWSER,
  onWindowFocusChange: BROWSER,
  // workspaces (3)
  getWorkspaces: RUNNER,
  createWorkspace: REPLACED_EXCEPT_DEV_RUNNER,
  checkWorkspaceSlug: REPLACED_EXCEPT_DEV_RUNNER,
}

/**
 * Remote-eligible methods whose RUN-10 entry alone does not say it (the rest are derived from it,
 * see `derivedDisposition`).
 */
export const REMOTE_OVERRIDES: Readonly<Partial<Record<ChannelMapMethod, Disposition>>> = {
  // The client's own event after a reconnect (no server channel)
  onReconnected: RUNNER,
}

/** The methods the desktop preload answers itself (no channel), each with why. */
export const PRELOAD_ONLY_DISPOSITIONS = {
  // The connection and the page (WEB-01's methods)
  getTransportConnectionState: BROWSER,
  onTransportConnectionStateChanged: BROWSER,
  reconnectTransport: BROWSER,
  isChannelAvailable: BROWSER,
  getRuntimeEnvironment: BROWSER,
  getSystemWarnings: BROWSER,
  getWindowVibrancy: BROWSER,
  changeLanguage: BROWSER,
  getFilePath: BROWSER,
  getDefaultZoomLevel: BROWSER,
  setConfirmDialogHandler: BROWSER,
  setFolderDialogHandler: BROWSER,
  setDefaultZoomLevel: { kind: 'hidden', reason: 'desktop-only', note: 'The browser\'s own zoom applies to the page.' },
  // Source sign-ins (WEB-16): a popup on the provider, back to platform-api's hosted callback (`source-oauth.ts`)
  performOAuth: BROWSER,
  // A file for the box of a chat that is too large for one message (`uploadLargeFileMethod`)
  uploadLargeFile: BROWSER,
  downloadFolder: BROWSER,
  submitOAuthCode: BROWSER,
  revealSessionPopup: { kind: 'hidden', reason: 'desktop-only', note: 'Session pop-up windows of the desktop app.' },
  showBrowserPanelMenu: { kind: 'hidden', reason: 'replaced-by-cloud', note: 'The Browser panel draws its own menu in the web app (WEB-08): reload, copy link, and open a public address in a new tab.' },
  removeWorkspace: { kind: 'hidden', reason: 'replaced-by-cloud', until: 'WEB-04', note: 'Cloud workspaces are removed in the workspace list.' },
  transferSessionToWorkspace: { kind: 'hidden', reason: 'replaced-by-cloud', note: 'Moving a session between workspaces on the computer.' },
  onTransferProgress: { kind: 'hidden', reason: 'replaced-by-cloud', note: 'Moving a session between workspaces on the computer.' },
  // HND-05: which of the desktop's workspaces is a cloud workspace opened from Nexgile Cloud; the web app is always in one
  getActiveCloudWorkspace: { kind: 'hidden', reason: 'desktop-only', note: 'Whether the desktop window shows a cloud workspace.' },
  onActiveCloudWorkspaceChanged: { kind: 'hidden', reason: 'desktop-only', note: 'Whether the desktop window shows a cloud workspace.' },
  getActiveCloudMember: { kind: 'hidden', reason: 'desktop-only', note: 'Who the person is in the cloud workspace of the desktop window; the web app\'s page knows it (`memberId`, `workspaceAccess`).' },
} as const satisfies Record<PreloadOnlyMethod, Disposition>

/**
 * Channels where this table knowingly differs from RUN-10's (channel → link to the comment on
 * RUN-10 that says why). The coverage test skips them, prints them, and fails once RUN-10 agrees.
 */
export const KNOWN_RUN10_DIFFERENCES: Readonly<Record<string, string>> = {}

/** What RUN-10's entry for a remote-eligible channel means for its method. */
export function derivedDisposition(channel: string): Disposition {
  const entry = cloudChannel(channel)
  // No entry: a channel of the client itself (`__transport:`), answered without the runner
  if (!entry) return RUNNER
  if (entry.host === 'runner') return entry.status === 'available' ? RUNNER : RUNNER_CHANNEL(entry.issue ?? 'RUN-10')
  if (entry.host === 'none') return DESKTOP_ONLY
  return LATER(entry.issue ?? 'WEB-02')
}

/** The channel a method calls, or undefined for the preload's own methods. */
export function methodChannel(method: string): string | undefined {
  return (CHANNEL_MAP as Record<string, { channel: string } | undefined>)[method]?.channel
}

/** The preload's own methods that subscribe (no channel-map entry says so). */
const PRELOAD_LISTENERS: ReadonlySet<string> = new Set(['onTransportConnectionStateChanged', 'onTransferProgress', 'onActiveCloudWorkspaceChanged'])

/** Whether the method subscribes to pushes (it returns an unsubscribe function). */
export function isListenerMethod(method: string): boolean {
  const entry = (CHANNEL_MAP as Record<string, { type: string } | undefined>)[method]
  return entry ? entry.type === 'listener' : PRELOAD_LISTENERS.has(method)
}

function withChannel(method: string, disposition: Disposition): Disposition {
  if (disposition.kind !== 'hidden' || disposition.reason !== 'runner-channel' || disposition.showWhenChannel) return disposition
  const channel = methodChannel(method)
  return channel ? { ...disposition, showWhenChannel: channel } : disposition
}

function assemble(): Readonly<Record<ApiMethod, Disposition>> {
  const table: Record<string, Disposition> = {}
  for (const [method, entry] of Object.entries(CHANNEL_MAP)) {
    const written = LOCAL_ONLY_DISPOSITIONS[method as ChannelMapMethod] ?? REMOTE_OVERRIDES[method as ChannelMapMethod]
    // A local-only method without a line stays out, so the coverage test names it
    if (!written && isLocalOnlyChannel(entry.channel)) continue
    table[method] = withChannel(method, written ?? derivedDisposition(entry.channel))
  }
  for (const [method, disposition] of Object.entries(PRELOAD_ONLY_DISPOSITIONS)) table[method] = disposition
  return table as Record<ApiMethod, Disposition>
}

/** Every method's disposition (see the top of this file). */
export const METHOD_DISPOSITIONS: Readonly<Record<ApiMethod, Disposition>> = assemble()
