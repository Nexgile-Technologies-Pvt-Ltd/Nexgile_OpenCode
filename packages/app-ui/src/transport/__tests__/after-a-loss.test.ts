/** What a window hears once its connection is back after a long loss (after-a-loss.ts). */
import { describe, expect, test } from 'bun:test'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { listeningAfterALoss, SAID_AGAIN } from '../after-a-loss'
import { buildClientApi } from '../build-api'
import { CHANNEL_MAP } from '../channel-map'

/**
 * Events that are not said again, and why. A new event belongs here or into `SAID_AGAIN`: what does a part of the window
 * show that only this event changes, and who tells it after a night with the lid closed?
 */
const BY_ITSELF: Record<string, string> = {
  // Whoever listens reads again when the connection is back (`useKeptRead`, `useReconnectCount`, `onReconnected`)
  onSessionEvent: 'App: the list of chats, the open chat and those at work', onUnreadSummaryChanged: 'App: the list of chats', onSessionFilesChanged: 'SessionFilesSection',
  onManagedSettingsChanged: 'useManagedSettings', onPrWatchChanged: 'usePrWatch', onTaskLimitsChanged: 'useTaskLimits', onMemoryTidyChanged: 'use-tidy', onLookBackChanged: 'use-look-back',
  onWorkbenchFilesChanged: 'Workbench', onWorkbenchFoldersChanged: 'ExplorerView', 'threads.onChanged': 'each list of threads', onArtifactsChanged: 'useArtifacts, ArtifactView',
  'terminal.onListChanged': 'TerminalDock', 'terminal.onData': 'terminal-attachment', 'terminal.onExit': 'terminal-attachment', 'debug.onState': 'useDebugCommands',
  'lsp.onDiagnostics': 'language-client', 'lsp.onStatus': 'language-client', 'browserPane.onStateChanged': 'useBrowserPaneSync, BrowserDock', 'browserPane.onRemoved': 'useBrowserPaneSync, BrowserDock',
  'screen.onStateChanged': 'useWorkspaceScreenSync', 'screen.onThreadStateChanged': 'useWorkspaceScreenSync', 'phone.onStateChanged': 'useWorkspaceScreenSync',
  'containers.onStateChanged': 'WorkspaceDocker', 'sideServices.onStateChanged': 'WorkspaceDatabases',
  // Pictures and lines that go on with what comes next
  'browserPane.onFrame': 'the next picture', 'screen.onFrame': 'the next picture', 'phone.onFrame': 'the next picture', 'debug.onOutput': 'the next lines', onOutputLogsAppended: 'the next lines',
  'browserPane.onInteracted': 'somebody pressed in it just now', onArtifactThumbnailChanged: 'a new version brings its picture', onSkillScanProgress: 'the steps of a check that runs', onTaskGenerated: 'the answer to an own press',
  onSpecsSynced: 'the answer to an own press', onSpecTaskStopped: 'the answer to an own press', onExtensionContributionsChanged: 'comes with onExtensionsChanged', onExtensionRequest: 'a question of an extension',
  // The person's own computer, whose program is there for as long as its windows are
  onLocalFoldersChanged: 'this computer', onAllWorkChanged: 'this computer', onChatsToCloudChanged: 'this computer', onChatsToComputerChanged: 'this computer', onClaudeCodeSyncChanged: 'this computer',
  onSystemThemeChange: 'this computer', onAppThemeChange: 'this computer', onThemePreferencesChange: 'this computer', onWorkspaceThemeChange: 'this computer', onInputSettingsChanged: 'this computer or browser',
  onBadgeDraw: 'this computer', onBadgeDrawWindows: 'this computer', onWindowFocusChange: 'this computer', onNotificationNavigate: 'this computer', onUpdateAvailable: 'this computer', onUpdateDownloadProgress: 'this computer',
  onCloseRequested: 'this computer', onDeepLinkNavigate: 'this computer', onOpenDocs: 'this computer', onCopilotDeviceCode: 'this computer', onReconnected: 'the connection itself',
}

const tick = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve() }

function server(answers: Record<string, unknown> = {}) {
  const listeners = new Map<string, Set<(...args: any[]) => void>>()
  const asked: unknown[][] = []
  const state = { isGone: false }
  return {
    asked,
    state,
    listenersOf: (channel: string) => listeners.get(channel)?.size ?? 0,
    say: (channel: string, ...args: unknown[]) => { for (const one of [...(listeners.get(channel) ?? [])]) one(...args) },
    client: {
      invoke: async (channel: string, ...args: unknown[]) => {
        asked.push([channel, ...args])
        if (state.isGone) throw new Error('Connection closed')
        return answers[channel]
      },
      on: (channel: string, callback: (...args: any[]) => void) => {
        const set = listeners.get(channel) ?? new Set()
        listeners.set(channel, set.add(callback))
        return () => { set.delete(callback) }
      },
      handleCapability: () => {},
    },
  }
}

describe('after a long loss of the connection', () => {
  test('each event is said again, or has a reason why not', () => {
    const open: string[] = []
    for (const [method, entry] of Object.entries(CHANNEL_MAP)) {
      if (entry.type !== 'listener' || method.startsWith('onMenu')) continue
      if (Object.hasOwn(SAID_AGAIN, entry.channel) === Object.hasOwn(BY_ITSELF, method)) open.push(method)
    }
    expect(open).toEqual([])
    const methods = new Set(Object.keys(CHANNEL_MAP))
    expect(Object.keys(BY_ITSELF).filter((method) => !methods.has(method))).toEqual([])
  })

  test('a listener hears what holds now, once for each event, and not after it went', async () => {
    const source = { config: { slug: 'tickets' } }
    const { client, asked, say } = server({ [RPC_CHANNELS.sources.GET]: [source] })
    const api = buildClientApi(client as never, CHANNEL_MAP, undefined, () => 'w1')
    const heard: unknown[][] = []
    const note = (name: string) => (...args: unknown[]) => void heard.push([name, ...args])
    api.onSourcesChanged(note('sources'))
    const off = api.onSourcesChanged(note('gone'))
    api.onSourcesChanged(note('sources too'))
    api.onModesChanged(note('modes'))
    api.onTrustChanged?.(note('trust'))
    api.threads.onChanged(note('threads'))
    off()
    say('__transport:reconnected', false)
    await tick()
    expect(heard).toEqual([])
    say('__transport:reconnected', true)
    // whoever listens to the connection tells the server the workspace first
    expect(asked).toEqual([])
    await tick()
    expect(asked).toEqual([[RPC_CHANNELS.sources.GET, 'w1']])
    expect(heard.sort((a, b) => String(a[0]).localeCompare(String(b[0])))).toEqual([['modes', 'w1'], ['sources', 'w1', [source]], ['sources too', 'w1', [source]], ['trust']])
  })

  test('what could not be asked, because the connection broke again, is said with the next one', async () => {
    const { client, say, state } = server({ [RPC_CHANNELS.skills.GET]: [] })
    const on = listeningAfterALoss(client, () => 'w1')
    const heard: unknown[][] = []
    on(RPC_CHANNELS.skills.CHANGED, (...args) => void heard.push(args))
    on(RPC_CHANNELS.labels.CHANGED, (...args) => void heard.push(args))
    state.isGone = true
    say('__transport:reconnected', true)
    await tick()
    expect(heard).toEqual([['w1']])
    state.isGone = false
    say('__transport:reconnected', false)
    await tick()
    expect(heard).toEqual([['w1'], ['w1', []]])
    say('__transport:reconnected', false)
    await tick()
    expect(heard).toHaveLength(2)
  })

  test('nothing is said of a workspace that the window has left meanwhile, or does not have yet', async () => {
    let id: string | null = null
    const { client, say } = server({ [RPC_CHANNELS.plugins.LIST]: [] })
    const on = listeningAfterALoss(client, () => id)
    const heard: unknown[][] = []
    on(RPC_CHANNELS.plugins.CHANGED, (...args) => void heard.push(args))
    say('__transport:reconnected', true)
    await tick()
    id = 'w1'
    say('__transport:reconnected', true)
    await Promise.resolve()
    id = 'w2'
    await tick()
    expect(heard).toEqual([])
    say('__transport:reconnected', true)
    await tick()
    expect(heard).toEqual([['w2', []]])
  })
})
