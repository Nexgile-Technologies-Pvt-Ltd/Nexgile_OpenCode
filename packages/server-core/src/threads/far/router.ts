/**
 * Pages that work with a thread on a machine of its own (MCH-2, issue #2327). A page is connected to its workspace and to nothing else. What
 * it does with the thread's files, its app, its browser, its terminal or a running turn has to happen where these are, so the workspace hands
 * such a call on and gives the page the answer (`FarThreads.doThere`), and what that machine sends to pages comes back the same way.
 *
 * `THERE` names every call that may go to a thread's machine, and how the call says which thread it is about. A call that is not named is
 * answered in the workspace, from what the machine told it: the steps, the changes, the messages. The caller's rights were checked here
 * before, by the same guard as every call, and are checked once more there.
 *
 * A machine that sleeps is not started because somebody looks. What only shows something is answered here instead, with what is known. What
 * does something starts it.
 */
import { CodedError, EDITOR_COMMANDS_THAT_SHOW, isErrorCode, RPC_CHANNELS, SCREEN_LIMITS, SCREEN_MESSAGES, type BrowserInstanceInfo, type ScreenState, type SessionCommand } from '@nexgile/shared/protocol'
import { looksOnly } from '@nexgile/shared/protocol/cloud-rights'
import { waitsForMachine, type ThreadRecord } from '@nexgile/shared/threads'
import type { HandlerFn, RequestContext } from '../../transport/types'
import { decodeWire, encodeWire } from '../../transport/codec'
import { MachineStarts, type FarThreads } from './home'
import { lineReason } from './line'
import { fitsTheLine, type CallAnswer, type FarEvent, type Person } from './protocol'

const { threads, sessions, browserPane, screen, browserWorkflow, terminal, file, fs, workbench, sourceControl, git, review, lsp, debug, chatContext } = RPC_CHANNELS

/**
 * How a call says which thread it is about.
 * - `thread`: its third argument is the thread's id, as in every call of a workstream's thread.
 * - `first`: its first argument is one of the thread's chats, browsers, terminals or debug sessions, or a path in its folder.
 * - `any`: one of its arguments, or of their fields, is.
 * - `last`: its last argument is one of the thread's chats (`screen`: the chat beside which a person looks at it).
 * - `page`: the thread that the last call of the same page with `any` was about (`browser-workflow`: one recording for each page).
 */
type By = 'thread' | 'first' | 'any' | 'last' | 'page'

interface There {
  by: By
  /** `here`: when the machine sleeps, the workspace answers. `wake`: the machine starts. */
  asleep: 'here' | 'wake'
  /** Of a call that wakes: those that only show something, for which the workspace answers instead. */
  onlyShows?: (args: readonly unknown[]) => boolean
  /** How long it may take; the line itself ends after five minutes and a half. */
  ms?: number
  /** Only for some of the calls of this name. */
  when?: (args: readonly unknown[]) => boolean
  /** What a page gets while the machine does not run, where the workspace's own answer would be about something else. `here`: that answer. */
  sleeping?: (here: () => unknown, thread: ThreadRecord) => unknown
}

const LONG = 300_000
const shows = (by: By, ms?: number): There => ({ by, asleep: 'here', ...(ms ? { ms } : {}) })
const does = (by: By, ms?: number): There => ({ by, asleep: 'wake', ...(ms ? { ms } : {}) })

/** What the workspace itself keeps of a chat, wherever the chat is (`OF_THE_WORKSPACE` in far-sessions.ts), and what it reads from its messages. */
const COMMANDS_HERE: ReadonlySet<SessionCommand['type']> = new Set<SessionCommand['type']>([
  'flag', 'unflag', 'archive', 'unarchive', 'rename', 'setSessionStatus', 'markRead', 'markUnread', 'setActiveViewing', 'setLabels', 'setProjectId', 'restoreProjectIds',
  'setKanbanColumn', 'showInFinder', 'copyPath', 'exportMarkdown', 'exportHtml', 'listCheckpoints', 'continueInNewSession',
])

/** Settings that a folder can have for itself: those of the folder are where it is, the workspace's and the person's are here. */
const ofFolder = (args: readonly unknown[]): boolean =>
  args.some(arg => arg === 'project' || (isRecord(arg) && ['scope', 'source', 'location'].some(key => arg[key] === 'project')))

/** The workspace has a screen of its own, and answers nobody with it who asks for the one of a thread's machine. */
const noScreen = (): never => { throw new Error(SCREEN_MESSAGES.notRunning) }
const screenOfNone = (thread: ThreadRecord): ScreenState => ({
  status: 'asleep', size: { ...SCREEN_LIMITS.defaultSize }, programs: [], threadId: thread.id, ...(isOver(thread) ? { gone: true as const } : {}),
})
const sleepingScreen = async (here: () => unknown, thread: ThreadRecord): Promise<ScreenState> => {
  // Switched off it is that for both
  const { status } = await here() as ScreenState
  return { ...screenOfNone(thread), ...(status === 'off' ? { status } : {}) }
}
/** Whether nothing of this thread goes on by itself: it is resolved, or its machine is deleted. Only a message gives it one again. */
const isOver = ({ resolvedAt, machine }: ThreadRecord): boolean => !!resolvedAt || !machine?.id

export const THERE: Readonly<Record<string, There>> = {
  // The thread
  [threads.RUN_APP]: does('thread', LONG),
  [threads.STOP_APP]: { by: 'thread', asleep: 'here', ms: 60_000 },
  [threads.REWIND_THREAD]: does('thread', LONG),
  [threads.UNDO_REWIND]: does('thread', LONG),
  [threads.UPDATE_FROM_BASE]: does('thread', LONG),
  [threads.RETRY_SETUP]: does('thread'),
  [threads.START_ANYWAY]: does('thread'),
  [threads.SET_DONE_WHEN]: does('thread'),
  [threads.SET_THREAD_PROFILE]: does('thread'),
  [threads.ANSWER_ASK]: does('thread'),
  [threads.ANSWER_FOLDER_REQUEST]: does('thread', LONG),
  [threads.PR_ACTION]: { ...does('thread', LONG), when: args => args[3] !== 'review_pr' },
  // Its chat
  [sessions.DELETE]: does('first'),
  [sessions.CANCEL]: shows('first'),
  [sessions.KILL_SHELL]: shows('first'),
  [sessions.STOP_BACKGROUND_TASK]: shows('first'),
  [sessions.GET_BACKGROUND_TASK_OUTPUT]: shows('first'),
  [sessions.RESPOND_TO_PERMISSION]: does('first'),
  [sessions.RESPOND_TO_CREDENTIAL]: does('first'),
  [sessions.RESPOND_TO_ELICITATION]: does('first'),
  [sessions.RESPOND_TO_USER_QUESTION]: does('first'),
  [sessions.COMMAND]: {
    ...does('first', LONG),
    when: ([, command]) => !COMMANDS_HERE.has((command as SessionCommand | null)?.type as SessionCommand['type']),
    // A page asks for the goal of each chat that it opens
    onlyShows: ([, command]) => isRecord(command) && command.type === 'editorCommand' && isRecord(command.request) && EDITOR_COMMANDS_THAT_SHOW.has(command.request.kind),
  },
  [sessions.SET_MODEL]: does('first'),
  [review.GET_TURN]: shows('first'),
  [review.APPLY]: does('first'),
  [chatContext.RESOLVE]: shows('any', 120_000),
  [chatContext.STATUS]: shows('any'),
  [chatContext.SUGGEST]: shows('any'),
  [chatContext.CHECK_FILES]: shows('any'),
  [chatContext.NAMES]: shows('any'),
  // Its browser. CREATE names a chat, or none: then it is the workspace's
  [browserPane.CREATE]: does('any', 120_000),
  ...each([
    browserPane.DESTROY, browserPane.CLOSE_SESSION, browserPane.TAKEOVER, browserPane.ANSWER_PAGE_CARD, browserPane.SIGN_IN, browserPane.DIAGNOSTICS, browserPane.CLEAR_DIAGNOSTICS,
    browserPane.STEPS, browserPane.OPEN_STEP_ARTIFACT, browserPane.RECORD, browserPane.PICK_ELEMENT, browserPane.CANCEL_PICK, browserPane.ELEMENT_AT, browserPane.CAPTURE_FOR_ANNOTATE,
    browserPane.LOOK_AT_ELEMENT, browserPane.PAGE_EDITS, browserPane.EDIT_PAGE, browserPane.EDIT_PICTURES,
    browserPane.NAVIGATE, browserPane.GO_BACK, browserPane.GO_FORWARD, browserPane.RELOAD, browserPane.STOP, browserPane.FOCUS, browserPane.DOCK, browserPane.UNDOCK, browserPane.SNAPSHOT,
    browserPane.CLICK, browserPane.FILL, browserPane.SELECT, browserPane.SCREENSHOT, browserPane.EVALUATE, browserPane.SCROLL, browserPane.WATCH, browserPane.UNWATCH, browserPane.FRAME_ACK,
    browserPane.INPUT, browserPane.SET_VIEW_SIZE,
  ], shows('first', 120_000)),
  // Its screen for programs that are no web page (MCH-7)
  [screen.STATE]: { ...shows('last'), sleeping: sleepingScreen },
  [screen.START]: { ...does('last', 120_000), sleeping: noScreen },
  ...each([screen.STOP, screen.TAKEOVER, screen.SET_SIZE, screen.COPY, screen.WATCH, screen.INPUT], { ...shows('last'), sleeping: noScreen }),
  ...each([screen.UNWATCH, screen.FRAME_ACK], { ...shows('last'), sleeping: () => undefined }),
  [browserWorkflow.START]: shows('any'),
  [browserWorkflow.STOP]: shows('page'),
  [browserWorkflow.STATUS]: shows('page'),
  [browserWorkflow.SAVE_TEST]: does('any'),
  // Its terminal, and what its dev servers write
  [terminal.OPEN]: does('first'),
  [terminal.RESTART]: does('first'),
  ...each([terminal.WRITE, terminal.RESIZE, terminal.CLOSE, terminal.STOP, terminal.GET_OUTPUT, terminal.LIST], shows('first')),
  // Its files
  ...each([
    file.EXISTS, file.READ, file.READ_DATA_URL, file.READ_PREVIEW_DATA_URL, file.READ_BINARY, file.STAT, file.OFFICE_PREVIEW, file.READ_ATTACHMENT, file.EXPORT_TRANSFER, file.EXPORT_FOLDER, file.TRANSFER_ROOM,
    fs.SEARCH, fs.LIST_DIRECTORY, git.GET_BRANCH, workbench.READ_TEXT_FILE, workbench.READ_DIRECTORY, workbench.EXPLORER_STATUS, workbench.LIST_FILES, workbench.SEARCH_TEXT,
  ], shows('any', 120_000)),
  [file.IMPORT_TRANSFER]: does('any', LONG),
  [workbench.WRITE_TEXT_FILE]: does('first'),
  [workbench.REPLACE_TEXT]: does('any', LONG),
  ...each([sourceControl.STATUS, sourceControl.FILE_DIFF, sourceControl.BRANCHES, sourceControl.STOP], shows('first')),
  ...each([
    sourceControl.INIT, sourceControl.STAGE, sourceControl.UNSTAGE, sourceControl.DISCARD, sourceControl.COMMIT, sourceControl.CREATE_BRANCH, sourceControl.SWITCH_BRANCH, sourceControl.FETCH,
    sourceControl.PULL, sourceControl.PUSH, sourceControl.SYNC, sourceControl.GENERATE_COMMIT_MESSAGE,
  ], does('first', LONG)),
  ...each([lsp.DID_OPEN, lsp.DID_CHANGE, lsp.DID_CLOSE, lsp.DID_SAVE, lsp.GET_STATE, lsp.ASK, workbench.COMPLETE_CODE], shows('any')),
  [debug.START]: does('any', 120_000),
  ...each([
    debug.STOP, debug.RESTART, debug.COMMAND, debug.SET_BREAKPOINTS, debug.GET_STATE, debug.SCOPES, debug.VARIABLES, debug.EVALUATE,
  ], shows('first')),
  [debug.LAUNCH_CONFIGS]: shows('first'),
  // What its folder says of the agent: skills, commands, rules, hooks, specs
  ...each([
    RPC_CHANNELS.skills.GET, RPC_CHANNELS.skills.GET_SETTINGS, RPC_CHANNELS.skills.GET_POLICY, RPC_CHANNELS.plugins.LIST_INVOCATIONS, RPC_CHANNELS.plugins.RESOLVE_INVOCATION, RPC_CHANNELS.plugins.COMMANDS_LIST,
    RPC_CHANNELS.customAgents.LIST, RPC_CHANNELS.modes.LIST, RPC_CHANNELS.modes.SYSTEM_PROMPT, RPC_CHANNELS.modes.RULES_HAS_CONTENT, RPC_CHANNELS.steering.LIST, RPC_CHANNELS.steering.GET,
    RPC_CHANNELS.hooks.LIST, RPC_CHANNELS.hooks.GET, RPC_CHANNELS.hooks.GET_TRUST, RPC_CHANNELS.mcpConfig.SERVERS_LIST, RPC_CHANNELS.designSystem.GET, RPC_CHANNELS.specs.LIST, RPC_CHANNELS.specs.GET,
  ], shows('any')),
  ...each([
    RPC_CHANNELS.plugins.COMMANDS_CREATE, RPC_CHANNELS.plugins.COMMANDS_DELETE, RPC_CHANNELS.modes.SAVE, RPC_CHANNELS.modes.DELETE, RPC_CHANNELS.modes.IMPORT, RPC_CHANNELS.steering.CREATE,
    RPC_CHANNELS.steering.SAVE, RPC_CHANNELS.steering.DELETE, RPC_CHANNELS.hooks.SAVE, RPC_CHANNELS.hooks.DELETE, RPC_CHANNELS.hooks.SET_ENABLED, RPC_CHANNELS.skills.CREATE, RPC_CHANNELS.skills.DELETE_AT,
    RPC_CHANNELS.skills.SET_MODES,
  ], { ...does('any'), when: ofFolder }),
  ...each([
    RPC_CHANNELS.hooks.RUN, RPC_CHANNELS.hooks.APPROVE, RPC_CHANNELS.hooks.NEVER, RPC_CHANNELS.hooks.REVOKE, RPC_CHANNELS.mcpConfig.SERVERS_REFRESH, RPC_CHANNELS.specs.CREATE, RPC_CHANNELS.specs.DELETE,
    RPC_CHANNELS.specs.APPROVE_PHASE, RPC_CHANNELS.specs.REOPEN_PHASE, RPC_CHANNELS.specs.RUN_TASKS, RPC_CHANNELS.specs.STOP_TASKS, RPC_CHANNELS.specs.SYNC_FILES, RPC_CHANNELS.specs.PREPARE_PROPERTY_TESTS,
  ], does('any', LONG)),
}

/** Each call says the whole list of what a page watches: files of the workspace, and of threads. Each machine gets its own. */
export const WATCHES: ReadonlySet<string> = new Set([workbench.WATCH_FILES, workbench.WATCH_FOLDERS])

/** What a thread's machine sends to every page. All else that is sent there is about that machine alone, or goes to the one page that asked. */
export const PUSHED_ON: ReadonlySet<string> = new Set([
  sessions.EVENT, browserPane.STATE_CHANGED, browserPane.REMOVED, browserPane.INTERACTED, screen.THREAD_STATE_CHANGED, terminal.LIST_CHANGED, RPC_CHANNELS.specs.CHANGED, RPC_CHANNELS.specs.SYNCED, RPC_CHANNELS.specs.TASK_STOPPED,
])

function each(channels: readonly string[], there: There): Record<string, There> {
  return Object.fromEntries(channels.map(channel => [channel, there]))
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The names in a call's arguments and their fields, in their order: ids and paths. No list, and no text that is longer than a path. */
function* namesIn(args: readonly unknown[], depth = 0): Generator<string> {
  for (const arg of args) {
    if (typeof arg === 'string') {
      if (arg && arg.length <= 4096) yield arg
    } else if (isRecord(arg) && depth < 3) yield* namesIn(Object.values(arg), depth + 1)
  }
}

export interface FarRouterHost {
  /** Null: no thread of this workspace was ever on a machine of its own. */
  far(): FarThreads | null
  /** The thread whose machine has this chat. */
  threadOfChat(sessionId: string): string | undefined
  /** The chats that the machine of this thread has. */
  chatsOfThread(threadId: string): string[]
  /** To every page of the workspace. */
  tell(channel: string, ...args: unknown[]): void
  log?: { warn(message: string): void }
}

export class FarRouter {
  /** Browsers, terminals and debug sessions of threads, by the id that their machine gave them. */
  private readonly owners = new Map<string, string>()
  /** The browsers of the threads whose machines run, as those told them last. */
  private readonly browsers = new Map<string, BrowserInstanceInfo & { threadId: string }>()
  /** The threads that each page has something open of. */
  private readonly pages = new Map<string, Set<string>>()
  private readonly recording = new Map<string, string>()
  /** The threads whose machines have a screen. */
  private readonly screens = new Set<string>()

  constructor(private readonly host: FarRouterHost) {}

  /** The handler of `channel`, for calls about the workspace and about its threads elsewhere. */
  wrap(channel: string, here: HandlerFn): HandlerFn {
    if (channel === browserPane.LIST) return (ctx, ...args) => this.withBrowsers(here(ctx, ...args))
    if (WATCHES.has(channel)) return (ctx, paths, ...rest) => this.watch(channel, here, ctx, paths, rest)
    const there = Object.prototype.hasOwnProperty.call(THERE, channel) ? THERE[channel] : undefined
    if (!there) return here
    return (ctx, ...args) => {
      const far = this.host.far()
      const threadId = far?.hasAny() && (!there.when || there.when(args)) ? this.threadOf(far, there.by, ctx, args) : undefined
      return far && threadId ? this.send(far, threadId, there, channel, here, ctx, args) : here(ctx, ...args)
    }
  }

  private threadOf(far: FarThreads, by: By, ctx: RequestContext, args: readonly unknown[]): string | undefined {
    if (by === 'page') return this.recording.get(ctx.clientId)
    if (by === 'thread') return typeof args[2] === 'string' ? args[2] : undefined
    if (by === 'last') {
      const chat = args[args.length - 1]
      return typeof chat === 'string' ? this.host.threadOfChat(chat) : undefined
    }
    for (const name of by === 'first' ? namesIn(args.slice(0, 1)) : namesIn(args)) {
      const threadId = this.owners.get(name) ?? this.host.threadOfChat(name) ?? far.threadAt(name)
      if (threadId) return threadId
    }
    return undefined
  }

  private async send(far: FarThreads, threadId: string, there: There, channel: string, here: HandlerFn, ctx: RequestContext, args: readonly unknown[]): Promise<unknown> {
    const place = far.placeOf(threadId)
    const person = personOf(ctx)
    // One that waits for its machine is still here, and nobody but a person calls from a page
    if (!place || waitsForMachine(place.thread) || !person) return here(ctx, ...args)
    const asleep = () => (there.sleeping ? there.sleeping(() => here(ctx, ...args), place.thread) : here(ctx, ...args)) as unknown
    const wake = there.asleep === 'wake' && !there.onlyShows?.(args) && !looksOnly(person) && !(there.sleeping && isOver(place.thread))
    if (!wake && !far.runs(threadId)) return asleep()
    const ms = there.ms ?? 60_000
    const sent = encodeWire(args) as unknown[]
    fitsTheLine(sent)
    let answer: CallAnswer
    try {
      answer = await far.doThere<CallAnswer>(place.workspaceId, place.project, threadId, {
        kind: 'call', client: ctx.clientId, as: person, channel, args: sent, timeoutMs: ms,
      }, { person, timeoutMs: ms, wake })
    } catch (error) {
      if (error instanceof MachineStarts) throw error
      if (lineReason(error) === 'asleep') return asleep()
      this.host.log?.warn(`[threads] ${channel} did not reach the machine of thread ${threadId}: ${error instanceof Error ? error.message : String(error)}`)
      throw new MachineIsAway()
    }
    if (!answer.ok) throw new CodedError(isErrorCode(answer.error.code) ? answer.error.code : 'HANDLER_ERROR', answer.error.message, answer.error.data as Record<string, string | number | boolean> | undefined)
    const result = decodeWire(answer.result)
    this.learn(threadId, channel, ctx.clientId, args, result)
    return isScreenState(channel, result) ? { ...result, threadId } : result
  }

  /** What an answer names from now on belongs to that thread. */
  private learn(threadId: string, channel: string, page: string, args: readonly unknown[], result: unknown): void {
    this.pages.set(page, (this.pages.get(page) ?? new Set()).add(threadId))
    if (isScreenState(channel, result)) this.hasScreen(threadId, result)
    if (channel === browserPane.CREATE && typeof result === 'string') this.owners.set(result, threadId)
    else if (channel === terminal.LIST && Array.isArray(result)) for (const { terminalId } of result as Array<{ terminalId: string }>) this.owners.set(terminalId, threadId)
    else if (channel === debug.START && typeof args[0] === 'string') this.owners.set(args[0], threadId)
    else if (channel === browserWorkflow.START) this.recording.set(page, threadId)
    else if (channel === browserWorkflow.STOP) this.recording.delete(page)
  }

  private hasScreen(threadId: string, { status }: ScreenState): void {
    if (status === 'off') this.screens.delete(threadId)
    else this.screens.add(threadId)
  }

  private withBrowsers(here: unknown): unknown {
    if (!this.browsers.size) return here
    const theirs = [...this.browsers.values()].map(({ threadId: _, ...info }) => info)
    return Promise.resolve(here).then(list => (Array.isArray(list) ? [...list, ...theirs] : list))
  }

  private async watch(channel: string, here: HandlerFn, ctx: RequestContext, paths: unknown, rest: unknown[]): Promise<unknown> {
    const far = this.host.far()
    if (!far?.hasAny() || !Array.isArray(paths)) return here(ctx, paths, ...rest) as unknown
    const ofThread = new Map<string, unknown[]>()
    // Those of a thread that this page watched before, and no longer does, are told that too
    for (const threadId of this.pages.get(ctx.clientId) ?? []) ofThread.set(threadId, [])
    const ofWorkspace = paths.filter((path) => {
      const threadId = typeof path === 'string' ? far.threadAt(path) : undefined
      if (threadId) ofThread.set(threadId, [...(ofThread.get(threadId) ?? []), path])
      return !threadId
    })
    await Promise.all([...ofThread].map(async ([threadId, theirs]) => {
      if (theirs.length || this.watching.get(`${channel} ${ctx.clientId} ${threadId}`)) {
        this.watching.set(`${channel} ${ctx.clientId} ${threadId}`, theirs.length > 0)
        await this.send(far, threadId, shows('any'), channel, () => undefined, ctx, [theirs, ...rest]).catch(() => undefined)
      }
    }))
    return here(ctx, ofWorkspace, ...rest) as unknown
  }

  private readonly watching = new Map<string, boolean>()

  // ─── What the machine sends ────────────────────────────────────────────────

  /** An event of a thread's machine, on its way to the pages: what they get of it. */
  pushed(threadId: string, { channel, args }: FarEvent): unknown[] {
    if (channel === screen.THREAD_STATE_CHANGED) {
      const state = args[0] as ScreenState
      this.hasScreen(threadId, state)
      return [{ ...state, threadId } satisfies ScreenState, this.host.chatsOfThread(threadId)]
    }
    if (channel === screen.FRAME) return [args[0], threadId]
    if (channel === browserPane.STATE_CHANGED) {
      const info = args[0] as BrowserInstanceInfo
      this.owners.set(info.id, threadId)
      this.browsers.set(info.id, { ...info, threadId })
    } else if (channel === browserPane.REMOVED) {
      this.owners.delete(args[0] as string)
      this.browsers.delete(args[0] as string)
    } else if (channel === terminal.LIST_CHANGED && Array.isArray(args[1])) {
      for (const { terminalId } of args[1] as Array<{ terminalId: string }>) this.owners.set(terminalId, threadId)
    }
    return args
  }

  /** The machine does not run any more: its browsers, its terminals and its screen are gone. */
  gone(threadId: string): void {
    for (const [id, owner] of [...this.owners]) if (owner === threadId) this.owners.delete(id)
    for (const [id, info] of [...this.browsers]) {
      if (info.threadId !== threadId) continue
      this.browsers.delete(id)
      this.host.tell(browserPane.REMOVED, id)
    }
    const thread = this.screens.delete(threadId) && this.host.far()?.placeOf(threadId)?.thread
    if (thread) this.host.tell(screen.THREAD_STATE_CHANGED, screenOfNone(thread), this.host.chatsOfThread(threadId))
    for (const [page, threadIds] of this.pages) if (threadIds.delete(threadId) && !threadIds.size) this.pages.delete(page)
    for (const [page, owner] of [...this.recording]) if (owner === threadId) this.recording.delete(page)
    for (const key of [...this.watching.keys()]) if (key.endsWith(` ${threadId}`)) this.watching.delete(key)
  }

  /** A page of the workspace went away: what it watched on the machines of threads ends. */
  pageGone(page: string): void {
    const far = this.host.far()
    for (const threadId of this.pages.get(page) ?? []) {
      const place = far?.placeOf(threadId)
      if (far && place && far.runs(threadId)) {
        void far.doThere(place.workspaceId, place.project, threadId, { kind: 'left', clients: [page] }, { person: null, timeoutMs: 30_000, wake: false }).catch(() => undefined)
      }
    }
    this.pages.delete(page)
    this.recording.delete(page)
    for (const key of [...this.watching.keys()]) if (key.split(' ')[1] === page) this.watching.delete(key)
  }
}

const SCREEN_STATES: ReadonlySet<string> = new Set([screen.STATE, screen.START, screen.STOP, screen.SET_SIZE])
const isScreenState = (channel: string, result: unknown): result is ScreenState => SCREEN_STATES.has(channel) && isRecord(result)

class MachineIsAway extends CodedError {
  constructor() {
    super('HANDLER_ERROR', 'The machine of this thread does not answer now. Try again in a moment.', { reason: 'thread_machine_away' })
  }
}

function personOf(ctx: RequestContext): Person | null {
  const { principal } = ctx
  if (!principal || principal.kind !== 'person' || principal.role === 'platform') return null
  return { userId: principal.sub, name: principal.name, role: principal.role, ...(principal.rights ? { rights: principal.rights } : {}) }
}
