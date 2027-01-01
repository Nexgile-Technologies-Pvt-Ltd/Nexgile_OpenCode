/**
 * Threads on machines of their own (MCH-2, issue #2327): what this runner is of the line between a workspace and the machines of its threads.
 * The engine knows how the two work together (packages/server-core/src/threads/far); here are the platform's routes, and which side this is.
 *
 * - **The workspace** (`createHome`): its engine asks the platform for machines and hands on what belongs to them. A call of a page that is
 *   about such a thread goes to that machine after the checks of the channel guard, and what the machine sends to pages comes back.
 * - **The machine of a thread** (`bringGuest`, `createGuest`): before its engine starts, it gets the thread and the workspace's settings of
 *   today. Then its engine runs the thread, and a call that a page of the workspace made is answered here by the same handler, behind the
 *   same guard, for the same person with the role that the platform read for this call.
 *
 * Neither has the other's address or a key for it: the platform knows from the runner's credential who speaks, and to whom that goes.
 *
 * Load it only after the runner's config folder is set (it loads the engine).
 */
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import {
  bringThread, decodeWire, encodeWire, FarRouter, LineError, PUSHED_ON, takeSignIns, ThreadGuest,
  type FarOptions, type GuestHost, type HomeMessage, type MachineLine, type MachineMessage, type Person, type SeenMachine, type SignIn, type WorkspaceLine,
} from '@nexgile/server-core/threads/far'
import type { HandlerFn, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import {
  RunnerThreadLineAnswer, RunnerThreadMachineAnswer, RunnerThreadMachines, THREAD_HOME_ROUTE, THREAD_MACHINES_ROUTE,
  type RunnerThreadHome, type RunnerThreadMachineCall, type RunnerThreadMachineRest, type RunnerThreadMachineStart,
} from '@nexgile/platform-client/internal'
import { PLAIN_RESOURCE_CLASS_NAMES, RESOURCE_CLASS_SIZES } from '@nexgile/platform-client/schemas/workspaces'
import type { IScreenHost } from '@nexgile/server-core/handlers'
import { CodedError, RPC_CHANNELS, type MachineHomeCall, type MachineThreadCall, type PushTarget, type ScreenState } from '@nexgile/shared/protocol'
import type { z } from 'zod'
import type { ChannelGuard } from './channel-guard.ts'
import { logEvent } from './log.ts'
import { createPlatformApi, PlatformApiError } from './platform-api.ts'
import { shellsFolder } from './tunnels/folder.ts'

const log = {
  info: (message: string) => { logEvent('threads.far', { message: message.slice(0, 500) }) },
  warn: (message: string) => { logEvent('threads.far', { message: message.slice(0, 500) }, 'warn') },
}

// ─── The platform's routes ───────────────────────────────────────────────────

/** A person of the platform. Others that wrote in a workstream (another app, a schedule) are nobody there. */
const isPerson = (id: string): boolean => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)

export interface LineApi {
  baseUrl: string
  token: () => string
}

/** One request, once: whoever has something to say decides whether to say it again. */
async function ask<T>(api: LineApi, method: 'GET' | 'POST', route: string, body: unknown, schema: z.ZodType<T>, timeoutMs: number): Promise<T> {
  // The other side has its own time for the answer, and the platform says when that is over
  return createPlatformApi({ baseUrl: api.baseUrl, retries: 0, timeoutMs: timeoutMs + 10_000, logs: 'failures' }).call({ method, route, token: api.token(), ...(body !== undefined ? { body } : {}), schema })
}

/** What stands in the way of a machine now, and may not in a while: a thread waits for these. */
const PASSES: ReadonlySet<string> = new Set(['thread_machine_deleting', 'workspace_not_started', 'too_many_thread_machines'])

function lineError(error: unknown, isStart = false): Error {
  if (!(error instanceof PlatformApiError) || error.status === null || error.status < 400 || error.status === 429 || error.status >= 500) return new LineError('away', error instanceof Error ? error.message : String(error))
  const { code } = error
  const said = error.said ?? error.message
  if (isStart) return new LineError(code && PASSES.has(code) ? 'away' : 'not_offered', said, code)
  if (code === 'asleep' || code === 'away') return new LineError(code, said)
  // The machine is deleted, or on its way there
  if (error.status === 404) return new LineError('asleep', said, code)
  return new LineError('refused', said, error.detail ?? code)
}

export function workspaceLine(api: LineApi): WorkspaceLine {
  const seen = ({ id, threadId, state, problem, resourceClass, line }: RunnerThreadMachines['items'][number]): SeenMachine => ({
    id, threadId, state, problem: problem ?? null, size: resourceClass, ...(line ? { line: { place: line.place, running: line.running, max: line.max } } : {}),
  })
  const translated = async <T>(call: Promise<T>, isStart = false): Promise<T> => {
    try {
      return await call
    } catch (error) {
      throw lineError(error, isStart)
    }
  }
  return {
    machines: async () => {
      const { isOn, max, sizes, ownSize, items } = await translated(ask(api, 'GET', THREAD_MACHINES_ROUTE, undefined, RunnerThreadMachines, 10_000))
      return { isOn, max, sizes: (sizes ?? PLAIN_RESOURCE_CLASS_NAMES).map(size => ({ size, cpus: RESOURCE_CLASS_SIZES[size].cpus, memoryMiB: RESOURCE_CLASS_SIZES[size].memoryMiB })), ...(ownSize ? { ownSize } : {}), items: items.map(seen) }
    },
    start: async ({ threadId, size, userId }) =>
      seen((await translated(ask(api, 'POST', `${THREAD_MACHINES_ROUTE}/start`, { threadId, ...(size ? { resourceClass: size } : {}), userId } satisfies RunnerThreadMachineStart, RunnerThreadMachineAnswer, 30_000), true)).machine),
    rest: async (machineId, how, userId) => {
      try {
        await ask(api, 'POST', `${THREAD_MACHINES_ROUTE}/rest`, { machineId, how, userId } satisfies RunnerThreadMachineRest, RunnerThreadMachineAnswer, 30_000)
      } catch (error) {
        // It is gone already
        if (!(error instanceof PlatformApiError && error.status === 404)) throw lineError(error)
      }
    },
    call: async (machineId, message, { userId, timeoutMs }) =>
      (await translated(ask(api, 'POST', `${THREAD_MACHINES_ROUTE}/call`, { machineId, userId, timeoutMs, message } satisfies RunnerThreadMachineCall, RunnerThreadLineAnswer, timeoutMs))).answer,
  }
}

const NOT_THERE: ReadonlySet<string> = new Set(['CHANNEL_NOT_FOUND', 'NOT_OFFERED_IN_CLOUD'])

export function machineLine(api: LineApi): MachineLine {
  return {
    home: async (message, { wake, timeoutMs }) => {
      try {
        return (await ask(api, 'POST', THREAD_HOME_ROUTE, { wake, timeoutMs, message } satisfies RunnerThreadHome, RunnerThreadLineAnswer, timeoutMs)).answer
      } catch (error) {
        // The workspace, or this machine, is deleted. Or the workspace runs an older version, which gives no thread to a machine
        if (error instanceof PlatformApiError && (error.status === 404 || (error.status === 409 && NOT_THERE.has(error.detail ?? '')))) return { kind: 'not_known' }
        throw lineError(error)
      }
    },
  }
}

// ─── The workspace ───────────────────────────────────────────────────────────

export interface HomeSide {
  /** `ThreadsServiceHost.far`. */
  far(chats: FarOptions['chats']): FarOptions
  /** `ChannelGuardOptions.route`. */
  route(channel: string, here: HandlerFn): HandlerFn
  /** A page went away. */
  releaseClient(clientId: string): void
}

export interface HomeOptions {
  api: LineApi
  cfg: { dataDir: string; configDir: string; timeScale: number }
  workspaces: FarOptions['workspaces']
  credentials: FarOptions['credentials']
  /** Null until something of the workspace uses threads. */
  farThreads: ConstructorParameters<typeof FarRouter>[0]['far']
  /** The engine's server, once it listens. */
  server(): Pick<RpcServer, 'push'> | null
}

export function createHome({ api, cfg, workspaces, credentials, farThreads, server }: HomeOptions): HomeSide {
  let chats: FarOptions['chats'] | null = null
  const router = new FarRouter({
    far: farThreads,
    threadOfChat: id => chats?.farThreadOf(id),
    chatsOfThread: (threadId) => {
      const place = farThreads()?.placeOf(threadId)
      return place && chats ? chats.sessionIdsOf(place.workspaceId).filter(id => chats!.farThreadOf(id) === threadId) : []
    },
    tell: (channel, ...args) => server()?.push(channel, { to: 'all' }, ...args),
    log,
  })
  return {
    far: (given) => {
      chats = given
      return {
        line: workspaceLine(api),
        workspaces,
        chats: given,
        credentials,
        dataFolder: cfg.dataDir,
        browserFolder: join(cfg.configDir, 'browser', 'artifacts'),
        scratch: join(cfg.configDir, 'thread-packs'),
        isPerson,
        push: (workspaceId, event, threadId) => {
          const args = router.pushed(threadId, { ...event, args: decodeWire(event.args) as unknown[] })
          const target: PushTarget = event.to
            ? { to: 'client', clientId: event.to }
            : event.channel === RPC_CHANNELS.sessions.EVENT ? { to: 'workspace', workspaceId, ...(event.except ? { exclude: event.except } : {}) } : { to: 'all' }
          server()?.push(event.channel, target, ...args)
        },
        gone: (threadId) => { router.gone(threadId) },
        ...(cfg.timeScale === 1 ? {} : { timing: { lookMs: Math.max(200, 10_000 * cfg.timeScale), overMs: Math.max(500, 600_000 * cfg.timeScale) } }),
      }
    },
    route: (channel, here) => router.wrap(channel, here),
    releaseClient: (clientId) => { router.pageGone(clientId) },
  }
}

// ─── The machine of a thread ─────────────────────────────────────────────────

/** A page of the workspace, as a connection here is named: never the same as one of this machine. */
const PAGE = 'far:'
const pageHere = (client: string): string => `${PAGE}${client}`
const pageThere = (client: string): string | undefined => (client.startsWith(PAGE) ? client.slice(PAGE.length) : undefined)

export interface GuestOptions {
  api: LineApi
  cfg: { dataDir: string; configDir: string; homeDir: string; timeScale: number }
  /** This run of the machine. */
  run: string
  isOver(): boolean
}

export interface GuestSide {
  /** The thread, or null when the workspace has none for this machine: then nothing runs here. */
  readonly thread: { threadId: string; workspaceId: string } | null
  /** What the workspace's chats sign in with, for as long as this machine is. */
  takeSignIns(manager: SignInManager): Promise<void>
  /** `ThreadsServiceHost.guest`. */
  create(host: Pick<GuestHost, 'chats' | 'runner' | 'round' | 'projectChanged' | 'rename' | 'isBusy' | 'describeApp'> & {
    guard: ChannelGuard
    /** What ends when a page goes. */
    releaseClient(clientId: string): void
    /** The browsers that are open here. */
    browsers(): unknown[]
    /** The screen here for programs that are no web page (MCH-7), where this machine has one. */
    screen: Pick<IScreenHost, 'state' | 'onState'> | null
    /** Somebody works here from the workspace. */
    used(): void
    orgId: string
  }): ThreadGuest | undefined
  /** The engine runs: the thread starts, or goes on. */
  start(): Promise<void>
  /** What a handler, or a chat, sends to pages here (`ChannelGuardOptions.onPush`). */
  pushed(channel: string, target: PushTarget, args: unknown[]): void
  /** A message of the workspace (`machine:thread`). */
  take(call: MachineThreadCall): Promise<unknown>
  close(): Promise<void>
}

type SignInManager = Pick<import('@nexgile/shared/credentials').CredentialManager, 'list' | 'set' | 'delete' | 'setRenewer'>

export async function bringGuest({ api, cfg, run, isOver }: GuestOptions): Promise<GuestSide> {
  // The disk is a copy of the workspace's. Nobody reaches this machine with SSH, and what people typed in their shells there is theirs (CLI-4)
  rmSync(shellsFolder(cfg.dataDir), { recursive: true, force: true })
  const line = machineLine(api)
  const browserFolder = join(cfg.configDir, 'browser', 'artifacts')
  const brought = await bringThread({
    line, run, isOver, log, browserFolder,
    places: { configDir: cfg.configDir, home: cfg.homeDir, dataFolder: cfg.dataDir },
    stateFile: join(cfg.configDir, 'thread-guest.json'),
  })
  if (!brought) logEvent('threads.far', { message: 'the workspace has no thread for this machine: nothing runs here' }, 'warn')
  let guest: ThreadGuest | null = null
  let started!: () => void
  const isStarted = new Promise<void>((resolve) => { started = resolve })
  const pages = new Set<string>()
  let screenHere: Pick<IScreenHost, 'state' | 'onState'> | null = null
  const tellScreen = (state: ScreenState) => { guest?.push({ channel: RPC_CHANNELS.screen.THREAD_STATE_CHANGED, args: [state] }) }
  const signIns = async (renew?: SignIn['id']): Promise<SignIn[]> => {
    const message: HomeMessage = { kind: 'credentials', ...(renew ? { renew } : {}) }
    return (await line.home(message, { wake: true, timeoutMs: 60_000 }) as { items?: SignIn[] }).items ?? []
  }

  let taken: SignInManager | null = null

  return {
    thread: brought ? { threadId: brought.state.now.threadId, workspaceId: brought.state.now.workspaceId } : null,

    async takeSignIns(manager) {
      if (!brought) return
      for (let attempt = 0; !isOver(); attempt++) {
        try {
          await takeSignIns(manager, await signIns())
          break
        } catch (error) {
          log.warn(`the sign-ins of the workspace did not come: ${error instanceof Error ? error.message : String(error)}`)
          await new Promise(resolve => setTimeout(resolve, Math.min(1_000 * 2 ** attempt, 30_000)))
        }
      }
      taken = manager
      manager.setRenewer(async id => (await signIns(id))[0]?.credential ?? null)
    },

    create({ guard, releaseClient, browsers, screen, used, orgId, ...host }) {
      if (!brought) return undefined
      const { workspaceId } = brought.state.now
      const contextOf = (client: string, as: Person): RequestContext => ({
        clientId: pageHere(client), workspaceId, webContentsId: null,
        principal: { sub: as.userId, orgId, workspaceId, role: as.role, ...(as.rights ? { rights: as.rights } : {}), name: as.name ?? '', kind: 'person', tokenId: `line:${run}` },
      })
      const leave = (clients: Iterable<string>) => {
        for (const client of clients) {
          pages.delete(client)
          releaseClient(pageHere(client))
        }
      }
      screenHere = screen
      screen?.onState(tellScreen)
      guest = new ThreadGuest({
        ...host, line, run, log, browserFolder,
        async projectChanged() {
          host.projectChanged()
          // One of its secrets may have another value now, which its settings do not say
          if (taken) await takeSignIns(taken, await signIns()).catch((error: unknown) => { log.warn(`the sign-ins of the workspace did not come: ${error instanceof Error ? error.message : String(error)}`) })
        },
        dataFolder: cfg.dataDir,
        scratch: join(cfg.configDir, 'thread-packs'),
        async call({ client, as, channel, args, timeoutMs }) {
          let work: Promise<unknown>
          if (as) {
            pages.add(client)
            used()
            work = guard.call(contextOf(client, as), channel, decodeWire(args) as unknown[])
          } else {
            // The workspace itself writes into the thread's chat, for nobody: nothing else may be done without a person
            const send = channel === RPC_CHANNELS.sessions.SEND_MESSAGE ? guard.handlerOf(channel) : undefined
            if (!send) throw new CodedError('AUTH_FAILED', `${channel} needs a person`)
            work = Promise.resolve(send({ clientId: pageHere(client), workspaceId, webContentsId: null }, ...decodeWire(args) as unknown[]))
          }
          return encodeWire(await within(work, timeoutMs))
        },
        left: leave,
        newHome: () => {
          leave([...pages])
          for (const info of browsers()) guest?.push({ channel: RPC_CHANNELS.browserPane.STATE_CHANGED, args: [info] })
          if (screenHere) tellScreen(screenHere.state())
        },
        notKnown: () => { log.warn('the workspace does not know this machine any more') },
      }, brought.state)
      return guest
    },

    async start() {
      if (brought) await guest?.start(brought.answer)
      if (screenHere) tellScreen(screenHere.state())
      started()
    },

    pushed(channel, target, args) {
      if (!guest) return
      if (target.to === 'client') {
        const to = pageThere(target.clientId)
        if (to) guest.push({ channel, to, args: encodeWire(args) as unknown[] })
      } else if (PUSHED_ON.has(channel)) {
        const except = target.exclude ? pageThere(target.exclude) : undefined
        guest.push({ channel, ...(except ? { except } : {}), args: encodeWire(args) as unknown[] })
      }
    },

    async take({ as, message }) {
      if (!guest) return { kind: 'not_known' }
      // The platform reaches this machine a moment before the thread is taken up
      await isStarted
      const asked = message as MachineMessage
      // For whom it is done is what the platform read, whatever the workspace says
      if (asked.kind === 'call') {
        if (!as) throw new CodedError('AUTH_FAILED', 'A call of a page needs a person')
        return guest.take({ ...asked, as })
      }
      return guest.take(asked)
    },

    close: async () => { await guest?.close(Math.max(500, 5_000 * cfg.timeScale)) },
  }
}

function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { reject(new CodedError('HANDLER_ERROR', 'The machine of the thread did not finish this in time.', { reason: 'timeout' })) }, ms)
  })
  return Promise.race([work, late]).finally(() => { clearTimeout(timer) })
}

// ─── The two channels ────────────────────────────────────────────────────────

export interface ThreadLineOptions {
  /** `FarThreads.take` of the workspace; null on the machine of a thread. */
  home: ((call: MachineHomeCall) => Promise<unknown>) | null
  guest: Pick<GuestSide, 'take'> | null
}

/** `machine:home` and `machine:thread`, which platform-api's thread-machines service alone may call. */
export function registerThreadLineHandlers(server: RpcServer, { home, guest }: ThreadLineOptions): void {
  server.handle(RPC_CHANNELS.machine.HOME, async (_ctx, call: MachineHomeCall) => (home ? home(call) : { kind: 'not_known' }))
  server.handle(RPC_CHANNELS.machine.THREAD, async (_ctx, call: MachineThreadCall) => {
    if (!guest) throw new CodedError('CAPABILITY_UNAVAILABLE', 'This is not the machine of a thread.', { reason: 'not_a_thread_machine' })
    return guest.take(call)
  })
}
