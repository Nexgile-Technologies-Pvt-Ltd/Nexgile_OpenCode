/**
 * What a window hears once its connection is back after a loss of more than a minute: a computer that slept, a cloud
 * workspace's runner that restarted.
 *
 * The server has forgotten the window by then (`isStale`), so what others changed meanwhile was told to nobody, and a part
 * that reads once and then goes by an event would show the old for as long as it stands open. Each listener of an event
 * below is called again, with what holds now. A part that reads again by itself (`lib/kept-read.ts`), or that needs more
 * than its event, is named in `BY_ITSELF`; `__tests__/after-a-loss.test.ts` asks for a decision about every new event.
 */
import { RPC_CHANNELS, type BroadcastEventMap } from '@nexgile/shared/protocol'

type Ask = (channel: string, ...args: unknown[]) => Promise<unknown>
type Say<Args> = (ask: Ask, workspaceId: string) => Args | Promise<Args>
type SaidAgain = { [C in keyof BroadcastEventMap]?: Say<BroadcastEventMap[C]> }

/** The event names the workspace, and whoever listens reads for themselves. */
const named = (_ask: Ask, workspaceId: string): [workspaceId: string] => [workspaceId]
const nothing = (): [] => []
/** The event brings the whole list, as `channel` answers it. */
const listOf = <T>(channel: string) => async (ask: Ask, workspaceId: string): Promise<[workspaceId: string, list: T[]]> =>
  [workspaceId, ((await ask(channel, workspaceId)) ?? []) as T[]]
/** The event brings the whole state, as `channel` answers it. */
const stateOf = <T>(channel: string) => async (ask: Ask): Promise<[state: T]> => [await ask(channel) as T]

type State<C extends keyof BroadcastEventMap> = BroadcastEventMap[C][0]
type Listed<C extends keyof BroadcastEventMap> = BroadcastEventMap[C] extends [string, (infer T)[]] ? T : never

const { automations, browserSettings, cloudSpecs, coworkSpecs, editorSettings, extensions, hooks, keybindings, labels, llmConnections, mcpConfig, modes, pages, permissions, plugins, projects, skills, sources, specs, statuses, steering, threads, trust, workItems, workspace } = RPC_CHANNELS

export const SAID_AGAIN = {
  [automations.CHANGED]: named,
  [hooks.CHANGED]: named,
  [labels.CHANGED]: named,
  [mcpConfig.PROJECT_CHANGED]: named,
  [mcpConfig.SERVERS_CHANGED]: named,
  [modes.CHANGED]: named,
  [permissions.WORKSPACE_CHANGED]: named,
  [plugins.COMMAND_FILES_CHANGED]: named,
  [skills.MCP_CHANGED]: named,
  [statuses.CHANGED]: named,
  [steering.CHANGED]: named,
  [workspace.SETTINGS_CHANGED]: named,
  [coworkSpecs.CHANGED]: nothing,
  [llmConnections.CHANGED]: nothing,
  [trust.CHANGED]: nothing,
  [cloudSpecs.CHANGED]: () => [null],
  [permissions.DEFAULTS_CHANGED]: () => [null],
  [specs.CHANGED]: (_ask, workspaceId) => [workspaceId, ''],
  [workItems.CHANGED]: (_ask, workspaceId) => [workspaceId, null],
  [pages.CHANGED]: listOf<Listed<typeof pages.CHANGED>>(pages.GET),
  [plugins.CHANGED]: listOf<Listed<typeof plugins.CHANGED>>(plugins.LIST),
  [projects.CHANGED]: listOf<Listed<typeof projects.CHANGED>>(projects.GET),
  [skills.CHANGED]: listOf<Listed<typeof skills.CHANGED>>(skills.GET),
  [sources.CHANGED]: listOf<Listed<typeof sources.CHANGED>>(sources.GET),
  [browserSettings.CHANGED]: stateOf<State<typeof browserSettings.CHANGED>>(browserSettings.GET),
  [editorSettings.CHANGED]: stateOf<State<typeof editorSettings.CHANGED>>(editorSettings.GET),
  [extensions.CHANGED]: stateOf<State<typeof extensions.CHANGED>>(extensions.GET_STATE),
  [keybindings.CHANGED]: stateOf<State<typeof keybindings.CHANGED>>(keybindings.GET),
  [threads.SETTINGS_CHANGED]: stateOf<State<typeof threads.SETTINGS_CHANGED>>(threads.GET_SETTINGS),
} satisfies SaidAgain

type Listener = (...args: any[]) => void

interface Client {
  invoke: Ask
  on(channel: string, callback: Listener): () => void
}

/** Subscribes as `client.on` does, and calls the listener again after a long loss. `workspaceId`: the window's, null before it has one. */
export function listeningAfterALoss(client: Client, workspaceId: () => string | null): Client['on'] {
  const listeners = new Map<string, Set<Listener>>()
  /** What was not said again yet, because the connection broke once more while it was asked. */
  const owed = new Set<string>()

  const say = async (channel: string): Promise<void> => {
    const id = workspaceId()
    if (id === null) return
    try {
      const args = await (SAID_AGAIN as Record<string, Say<unknown[]>>)[channel]!((...all) => client.invoke(...all), id)
      owed.delete(channel)
      if (workspaceId() !== id) return
      for (const listener of [...(listeners.get(channel) ?? [])]) {
        try { listener(...args) } catch { /* one part of the window does not keep the others from it */ }
      }
    } catch { /* said with the next connection */ }
  }

  let isWatching = false
  const watch = (): void => {
    if (isWatching) return
    isWatching = true
    client.on('__transport:reconnected', (isStale: boolean) => {
      if (isStale) for (const channel of listeners.keys()) owed.add(channel)
      // After whoever listens to the connection itself: the host tells the server the workspace first
      const now = [...owed]
      if (now.length > 0) void Promise.resolve().then(() => Promise.all(now.map(say)))
    })
  }

  return (channel, listener) => {
    const off = client.on(channel, listener)
    if (!Object.hasOwn(SAID_AGAIN, channel)) return off
    watch()
    const set = listeners.get(channel) ?? new Set()
    listeners.set(channel, set)
    // The same function may listen twice
    const mine: Listener = (...args) => listener(...args)
    set.add(mine)
    return () => {
      off()
      set.delete(mine)
      if (set.size === 0) {
        listeners.delete(channel)
        owed.delete(channel)
      }
    }
  }
}
