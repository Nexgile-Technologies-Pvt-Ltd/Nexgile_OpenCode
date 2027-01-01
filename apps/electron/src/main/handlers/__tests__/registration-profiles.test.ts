import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test'
import { electronStub } from '../../__tests__/support/electron-stub'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'

const registeredChannels: string[] = []

mock.module('electron', () => ({
  ...electronStub,
  ipcMain: {
    handle: () => {},
    on: () => {},
  },
  app: {
    isPackaged: false,
    getAppPath: () => '/',
    quit: () => {},
    dock: { setIcon: () => {}, setBadge: () => {} },
  },
  nativeTheme: { shouldUseDarkColors: false },
  nativeImage: {
    createFromPath: () => ({ isEmpty: () => true }),
    createFromDataURL: () => ({}),
  },
  dialog: {
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showMessageBox: async () => ({ response: 0 }),
  },
  shell: {
    openExternal: async () => {},
    openPath: async () => '',
    showItemInFolder: () => {},
  },
  BrowserWindow: {
    fromWebContents: () => null,
    getFocusedWindow: () => null,
    getAllWindows: () => [],
  },
  BrowserView: class {},
  Menu: {
    buildFromTemplate: () => ({ popup: () => {} }),
  },
  session: {},
}))
// Put the stub back for the files that run after this one in the same `bun test` (DSK-13)
afterAll(() => {
  mock.module('electron', () => electronStub)
})

function createMockServer(): RpcServer {
  return {
    handle(channel: string, _handler: unknown) {
      registeredChannels.push(channel)
    },
    push() {},
    async invokeClient() {},
    hasClientCapability() { return false },
    findClientsWithCapability() { return [] },
  }
}

function createMockDeps(): HandlerDeps {
  return {
    // Handlers that listen for the end of a chat (WIS-7), or wait until the chats are loaded (plugins of an organisation), ask for this at registration; nothing ends or is loaded here.
    sessionManager: { onSessionComplete: () => () => {}, waitForSessionsLoaded: () => new Promise<void>(() => {}) } as unknown as HandlerDeps['sessionManager'],
    platform: {
      appRootPath: '',
      resourcesPath: '',
      isPackaged: false,
      appVersion: '0.0.0-test',
      isDebugMode: true,
      logger: console,
      imageProcessor: {
        getMetadata: async () => null,
        process: async () => Buffer.from(''),
      },
    },
    windowManager: {} as HandlerDeps['windowManager'],
    browserPaneManager: {
      onStateChange: () => {},
      onRemoved: () => {},
      onInteracted: () => {},
    } as unknown as NonNullable<HandlerDeps['browserPaneManager']>,
    oauthFlowStore: {
      store: () => {},
      getByState: () => null,
      remove: () => {},
      cleanup: () => {},
      dispose: () => {},
      size: 0,
    } as unknown as HandlerDeps['oauthFlowStore'],
  }
}

async function getExpectedCoreChannels(): Promise<Set<string>> {
  // Core handler channels (now in server-core)
  const [
    auth,
    automations,
    files,
    hooks,
    labels,
    llm,
    oauth,
    pages,
    projects,
    threads,
    sessions,
    settings,
    skills,
    plugins,
    catalog,
    mcpConfig,
    mcpServers,
    specs,
    steering,
    claudeCodeSync,
    sources,
    statuses,
    system,
    tasks,
    workspace,
    onboarding,
    resources,
    review,
    transfer,
    decisions,
    prWatch,
    codingRepos,
    telemetry,
    managedSettings,
    account,
    office,
    workbench,
    workbenchSearch,
    chatContext,
    sourceControl,
    customAgents,
    steeringDocs,
    modes,
    artifacts,
    designSystem,
    specAgentJobs,
    specAgentChat,
    specTestExecution,
    threadsWorkItems,
    threadsWaits,
    threadsOutside,
    repositorySurvey,
    allWork,
    chatToCloud,
    localFolders,
    setupImport,
    chatToComputer,
    terminalProgram,
    memoryTidy,
    lookBack,
    workItems,
    cloudSpecs,
    coworkSpecs,
  ] = await Promise.all([
    import('@nexgile/server-core/handlers/rpc/auth'),
    import('@nexgile/server-core/handlers/rpc/automations'),
    import('@nexgile/server-core/handlers/rpc/files'),
    import('@nexgile/server-core/handlers/rpc/hooks'),
    import('@nexgile/server-core/handlers/rpc/labels'),
    import('@nexgile/server-core/handlers/rpc/llm-connections'),
    import('@nexgile/server-core/handlers/rpc/oauth'),
    import('@nexgile/server-core/handlers/rpc/pages'),
    import('@nexgile/server-core/handlers/rpc/projects'),
    import('@nexgile/server-core/handlers/rpc/threads'),
    import('@nexgile/server-core/handlers/rpc/sessions'),
    import('@nexgile/server-core/handlers/rpc/settings'),
    import('@nexgile/server-core/handlers/rpc/skills'),
    import('@nexgile/server-core/handlers/rpc/plugins'),
    import('@nexgile/server-core/handlers/rpc/catalog'),
    import('@nexgile/server-core/handlers/rpc/mcp-config'),
    import('@nexgile/server-core/handlers/rpc/mcp-servers'),
    import('@nexgile/server-core/handlers/rpc/specs'),
    import('@nexgile/server-core/handlers/rpc/steering'),
    import('@nexgile/server-core/handlers/rpc/claude-code-sync'),
    import('@nexgile/server-core/handlers/rpc/sources'),
    import('@nexgile/server-core/handlers/rpc/statuses'),
    import('@nexgile/server-core/handlers/rpc/system'),
    import('@nexgile/server-core/handlers/rpc/tasks'),
    import('@nexgile/server-core/handlers/rpc/workspace'),
    import('@nexgile/server-core/handlers/rpc/onboarding'),
    import('@nexgile/server-core/handlers/rpc/resources'),
    import('@nexgile/server-core/handlers/rpc/review'),
    import('@nexgile/server-core/handlers/rpc/transfer'),
    import('@nexgile/server-core/handlers/rpc/decisions'),
    import('@nexgile/server-core/handlers/rpc/pr-watch'),
    import('@nexgile/server-core/handlers/rpc/coding-repos'),
    import('@nexgile/server-core/handlers/rpc/telemetry'),
    import('@nexgile/server-core/handlers/rpc/managed-settings'),
    import('@nexgile/server-core/handlers/rpc/account'),
    import('@nexgile/server-core/handlers/rpc/office'),
    import('@nexgile/server-core/handlers/rpc/workbench'),
    import('@nexgile/server-core/handlers/rpc/workbench-search'),
    import('@nexgile/server-core/handlers/rpc/chat-context'),
    import('@nexgile/server-core/handlers/rpc/source-control'),
    import('@nexgile/server-core/handlers/rpc/custom-agents'),
    import('@nexgile/server-core/handlers/rpc/steering-docs'),
    import('@nexgile/server-core/handlers/rpc/modes'),
    import('@nexgile/server-core/handlers/rpc/artifacts'),
    import('@nexgile/server-core/handlers/rpc/design-system'),
    import('@nexgile/server-core/handlers/rpc/spec-agent-jobs'),
    import('@nexgile/server-core/handlers/rpc/spec-agent-chat'),
    import('@nexgile/server-core/handlers/rpc/spec-test-execution'),
    import('@nexgile/server-core/handlers/rpc/threads-work-items'),
    import('@nexgile/server-core/handlers/rpc/threads-waits'),
    import('@nexgile/server-core/handlers/rpc/threads-outside'),
    import('@nexgile/server-core/handlers/rpc/repository-survey'),
    import('@nexgile/server-core/handlers/rpc/all-work'),
    import('@nexgile/server-core/handlers/rpc/chat-to-cloud'),
    import('@nexgile/server-core/handlers/rpc/local-folders'),
    import('@nexgile/server-core/handlers/rpc/setup-import'),
    import('@nexgile/server-core/handlers/rpc/chat-to-computer'),
    import('@nexgile/server-core/handlers/rpc/terminal-program'),
    import('@nexgile/server-core/handlers/rpc/memory-tidy'),
    import('@nexgile/server-core/handlers/rpc/look-back'),
    // HND-03: the desktop's Work items and its Nexgile Cloud sign-in
    import('@nexgile/server-core/handlers/rpc/work-items'),
    import('@nexgile/server-core/handlers/rpc/cloud-specs'),
    import('@nexgile/server-core/handlers/rpc/cowork-specs'),
  ])

  return new Set([
    ...auth.HANDLED_CHANNELS,
    ...automations.HANDLED_CHANNELS,
    ...files.HANDLED_CHANNELS,
    ...hooks.HANDLED_CHANNELS,
    ...labels.HANDLED_CHANNELS,
    ...llm.HANDLED_CHANNELS,
    ...oauth.HANDLED_CHANNELS,
    ...projects.HANDLED_CHANNELS,
    ...threads.HANDLED_CHANNELS,
    ...pages.HANDLED_CHANNELS,
    ...sessions.HANDLED_CHANNELS,
    ...settings.HANDLED_CHANNELS,
    ...skills.HANDLED_CHANNELS,
    ...plugins.HANDLED_CHANNELS,
    ...catalog.HANDLED_CHANNELS,
    ...mcpConfig.HANDLED_CHANNELS,
    ...mcpServers.HANDLED_CHANNELS,
    ...specs.HANDLED_CHANNELS,
    ...specAgentJobs.HANDLED_CHANNELS,
    ...specAgentChat.HANDLED_CHANNELS,
    ...specTestExecution.HANDLED_CHANNELS,
    ...threadsWorkItems.HANDLED_CHANNELS,
    ...threadsWaits.HANDLED_CHANNELS,
    ...threadsOutside.HANDLED_CHANNELS,
    ...repositorySurvey.HANDLED_CHANNELS,
    ...allWork.HANDLED_CHANNELS,
    ...chatToCloud.HANDLED_CHANNELS,
    ...localFolders.HANDLED_CHANNELS,
    ...setupImport.HANDLED_CHANNELS,
    ...chatToComputer.HANDLED_CHANNELS,
    ...terminalProgram.HANDLED_CHANNELS,
    ...memoryTidy.HANDLED_CHANNELS,
    ...lookBack.HANDLED_CHANNELS,
    ...workItems.HANDLED_CHANNELS,
    ...cloudSpecs.HANDLED_CHANNELS,
    ...coworkSpecs.HANDLED_CHANNELS,
    ...steering.HANDLED_CHANNELS,
    ...claudeCodeSync.HANDLED_CHANNELS,
    ...sources.HANDLED_CHANNELS,
    ...statuses.HANDLED_CHANNELS,
    ...system.CORE_HANDLED_CHANNELS,
    ...tasks.HANDLED_CHANNELS,
    ...workspace.CORE_HANDLED_CHANNELS,
    ...onboarding.HANDLED_CHANNELS,
    ...resources.HANDLED_CHANNELS,
    ...review.HANDLED_CHANNELS,
    ...transfer.HANDLED_CHANNELS,
    ...decisions.HANDLED_CHANNELS,
    ...prWatch.HANDLED_CHANNELS,
    ...codingRepos.HANDLED_CHANNELS,
    ...telemetry.HANDLED_CHANNELS,
    ...managedSettings.HANDLED_CHANNELS,
    ...account.HANDLED_CHANNELS,
    ...office.HANDLED_CHANNELS,
    ...workbench.HANDLED_CHANNELS,
    ...workbenchSearch.HANDLED_CHANNELS,
    ...chatContext.HANDLED_CHANNELS,
    ...sourceControl.HANDLED_CHANNELS,
    ...customAgents.HANDLED_CHANNELS,
    ...steeringDocs.HANDLED_CHANNELS,
    ...modes.HANDLED_CHANNELS,
    ...artifacts.HANDLED_CHANNELS,
    ...designSystem.HANDLED_CHANNELS,
  ])
}

async function getExpectedGuiChannels(): Promise<Set<string>> {
  const [browser, browserCookies, chromeBrowser, browserWorkflows, system, workspace, settings, audit, terminal, debug, lsp, browserSettings, codeCompletion] = await Promise.all([
    import('../browser'),
    import('../browser-cookies'),
    import('../chrome-browser'),
    import('../browser-workflows'),
    import('../system'),
    import('../workspace'),
    import('../settings'),
    import('../audit'),
    import('../terminal'),
    import('../debug'),
    import('../lsp'),
    import('../browser-settings'),
    import('../code-completion'),
  ])

  return new Set([
    ...browser.HANDLED_CHANNELS,
    ...browserSettings.HANDLED_CHANNELS,
    ...browserCookies.HANDLED_CHANNELS,
    ...chromeBrowser.HANDLED_CHANNELS,
    ...browserWorkflows.HANDLED_CHANNELS,
    ...system.GUI_HANDLED_CHANNELS,
    ...workspace.GUI_HANDLED_CHANNELS,
    ...settings.GUI_HANDLED_CHANNELS,
    ...audit.GUI_HANDLED_CHANNELS,
    ...terminal.HANDLED_CHANNELS,
    ...debug.HANDLED_CHANNELS,
    ...lsp.HANDLED_CHANNELS,
    ...codeCompletion.HANDLED_CHANNELS,
  ])
}

describe('RPC handler profile registration', () => {
  beforeEach(() => {
    registeredChannels.length = 0
  })

  it('registerCoreRpcHandlers registers only core channels', async () => {
    const expected = await getExpectedCoreChannels()
    const { registerCoreRpcHandlers } = await import('../index')

    registerCoreRpcHandlers(createMockServer(), createMockDeps())

    const actual = new Set(registeredChannels.filter(ch => ch.includes(':')))
    expect([...expected].filter(ch => !actual.has(ch))).toEqual([])
    expect([...actual].filter(ch => !expected.has(ch))).toEqual([])
  })

  it('registerGuiRpcHandlers registers only gui channels', async () => {
    const expected = await getExpectedGuiChannels()
    const { registerGuiRpcHandlers } = await import('../index')

    registerGuiRpcHandlers(createMockServer(), createMockDeps())

    const actual = new Set(registeredChannels.filter(ch => ch.includes(':')))
    expect([...expected].filter(ch => !actual.has(ch))).toEqual([])
    expect([...actual].filter(ch => !expected.has(ch))).toEqual([])
  })
})
