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
  // Minimal stubs for symbols imported by IPC domain modules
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

async function getExpectedChannels(): Promise<Set<string>> {
  // Core handler channels (now in server-core)
  const [
    auth,
    automations,
    files,
    hooks,
    labels,
    llm,
    oauth,
    sessions,
    coreSettings,
    skills,
    plugins,
    catalog,
    mcpConfig,
    mcpServers,
    specs,
    steering,
    steeringDocs,
    customAgents,
    claudeCodeSync,
    sources,
    statuses,
    coreSystem,
    coreWorkspace,
    onboarding,
    resources,
    review,
    transfer,
    tasks,
    projects,
    threads,
    pages,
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
    import('@nexgile/server-core/handlers/rpc/sessions'),
    import('@nexgile/server-core/handlers/rpc/settings'),
    import('@nexgile/server-core/handlers/rpc/skills'),
    import('@nexgile/server-core/handlers/rpc/plugins'),
    import('@nexgile/server-core/handlers/rpc/catalog'),
    import('@nexgile/server-core/handlers/rpc/mcp-config'),
    import('@nexgile/server-core/handlers/rpc/mcp-servers'),
    import('@nexgile/server-core/handlers/rpc/specs'),
    import('@nexgile/server-core/handlers/rpc/steering'),
    import('@nexgile/server-core/handlers/rpc/steering-docs'),
    import('@nexgile/server-core/handlers/rpc/custom-agents'),
    import('@nexgile/server-core/handlers/rpc/claude-code-sync'),
    import('@nexgile/server-core/handlers/rpc/sources'),
    import('@nexgile/server-core/handlers/rpc/statuses'),
    import('@nexgile/server-core/handlers/rpc/system'),
    import('@nexgile/server-core/handlers/rpc/workspace'),
    import('@nexgile/server-core/handlers/rpc/onboarding'),
    import('@nexgile/server-core/handlers/rpc/resources'),
    import('@nexgile/server-core/handlers/rpc/review'),
    import('@nexgile/server-core/handlers/rpc/transfer'),
    import('@nexgile/server-core/handlers/rpc/tasks'),
    import('@nexgile/server-core/handlers/rpc/projects'),
    import('@nexgile/server-core/handlers/rpc/threads'),
    import('@nexgile/server-core/handlers/rpc/pages'),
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

  // GUI handler channels (remain in electron)
  const [browser, browserCookies, chromeBrowser, browserWorkflows, guiSystem, guiWorkspace, guiSettings, guiAudit, terminal, debug, lsp, browserSettings, codeCompletion] = await Promise.all([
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
    ...auth.HANDLED_CHANNELS,
    ...automations.HANDLED_CHANNELS,
    ...files.HANDLED_CHANNELS,
    ...hooks.HANDLED_CHANNELS,
    ...labels.HANDLED_CHANNELS,
    ...llm.HANDLED_CHANNELS,
    ...oauth.HANDLED_CHANNELS,
    ...sessions.HANDLED_CHANNELS,
    ...coreSettings.HANDLED_CHANNELS,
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
    ...steeringDocs.HANDLED_CHANNELS,
    ...customAgents.HANDLED_CHANNELS,
    ...claudeCodeSync.HANDLED_CHANNELS,
    ...sources.HANDLED_CHANNELS,
    ...statuses.HANDLED_CHANNELS,
    ...coreSystem.CORE_HANDLED_CHANNELS,
    ...coreWorkspace.CORE_HANDLED_CHANNELS,
    ...onboarding.HANDLED_CHANNELS,
    ...resources.HANDLED_CHANNELS,
    ...review.HANDLED_CHANNELS,
    ...transfer.HANDLED_CHANNELS,
    ...tasks.HANDLED_CHANNELS,
    ...projects.HANDLED_CHANNELS,
    ...threads.HANDLED_CHANNELS,
    ...pages.HANDLED_CHANNELS,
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
    ...modes.HANDLED_CHANNELS,
    ...artifacts.HANDLED_CHANNELS,
    ...designSystem.HANDLED_CHANNELS,
    ...browser.HANDLED_CHANNELS,
    ...browserCookies.HANDLED_CHANNELS,
    ...chromeBrowser.HANDLED_CHANNELS,
    ...browserWorkflows.HANDLED_CHANNELS,
    ...browserSettings.HANDLED_CHANNELS,
    ...codeCompletion.HANDLED_CHANNELS,
    ...guiSystem.GUI_HANDLED_CHANNELS,
    ...guiWorkspace.GUI_HANDLED_CHANNELS,
    ...guiSettings.GUI_HANDLED_CHANNELS,
    ...guiAudit.GUI_HANDLED_CHANNELS,
    ...terminal.HANDLED_CHANNELS,
    ...debug.HANDLED_CHANNELS,
    ...lsp.HANDLED_CHANNELS,
  ])
}

describe('RPC handler registration', () => {
  beforeEach(() => {
    registeredChannels.length = 0
  })

  it('registers all declared handled channels exactly once', async () => {
    const expected = await getExpectedChannels()
    const { registerAllRpcHandlers } = await import('../index')

    registerAllRpcHandlers(createMockServer(), createMockDeps())

    const appChannels = registeredChannels.filter(ch => ch.includes(':'))
    const actual = new Set(appChannels)

    const missing = [...expected].filter(ch => !actual.has(ch)).sort()
    const unexpected = [...actual].filter(ch => !expected.has(ch)).sort()

    expect(missing).toEqual([])
    expect(unexpected).toEqual([])

    // Check for duplicates
    const counts = new Map<string, number>()
    for (const ch of appChannels) {
      counts.set(ch, (counts.get(ch) ?? 0) + 1)
    }
    const duplicates = [...counts.entries()]
      .filter(([, count]) => count > 1)
      .map(([channel, count]) => `${channel} (${count}x)`)
      .sort()

    expect(duplicates).toEqual([])
  })

  it('registers no codebaseIndex handler: the hosted code index is the cloud runner\'s only (SAG-07)', async () => {
    const { registerAllRpcHandlers } = await import('../index')
    registerAllRpcHandlers(createMockServer(), createMockDeps())
    expect(registeredChannels.filter(ch => ch.startsWith('codebaseIndex:'))).toEqual([])
    expect(registeredChannels).toContain('chatContext:resolve')
  })

  it('keeps onboarding channels in registration coverage', async () => {
    const { HANDLED_CHANNELS } = await import('@nexgile/server-core/handlers/rpc/onboarding')
    const { registerAllRpcHandlers } = await import('../index')

    registerAllRpcHandlers(createMockServer(), createMockDeps())

    const actual = new Set(registeredChannels)
    const missingOnboarding = HANDLED_CHANNELS.filter(ch => !actual.has(ch))

    expect(missingOnboarding).toEqual([])
  })
})
