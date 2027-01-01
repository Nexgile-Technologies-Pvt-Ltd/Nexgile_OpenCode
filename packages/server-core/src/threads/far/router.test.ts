/** MCH-2: which calls of a page go to a thread's own machine, and what comes back from there. */
import { beforeEach, describe, expect, it } from 'bun:test'
import { CodedError, RPC_CHANNELS } from '@nexgile/shared/protocol'
import { CLOUD_CHANNELS } from '@nexgile/shared/protocol/cloud-availability'
import type { HandlerFn, Principal, RequestContext } from '../../transport/types'
import { encodeWire } from '../../transport/codec'
import { MachineStarts, type FarThreads } from './home'
import { LineError } from './line'
import { FarRouter, THERE, WATCHES } from './router'

const { threads, sessions, browserPane, screen, browserWorkflow, terminal, file, workbench, sourceControl, hooks, debug } = RPC_CHANNELS
const FOLDER = '/data/config/worktrees/shop/thr_far'

interface Sent { threadId: string; message: { kind: string; channel?: string; args?: unknown[]; clients?: string[]; as?: { role: string } }; wake: boolean }
let sent: Sent[]
let answer: (sent: Sent) => unknown
let there: { runs: boolean; waits: boolean; any: boolean; over?: 'resolved' | 'deleted' }
let told: unknown[][]
let router: FarRouter

const far = {
  hasAny: () => there.any,
  placeOf: (id: string) => (id === 'thr_far' ? { workspaceId: 'ws', project: { config: { id: 'p' } }, thread: { id, ...(there.over === 'resolved' ? { resolvedAt: 'x' } : {}), machine: there.waits ? { at: 'x' } : { at: 'x', ...(there.over === 'deleted' ? {} : { id: 'm' }), since: 'x' } } } : undefined),
  threadAt: (path: string) => (path.startsWith(`${FOLDER}/`) || path === FOLDER ? 'thr_far' : undefined),
  runs: () => there.runs,
  doThere: async (_ws: string, _project: unknown, threadId: string, message: Sent['message'], { wake }: { wake: boolean }) => {
    const one = { threadId, message, wake }
    sent.push(one)
    return answer(one)
  },
} as unknown as FarThreads

const page = (role: Principal['role'] = 'editor', clientId = 'page-1'): RequestContext => ({
  clientId, workspaceId: 'ws', webContentsId: null, principal: { sub: 'u1', orgId: 'o', workspaceId: 'ws', role, name: 'Eddie', kind: 'person', tokenId: 't' },
})
const here: HandlerFn = () => 'from here'
/** The call of a page, after its rights were checked. */
const ask = async (channel: string, args: unknown[], ctx = page()): Promise<unknown> => await router.wrap(channel, here)(ctx, ...args) as unknown

beforeEach(() => {
  sent = []
  told = []
  there = { runs: true, waits: false, any: true }
  answer = () => ({ ok: true, result: encodeWire('from there') })
  router = new FarRouter({ far: () => far, threadOfChat: id => (id === 'chat-far' ? 'thr_far' : undefined), chatsOfThread: id => (id === 'thr_far' ? ['chat-far', 'chat-far-2'] : []), tell: (...args) => { told.push(args) } })
})

describe('where a call of a page is answered', () => {
  it('by the thread, its chat, or a path of its folder; all else in the workspace', async () => {
    for (const [channel, args] of [
      [threads.RUN_APP, ['ws', 'p', 'thr_far']], [sessions.CANCEL, ['chat-far']], [file.READ, [`${FOLDER}/src/a.ts`]], [workbench.READ_DIRECTORY, [{ root: FOLDER, path: '' }]],
      [sourceControl.STATUS, [FOLDER]], [sessions.COMMAND, ['chat-far', { type: 'setPermissionMode', mode: 'ask' }]],
    ] as const) expect([channel, await ask(channel, [...args])]).toEqual([channel, 'from there'])
    for (const [channel, args] of [
      [threads.RUN_APP, ['ws', 'p', 'thr_near']], [sessions.CANCEL, ['chat-near']], [file.READ, ['/data/workspace/shop/a.ts']], [file.READ, [`${FOLDER}-other/a.ts`]],
      // What the workspace keeps of every chat, and what it reads from the messages that it has
      [sessions.COMMAND, ['chat-far', { type: 'rename', name: 'x' }]], [sessions.GET, []], [threads.GET_THREAD_STEPS, ['ws', 'p', 'thr_far']],
    ] as const) expect([channel, await ask(channel, [...args])]).toEqual([channel, 'from here'])
    expect(sent).toHaveLength(6)
  })

  it('what is too large for one message is refused at once, in the words that a page knows', async () => {
    await expect(ask(workbench.WRITE_TEXT_FILE, [`${FOLDER}/big.txt`, 'x'.repeat(8 * 1024 * 1024), {}])).rejects.toMatchObject({ code: 'TRANSFER_TOO_LARGE' })
    expect(sent).toHaveLength(0)
    expect(await ask(workbench.WRITE_TEXT_FILE, [`${FOLDER}/big.txt`, 'x'.repeat(7 * 1024 * 1024), {}])).toBe('from there')
  })

  it('a text that names a folder is no address: neither long ones, nor what is in a list', async () => {
    expect(await ask(file.READ, [`${FOLDER}/${'x'.repeat(5_000)}`])).toBe('from here')
    expect(await ask(RPC_CHANNELS.lsp.ASK, [{ items: [`${FOLDER}/a`] }])).toBe('from here')
  })

  it('settings of a folder are where the folder is, the workspace keeps its own', async () => {
    expect(await ask(hooks.SAVE, [{ cwd: FOLDER, scope: 'project' }])).toBe('from there')
    expect(await ask(hooks.SAVE, [{ cwd: FOLDER, scope: 'workspace' }])).toBe('from here')
  })

  it('the call carries who asks, with the role that was read for this call', async () => {
    await ask(threads.STOP_APP, ['ws', 'p', 'thr_far'], page('owner'))
    expect(sent[0]!.message).toMatchObject({ kind: 'call', client: 'page-1', as: { userId: 'u1', name: 'Eddie', role: 'owner' }, channel: threads.STOP_APP })
    // Somebody whose own roles lack some of the rights (CTL-3)
    const some = page()
    some.principal = { ...some.principal!, rights: ['cowork.threads.start'] }
    await ask(threads.STOP_APP, ['ws', 'p', 'thr_far'], some)
    expect(sent[1]!.message).toMatchObject({ as: { role: 'editor', rights: ['cowork.threads.start'] } })
    // Nobody but a person calls from a page
    const noOne: RequestContext = { clientId: 'x', workspaceId: 'ws', webContentsId: null }
    const platform = page('platform')
    expect([await ask(sessions.CANCEL, ['chat-far'], noOne), await ask(sessions.CANCEL, ['chat-far'], platform)]).toEqual(['from here', 'from here'])
  })

  it('with no thread elsewhere, nothing is looked at', async () => {
    there.any = false
    expect(await ask(sessions.CANCEL, ['chat-far'])).toBe('from here')
    expect(sent).toHaveLength(0)
  })
})

describe('a machine that does not run', () => {
  it('is started by what does something, never by looking, and never by a viewer', async () => {
    there.runs = false
    expect(await ask(file.READ, [`${FOLDER}/a`])).toBe('from here')
    expect(await ask(threads.RUN_APP, ['ws', 'p', 'thr_far'], page('viewer'))).toBe('from here')
    // What a page asks of each chat that it opens
    for (const kind of ['goalGet', 'contextUsage', 'sessionUsage', 'btwHistory', 'mcpPrompts']) {
      expect(await ask(sessions.COMMAND, ['chat-far', { type: 'editorCommand', request: { kind } }])).toBe('from here')
    }
    expect(sent).toHaveLength(0)
    expect(await ask(sessions.COMMAND, ['chat-far', { type: 'editorCommand', request: { kind: 'goalSet', condition: 'Green' } }])).toBe('from there')
    expect(sent.splice(0).map(one => one.wake)).toEqual([true])
    expect(await ask(threads.RUN_APP, ['ws', 'p', 'thr_far'])).toBe('from there')
    expect(sent.map(one => one.wake)).toEqual([true])
  })

  it('a thread that waits for its machine is still here', async () => {
    there.waits = true
    expect(await ask(threads.RUN_APP, ['ws', 'p', 'thr_far'])).toBe('from here')
  })

  it('it says when to try again, and what went wrong there keeps its code', async () => {
    const failsWith = async (error: Error) => {
      answer = () => { throw error }
      return ask(threads.RUN_APP, ['ws', 'p', 'thr_far']).then(result => ({ result }), (caught: CodedError) => ({ code: caught.code, reason: (caught.data as { reason?: string } | undefined)?.reason }))
    }
    expect(await failsWith(new MachineStarts())).toEqual({ code: 'HANDLER_ERROR', reason: 'thread_machine_starts' })
    expect(await failsWith(new LineError('away', 'gone'))).toEqual({ code: 'HANDLER_ERROR', reason: 'thread_machine_away' })
    // It fell asleep just now
    expect(await failsWith(new LineError('asleep', 'sleeps'))).toEqual({ result: 'from here' })
    answer = () => ({ ok: false, error: { code: 'FORBIDDEN_ROLE', message: 'no', data: { need: 'editor' } } })
    await expect(ask(threads.RUN_APP, ['ws', 'p', 'thr_far'])).rejects.toMatchObject({ code: 'FORBIDDEN_ROLE', message: 'no', data: { need: 'editor' } })
    // A code that this version does not know
    answer = () => ({ ok: false, error: { code: 'NEW_IN_2030', message: 'no' } })
    await expect(ask(threads.RUN_APP, ['ws', 'p', 'thr_far'])).rejects.toMatchObject({ code: 'HANDLER_ERROR' })
  })
})

describe('what a machine opened', () => {
  const browser = { id: 'b1', sessionId: 'chat-far' }

  it('its browsers, terminals and debug sessions are its own until it stops', async () => {
    router.pushed('thr_far', { channel: browserPane.STATE_CHANGED, args: [browser] })
    router.pushed('thr_far', { channel: terminal.LIST_CHANGED, args: ['chat-far', [{ terminalId: 't1' }]] })
    await ask(debug.START, ['d1', { cwd: FOLDER }])
    for (const [channel, id] of [[browserPane.CLICK, 'b1'], [terminal.WRITE, 't1'], [debug.STOP, 'd1']] as const) expect(await ask(channel, [id])).toBe('from there')
    expect(await router.wrap(browserPane.LIST, () => [{ id: 'here' }])(page())).toEqual([{ id: 'here' }, browser])
    router.gone('thr_far')
    expect(told).toEqual([[browserPane.REMOVED, 'b1']])
    for (const [channel, id] of [[browserPane.CLICK, 'b1'], [terminal.WRITE, 't1'], [debug.STOP, 'd1']] as const) expect(await ask(channel, [id])).toBe('from here')
    expect(await router.wrap(browserPane.LIST, () => [])(page())).toEqual([])
  })

  it('a browser that was closed there is known no more', async () => {
    router.pushed('thr_far', { channel: browserPane.STATE_CHANGED, args: [browser] })
    router.pushed('thr_far', { channel: browserPane.REMOVED, args: ['b1'] })
    expect(await ask(browserPane.CLICK, ['b1'])).toBe('from here')
  })

  it('a browser that a page opens for a chat is where the chat is, and is known at once', async () => {
    expect(await ask(browserPane.CREATE, [{ id: 'mine', show: true }])).toBe('from here')
    answer = () => ({ ok: true, result: encodeWire('b2') })
    expect(await ask(browserPane.CREATE, [{ show: true, bindToSessionId: 'chat-far' }])).toBe('b2')
    expect(await ask(browserPane.NAVIGATE, ['b2', 'https://example.com'])).toBe('b2')
    expect(sent.map(one => [one.message.channel, one.wake])).toEqual([[browserPane.CREATE, true], [browserPane.NAVIGATE, false]])
  })

  it('a recording ends where its page began it', async () => {
    await ask(browserWorkflow.START, ['chat-far'])
    expect(await ask(browserWorkflow.STATUS, [], page('editor', 'page-2'))).toBe('from here')
    expect(await ask(browserWorkflow.STOP, [])).toBe('from there')
    expect(await ask(browserWorkflow.STATUS, [])).toBe('from here')
  })
})

describe('what a page watches', () => {
  const channel = workbench.WATCH_FILES
  const watch = (paths: string[]) => {
    let mine: unknown
    return router.wrap(channel, (_ctx, given) => { mine = given })(page(), paths).then(() => mine)
  }

  it('each machine gets its own part of the list, and hears when that ends', async () => {
    expect(await watch(['/data/workspace/shop/a', `${FOLDER}/b`])).toEqual(['/data/workspace/shop/a'])
    expect(sent.map(one => one.message.args)).toEqual([[[`${FOLDER}/b`]]])
    await watch(['/data/workspace/shop/a'])
    expect(sent[1]!.message.args).toEqual([[]])
    // Told once
    await watch(['/data/workspace/shop/a'])
    expect(sent).toHaveLength(2)
  })

  it('a page that goes is told to the machine that it had something of', async () => {
    router.pageGone('page-1')
    expect(sent).toHaveLength(0)
    await watch([`${FOLDER}/b`])
    router.pageGone('page-1')
    expect(sent.at(-1)).toMatchObject({ message: { kind: 'left', clients: ['page-1'] }, wake: false })
    router.pageGone('page-1')
    expect(sent).toHaveLength(2)
  })
})

describe('the table', () => {
  /** What the workspace answers of a thread wherever it runs, from what its machine told it. A new call of these groups belongs here, or into `THERE`. */
  const ANSWERED_HERE: Record<string, string> = {
    // Its messages, files and marks are kept here; a message to it waits here until its machine has it
    sessions: 'get getUnreadSummary markAllRead create getMessages getMetadata sendMessage getPendingPlanExecution getPermissionModeState getFiles getNotes setNotes watchFiles unwatchFiles searchContent export getCopy import',
    // What a person picks or uploads comes to the workspace, and goes along with the message
    file: 'openDialog readUserAttachment storeAttachment generateThumbnail uploadToWorkspace',
    git: 'listRepos createWorktree',
    'browser-pane': 'list',
    // Written into the workspace's own list
    'browser-workflow': 'save',
    threads: `getSettings setSettings getProject getSummaries checkGitHubCli sendMessage openProject stopThread setThreadMarks markRead resolveThread reopenThread updateProjectSettings getSettingsInfo
      restartCoordinator stopCoordinator savePastedFile measureWorktrees cardAction getThreadSteps getApps recordingPreview getThreadStep sendToThread runInsights useInsightsChange rememberInsights setPrSwitch stackAction
      getPrJobLog getPrText answerBudget resumeThreads setViewing editMessage deleteMessage toggleReaction retryCoordinator askSideQuestion stopSideQuestion getSideQuestions clearSideQuestions getThreadChanges
      applyToFolder moveBackToFolder getMoveTargets moveChatToThread setPaused continueChat compareThreads keepAttempt setThreadMachine answerMemoryNote getGoal setGoal actOnGoal tryGoal findGoalNumbers`,
  }

  it('says of every call about a chat, a folder, a browser or a terminal where it is answered', () => {
    const groups = ['sessions', 'threads', 'file', 'fs', 'git', 'workbench', 'sourceControl', 'review', 'lsp', 'debug', 'terminal', 'chatContext', 'browser-pane', 'browser-workflow']
    const offered = Object.entries(CLOUD_CHANNELS).filter(([, entry]) => entry.minRole && entry.status === 'available').map(([channel]) => channel)
    expect(groups.filter(group => !offered.some(channel => channel.startsWith(`${group}:`)))).toEqual([])
    const missing = offered.filter((channel) => {
      const [group, name] = channel.split(':') as [string, string]
      return groups.includes(group) && !(channel in THERE) && !WATCHES.has(channel) && !ANSWERED_HERE[group]?.split(/\s+/).includes(name)
    })
    expect(missing).toEqual([])
  })

  it('names only calls that a page of a workspace may make', () => {
    expect([...Object.keys(THERE), ...WATCHES].filter(channel => CLOUD_CHANNELS[channel]?.host !== 'runner')).toEqual([])
  })
})

describe('the screen of a thread that works on a machine of its own', () => {
  const running = { status: 'running', size: { width: 1440, height: 900 }, programs: ['Calculator'] }
  const asleep = { status: 'asleep', size: { width: 1440, height: 900 }, programs: [], threadId: 'thr_far' }

  it('is asked there, by the chat beside which a person looks; without one, or beside another chat, it is the workspace\'s', async () => {
    answer = () => ({ ok: true, result: encodeWire(running) })
    expect(await ask(screen.STATE, ['chat-far'])).toEqual({ ...running, threadId: 'thr_far' })
    for (const args of [[], ['chat-near'], [undefined]]) expect(await ask(screen.STATE, args)).toBe('from here')
    // What a person types there is no address, whatever it says
    expect(await ask(screen.INPUT, [{ kind: 'text', text: 'chat-far' }])).toBe('from here')
    expect(await ask(screen.INPUT, [[{ kind: 'text', text: `${FOLDER}/a` }], 'chat-near'])).toBe('from here')
    expect(sent.splice(0)).toHaveLength(1)
    answer = () => ({ ok: true, result: encodeWire('from there') })
    for (const [channel, args] of [
      [screen.TAKEOVER, ['take-over', 'chat-far']], [screen.COPY, ['chat-far']], [screen.WATCH, [{ width: 800 }, 'chat-far']], [screen.UNWATCH, ['chat-far']], [screen.FRAME_ACK, [7, 'chat-far']],
      [screen.INPUT, [[{ kind: 'text', text: 'hello' }], 'chat-far']], [screen.SET_SIZE, [{ width: 1280, height: 800 }, 'chat-far']], [screen.STOP, ['chat-far']], [screen.START, ['chat-far']],
    ] as const) expect([channel, await ask(channel, [...args])]).toEqual([channel, 'from there'])
    expect(sent.map(one => one.wake)).toEqual([...Array<boolean>(8).fill(false), true])
  })

  it('while its machine sleeps nobody gets the workspace\'s in its place, and only Start wakes it, for who may', async () => {
    there.runs = false
    const workspace: HandlerFn = () => running
    const state = (ctx = page()) => router.wrap(screen.STATE, workspace)(ctx, 'chat-far') as Promise<unknown>
    expect(await state()).toEqual(asleep)
    const off: HandlerFn = () => ({ ...running, status: 'off' })
    expect(await router.wrap(screen.STATE, off)(page(), 'chat-far')).toMatchObject({ status: 'off', threadId: 'thr_far' })
    for (const [channel, args] of [[screen.TAKEOVER, ['take-over']], [screen.COPY, []], [screen.WATCH, [{}]], [screen.INPUT, [[]]], [screen.STOP, []], [screen.SET_SIZE, [{}]]] as const) {
      await expect(ask(channel, [...args, 'chat-far'])).rejects.toThrow('The screen is not running.')
    }
    expect([await ask(screen.UNWATCH, ['chat-far']), await ask(screen.FRAME_ACK, [3, 'chat-far'])]).toEqual([undefined, undefined])
    await expect(ask(screen.START, ['chat-far'], page('viewer'))).rejects.toThrow('The screen is not running.')
    expect(sent).toHaveLength(0)
    expect(await ask(screen.START, ['chat-far'])).toBe('from there')
    expect(sent.map(one => one.wake)).toEqual([true])
  })

  it('of a resolved thread, or one whose machine is deleted, nothing starts a machine for a look', async () => {
    there.runs = false
    for (const over of ['resolved', 'deleted'] as const) {
      there.over = over
      expect(await router.wrap(screen.STATE, () => running)(page(), 'chat-far')).toEqual({ ...asleep, gone: true })
      await expect(ask(screen.START, ['chat-far'])).rejects.toThrow('The screen is not running.')
    }
    expect(sent).toHaveLength(0)
  })

  it('its state goes to the pages with the chats of the thread, its picture with the thread, and when the machine falls asleep they hear it once', () => {
    expect(router.pushed('thr_far', { channel: screen.THREAD_STATE_CHANGED, args: [running] })).toEqual([{ ...running, threadId: 'thr_far' }, ['chat-far', 'chat-far-2']])
    expect(router.pushed('thr_far', { channel: screen.FRAME, to: 'page-1', args: ['frame'] })).toEqual(['frame', 'thr_far'])
    router.gone('thr_far')
    router.gone('thr_far')
    expect(told).toEqual([[screen.THREAD_STATE_CHANGED, asleep, ['chat-far', 'chat-far-2']]])
    // Where the screen is switched off, there is nothing to hear
    told = []
    router.pushed('thr_far', { channel: screen.THREAD_STATE_CHANGED, args: [{ ...running, status: 'off' }] })
    router.gone('thr_far')
    expect(told).toEqual([])
  })
})
