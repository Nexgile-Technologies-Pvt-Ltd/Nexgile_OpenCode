/**
 * The test host (FND-03): the whole app in a plain browser with nothing behind it. The client API
 * is the real one (`buildClientApi` over `CHANNEL_MAP`) on an in-memory RPC client that answers
 * the calls the app shell makes at start with fixed data (`TEST_HOST_ANSWERS`), a console logger,
 * a crash reporter that sends nothing, every desktop-only capability off, `kind: 'test'` and
 * `filesPlatform: 'posix'`. It makes no network request.
 *
 * Used by the browser bundle check (scripts/check-app-ui-browser.ts, through ./entry.tsx) and the
 * browser smoke test (./mount.browser.test.ts).
 */
import { buildClientApi } from '../../../transport/build-api'
import { CHANNEL_MAP } from '../../../transport/channel-map'
import { RPC_CHANNELS, type ElectronAPI } from '../../../shared/types'
import { resolveArtifactsPolicy, type ArtifactsUserSettings } from '@nexgile/shared/artifacts/policy'
import { normalizeThreadsSettings } from '@nexgile/shared/threads/settings'
import { EMPTY_MANAGED_SETTINGS_STATE } from '@nexgile/shared/managed-settings/types'
import { DEFAULT_COMPUTER_USE_SETTINGS } from '@nexgile/shared/computer-use/types'
import { createConsoleLogger, NOOP_CRASH_REPORTER } from '../console'
import type { AppHost, CrashReporter, FilesPlatform, HostCapabilities, HostLogger, WorkspaceAccess } from '../types'
import type { ActionOverrides } from '../../actions/registry'
import { channelMinRole } from '../channel-roles'
import { InMemoryRpcClient, type TestAnswer } from './rpc-stub'

export { InMemoryRpcClient, type TestAnswer } from './rpc-stub'

export const TEST_WORKSPACE_ID = 'test-workspace'
const TEST_WORKSPACE_ROOT = '/workspaces/test-workspace'
const TEST_HOME_DIR = '/home/test'
const TEST_CONFIG_DIR = `${TEST_HOME_DIR}/.nexgile-opencode`

/** The test host's capabilities: every desktop-only feature off; no method or settings page hidden. */
export const TEST_CAPABILITIES: HostCapabilities = Object.freeze({
  kind: 'test',
  localFolders: false,
  nativeDialogs: false,
  browserPane: false,
  terminal: false,
  languageServers: false,
  debugger: false,
  editorExtensions: false,
  officeAddins: false,
  windowControls: false,
  appUpdates: false,
  osNotifications: false,
  computerUse: false,
  localOAuthCallback: false,
  localSpeechModel: false,
  providerHost: 'desktop',
  browserPageView: 'native',
  isMethodAvailable: () => true,
  isSettingsPageAvailable: () => true,
})

const NOW = Date.UTC(2026, 10, 29, 12, 0, 0)
let createdSessions = 0

/** Settings > Artifacts as a new install has them (every switch on, no type off). */
const DEFAULT_ARTIFACTS_SETTINGS: ArtifactsUserSettings = { enabled: true, autoCreate: true, capabilities: true, ai: true, renderCheck: true, typesOff: [], keepVersions: null, thumbnails: true }

/**
 * Fixed answers for the calls the app shell makes at start: one workspace, fully set up, no chats,
 * no AI connection. Found by mounting the shell in the smoke test and answering each channel the
 * stub logged as unanswered.
 */
export const TEST_HOST_ANSWERS: Record<string, TestAnswer> = {
  [RPC_CHANNELS.window.GET_WORKSPACE]: TEST_WORKSPACE_ID,
  [RPC_CHANNELS.onboarding.GET_AUTH_STATE]: {
    authState: {},
    setupNeeds: { needsBillingConfig: false, needsCredentials: false, isFullyConfigured: true },
  },
  [RPC_CHANNELS.workspaces.GET]: [
    { id: TEST_WORKSPACE_ID, name: 'Test workspace', slug: 'test-workspace', rootPath: TEST_WORKSPACE_ROOT, createdAt: NOW, lastAccessedAt: NOW },
  ],
  [RPC_CHANNELS.sessions.GET]: [],
  // The shell opens a new chat when there is none: it gets an empty one
  [RPC_CHANNELS.sessions.CREATE]: (workspaceId: string) => ({
    id: `test-session-${++createdSessions}`,
    workspaceId,
    workspaceName: 'Test workspace',
    createdAt: NOW,
    lastMessageAt: NOW,
    messages: [],
    isProcessing: false,
  }),
  [RPC_CHANNELS.llmConnections.LIST_WITH_STATUS]: [],
  [RPC_CHANNELS.drafts.GET_ALL]: {},
  [RPC_CHANNELS.notification.GET_ENABLED]: false,
  [RPC_CHANNELS.system.IS_DEBUG_MODE]: false,
  [RPC_CHANNELS.update.GET_INFO]: { available: false, currentVersion: '0.0.0-test', latestVersion: null, downloadState: 'idle', downloadProgress: 0 },
  [RPC_CHANNELS.gitbash.CHECK]: { found: false, path: null, platform: 'linux' },
  [RPC_CHANNELS.artifacts.GET_POLICY]: {
    policy: resolveArtifactsPolicy(DEFAULT_ARTIFACTS_SETTINGS),
    settings: DEFAULT_ARTIFACTS_SETTINGS,
    managedEntries: [],
  },
  [RPC_CHANNELS.theme.GET_COLOR_THEME]: 'default',
  [RPC_CHANNELS.theme.GET_APP]: null,
  [RPC_CHANNELS.theme.GET_SYSTEM_PREFERENCE]: false,
  [RPC_CHANNELS.theme.GET_WORKSPACE_COLOR_THEME]: null,
  [RPC_CHANNELS.system.HOME_DIR]: TEST_HOME_DIR,
  [RPC_CHANNELS.privacy.GET_CRASH_REPORTING]: { consent: 'unset', available: false, privacyPolicyUrl: '' },
  // Settings > App (the page the smoke test opens)
  [RPC_CHANNELS.notification.GET_TYPES]: { needsInput: true, success: true, failure: true },
  [RPC_CHANNELS.power.GET_KEEP_AWAKE]: false,
  [RPC_CHANNELS.settings.GET_NETWORK_PROXY]: undefined,
  [RPC_CHANNELS.background.GET_SETTINGS]: { keepRunningInBackground: false, launchAtLogin: false, schedulesPaused: false },
  [RPC_CHANNELS.update.GET_CHANNEL]: { channel: 'stable', managed: false },
  [RPC_CHANNELS.update.LIST_VERSIONS]: { currentVersion: '0.0.0-test', versions: [] },
  [RPC_CHANNELS.update.GET_DISMISSED]: null,
  [RPC_CHANNELS.privacy.GET_CREDENTIAL_STORAGE]: null,
  [RPC_CHANNELS.sandbox.GET_SETTINGS]: null,
  [RPC_CHANNELS.sandbox.GET_STATUS]: null,
  [RPC_CHANNELS.tools.GET_COMPUTER_USE_SETTINGS]: DEFAULT_COMPUTER_USE_SETTINGS,
  [RPC_CHANNELS.tools.GET_CODE_GRAPH_SETTINGS]: { available: true, enabled: true },
  // A workspace whose screen is switched off (MCH-7)
  [RPC_CHANNELS.screen.STATE]: { status: 'off', size: { width: 1440, height: 900 }, programs: [] },
  // And whose phones are (MCH-8)
  [RPC_CHANNELS.phone.STATE]: { status: 'off', phones: [] },
  // And that does not look back at its chats (WIS-6)
  [RPC_CHANNELS.lookBack.GET_STATE]: null,
  [RPC_CHANNELS.releaseNotes.GET_LATEST_VERSION]: undefined,
  [RPC_CHANNELS.deeplink.LISTENER_READY]: [],
  [RPC_CHANNELS.keybindings.GET]: { path: `${TEST_CONFIG_DIR}/keybindings.json`, overrides: {}, issues: [], editable: false },
  [RPC_CHANNELS.coworkSpecs.GET_STATUS]: { state: 'none', offBy: null, projects: [] },
  [RPC_CHANNELS.threads.GET_SETTINGS]: normalizeThreadsSettings(undefined),
  [RPC_CHANNELS.rtk.GET_ENABLED]: false,
  [RPC_CHANNELS.rtk.GET_STATUS]: { installed: false, path: null, version: null, outdated: false, minSafeVersion: '0.0.0', foundPath: null, updateCommand: '' },
  [RPC_CHANNELS.extensions.GET_STATE]: {
    extensions: [],
    registryUrl: 'https://open-vsx.org',
    policy: { sources: [] },
    host: 'stopped',
    fileTypes: { extensions: [], filenames: [] },
  },
  [RPC_CHANNELS.extensions.SET_WORKSPACE_FOLDERS]: undefined,
  // The workspace's contents: all empty
  [RPC_CHANNELS.sessions.GET_UNREAD_SUMMARY]: { totalUnreadSessions: 0, byWorkspace: {}, hasUnreadByWorkspace: {} },
  [RPC_CHANNELS.workspace.SETTINGS_GET]: null,
  [RPC_CHANNELS.projects.GET]: [],
  [RPC_CHANNELS.pages.GET]: [],
  [RPC_CHANNELS.artifacts.LIST]: [],
  [RPC_CHANNELS.sources.GET]: [],
  [RPC_CHANNELS.skills.GET]: [],
  [RPC_CHANNELS.skills.MCP_LIST]: [],
  [RPC_CHANNELS.mcpConfig.PROJECT_LIST]: [],
  [RPC_CHANNELS.specs.LIST]: { projectRoot: TEST_WORKSPACE_ROOT, isWorkspaceFolder: true, specs: [] },
  [RPC_CHANNELS.labels.LIST]: [],
  [RPC_CHANNELS.views.LIST]: [],
  // A new workspace's statuses (getDefaultStatusConfig in @nexgile/shared/statuses/storage, which reads files)
  [RPC_CHANNELS.statuses.LIST]: [
    { id: 'backlog', label: 'Backlog', category: 'open', isFixed: false, isDefault: true, order: 0 },
    { id: 'todo', label: 'Todo', category: 'open', isFixed: true, isDefault: false, order: 1 },
    { id: 'needs-review', label: 'Needs Review', category: 'open', isFixed: false, isDefault: true, order: 2 },
    { id: 'done', label: 'Done', category: 'closed', isFixed: true, isDefault: false, order: 3 },
    { id: 'cancelled', label: 'Cancelled', category: 'closed', isFixed: true, isDefault: false, order: 4 },
  ],
  [RPC_CHANNELS.automations.GET]: null,
  [RPC_CHANNELS.automations.GET_LAST_EXECUTED]: {},
  // The new chat's composer, as a new install has it (packages/agent-resources/resources/config-defaults.json)
  [RPC_CHANNELS.sessions.COMMAND]: undefined,
  [RPC_CHANNELS.sessions.GET_PENDING_PLAN_EXECUTION]: null,
  [RPC_CHANNELS.workspace.READ_IMAGE]: null,
  [RPC_CHANNELS.window.GET_FOCUS_STATE]: true,
  [RPC_CHANNELS.managedSettings.GET]: EMPTY_MANAGED_SETTINGS_STATE,
  [RPC_CHANNELS.caching.GET_ENABLE_1M_CONTEXT]: false,
  [RPC_CHANNELS.input.GET_AUTO_CAPITALISATION]: false,
  [RPC_CHANNELS.input.GET_SPELL_CHECK]: false,
  [RPC_CHANNELS.input.GET_PROMPT_HINTS]: false,
  [RPC_CHANNELS.input.GET_SEND_MESSAGE_KEY]: 'enter',
  [RPC_CHANNELS.preferences.READ]: { content: '', exists: false, path: `${TEST_CONFIG_DIR}/preferences.json` },
  [RPC_CHANNELS.hooks.GET_TRUST]: { projectRoot: TEST_WORKSPACE_ROOT, folderTrusted: true, never: false, hooks: [] },
  [RPC_CHANNELS.plugins.LIST_INVOCATIONS]: [],
  [RPC_CHANNELS.customAgents.LIST]: {
    agents: [],
    issues: [],
    defaultAgentId: 'default',
    userAgentsDir: `${TEST_CONFIG_DIR}/agents`,
    workspaceAgentsDir: `${TEST_WORKSPACE_ROOT}/agents`,
  },
  [RPC_CHANNELS.steering.LIST]: {
    projectRoot: TEST_WORKSPACE_ROOT,
    workspaceDir: `${TEST_WORKSPACE_ROOT}/.nexgile/steering`,
    globalDir: `${TEST_CONFIG_DIR}/steering`,
    projectTrusted: true,
    files: [],
  },
  [RPC_CHANNELS.modes.LIST]: {
    customModes: [],
    modePrompts: {},
    customInstructions: '',
    folder: TEST_WORKSPACE_ROOT,
    folderTrusted: true,
    globalModesPath: `${TEST_CONFIG_DIR}/custom_modes.yaml`,
    folderModesPath: `${TEST_WORKSPACE_ROOT}/.nexgilemodes`,
    errors: [],
    warnings: [],
    definitions: {},
  },
}

export interface TestHostOptions {
  /** Answers added to (or replacing) `TEST_HOST_ANSWERS`, by channel. */
  answers?: Record<string, TestAnswer>
  capabilities?: Partial<HostCapabilities>
  logger?: HostLogger
  crash?: CrashReporter
  filesPlatform?: FilesPlatform
  hotkeyDefaults?: ActionOverrides
  /** The person's role in the workspace (WEB-05); unset reads as `'owner'`, as on the desktop. */
  workspaceAccess?: WorkspaceAccess
  /** With `workspaceAccess`: what an own role of the organisation lets them do there (CTL-3); unset: all that the role allows. */
  workspaceRights?: readonly string[]
  /** Client methods replaced on the API. */
  api?: Partial<ElectronAPI>
}

export type TestHost = AppHost & { rpc: InMemoryRpcClient }

export function createTestHost(options: TestHostOptions = {}): TestHost {
  const logger = options.logger ?? createConsoleLogger()
  const rpc = new InMemoryRpcClient({ ...TEST_HOST_ANSWERS, ...options.answers }, logger)
  const api = buildClientApi(rpc, CHANNEL_MAP, channel => rpc.isChannelAvailable(channel)) as ElectronAPI & Record<string, unknown>

  // The client methods the desktop preload adds itself (they are no RPC channel), answered as a
  // browser with no app behind it would
  Object.assign(api, {
    getRuntimeEnvironment: () => 'web' as const,
    setConfirmDialogHandler: () => {},
    getTransportConnectionState: async () => ({ mode: 'local', status: 'connected', url: 'memory://test-host', attempt: 0, updatedAt: NOW }),
    onTransportConnectionStateChanged: () => () => {},
    reconnectTransport: async () => {},
    getSystemWarnings: async () => ({ vcredistMissing: false }),
    getWindowVibrancy: () => null,
    sessionPopupName: undefined,
    revealSessionPopup: () => {},
    changeLanguage: async () => {},
    getFilePath: () => null,
    getDefaultZoomLevel: async () => 0,
    setDefaultZoomLevel: async () => {},
    onTransferProgress: () => () => {},
  })
  if (options.api) Object.assign(api, options.api)

  const capabilities: HostCapabilities = options.capabilities ? Object.freeze({ ...TEST_CAPABILITIES, ...options.capabilities }) : TEST_CAPABILITIES

  return {
    api,
    capabilities,
    logger,
    crash: options.crash ?? NOOP_CRASH_REPORTER,
    filesPlatform: options.filesPlatform ?? 'posix',
    ...(options.hotkeyDefaults ? { hotkeyDefaults: options.hotkeyDefaults } : {}),
    ...(options.workspaceAccess ? { workspaceAccess: options.workspaceAccess, minRoleOf: channelMinRole } : {}),
    ...(options.workspaceRights ? { workspaceRights: options.workspaceRights } : {}),
    rpc,
  }
}
