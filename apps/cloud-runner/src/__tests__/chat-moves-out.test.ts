/**
 * CLI-6 on the runner: `chatMoves:look`, `give` and `gone` with real Git folders and a stand-in of the platform's internal routes that is as
 * strict as they are. What comes out is read by the code of the computer (`@nexgile/server-core/chat-moves/take`). The chats are made in
 * memory here; joining them, also after a crash, is in `packages/server-core/src/chat-moves/__tests__/joining.test.ts`.
 *
 * - What the look says, also of a chat that works; what of it stays here: the keys, and what the platform need not know.
 * - An agent that ends its step, one that is stopped at once, one that waits for an answer; asked again while the file is made.
 * - A line that breaks for a while, parts that get lost, a platform that says the move is over, a full disk, Git in the middle of something.
 * - Told that it arrived, not told and proven by the chat that comes back, stopped, and what a runner that died left behind.
 * - The switch, a call without a person, arguments that are none. No name, no path and no address is in a log line.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readdirSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ChatMoveMark } from '@nexgile/core/types'
import { CHAT_MOVE_LIMITS, chatMoveParts } from '@nexgile/platform-client'
import type { ChatMovesGiveArgs, ChatMovesGiveResult } from '@nexgile/platform-client/internal'
import { readManifest } from '@nexgile/server-core/chat-moves/manifest'
import { PackReader } from '@nexgile/server-core/chat-moves/pack-file'
import type { ChatToMove } from '@nexgile/server-core/chat-moves/send'
import type { HandlerFn, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { choosePlace, makeFolder } from '../../../../packages/server-core/src/chat-moves/git-apply.ts'
import { commit, git, put, says, setUp, tearDown, world, type World } from '../../../../packages/server-core/src/chat-moves/__tests__/move-lib.ts'
import { CHAT_MOVES_FEATURE, MovedFolders, registerChatMoveHandlers, RunnerChatMoves, type ChatMovesEngine } from '../chat-moves.ts'
import { setDisabledFeatures } from '../disabled-features.ts'
import { setLogWriters } from '../log.ts'

setDefaultTimeout(60_000)

const TOKEN = 'nrs_a-session-of-the-runner'
const PERSON = randomUUID()
const KEY = `ghp_${'a1B2c3D4'.repeat(4)}abcd`
let lines: string[] = []
let restoreLog: () => void
beforeAll(() => {
  setUp()
  restoreLog = setLogWriters({ info: line => lines.push(line), warn: line => lines.push(line), error: line => lines.push(line) })
})
afterAll(() => {
  restoreLog()
  tearDown()
})
beforeEach(() => { lines = [] })
afterEach(() => {
  setDisabledFeatures([])
  for (const line of lines) expect(line).not.toMatch(/Why is the|shop-demo|voucher|\/cloud\/|\/tmp\/|nrs_|ghp_/)
})

type Refuse = (method: string, path: string, call: number) => Response | Promise<Response> | null
const refusal = (status: number, code: string) => new Response(JSON.stringify({ error: { code, message: code } }), { status })

/** A workspace in which a chat works on a branch, and its platform. */
function runnerOf(w: World) {
  git(w.cloud, 'remote', 'set-url', 'origin', 'https://github.com/acme/shop-demo.git')
  put(w.cloud, 'src/voucher.ts', 'export const voucher = 1\n')
  git(w.cloud, 'switch', '-qc', 'voucher')
  commit(w.cloud, 'voucher')
  appendFileSync(join(w.cloud, 'src/total.ts'), '// changed\n')
  put(w.cloud, 'test/pay.ts', `const key = '${KEY}'\n`)
  put(w.cloud, '.env', 'KEY=1\n')
  const chatFolder = join(w.dir, 'chat')
  mkdirSync(chatFolder, { recursive: true })
  const chat = {
    id: 'calm-river', name: 'Why is the total wrong?', folder: chatFolder, workingDirectory: w.cloud as string | undefined, additionalDirectories: [], isWorking: false,
    moves: [{ id: 'm-in', way: 'in', at: 1, other: { side: 'computer' }, lastMessageId: 'm1' }] as ChatMoveMark[],
    lacks: { sources: [], browser: false, computer: false }, settings: { sources: [] },
    messages: [{ id: 'm1', type: 'user', content: 'Why?', timestamp: 1 }, { id: 'm2', type: 'assistant', content: 'The tax.', timestamp: 2 }],
  }
  const disk = { written: async () => {} }
  const steps = { asked: [] as Array<'after_step' | 'now' | null>, left: 0, waits: false }
  const marks: Array<[string, string, ChatMoveMark | null]> = []
  const engine: ChatMovesEngine = {
    waitForSessionsLoaded: async () => {}, hasMovedChat: () => false, makeMovedChat: async () => {}, deleteSession: async () => {}, foldersOfChat: () => null, partnerOfMoves: async () => null,
    joinMovedChat: async () => {}, forgetMove: async () => {}, tellBeside: async () => {},
    chatToMove: async (id, workspaceId, options) => {
      if (id !== chat.id || workspaceId !== 'ws') return null
      if (!options?.isLook) expect(steps.left).toBe(0)
      return { ...chat, isWorking: steps.left > 0 } as unknown as ChatToMove
    },
    endStep: async (_, how) => {
      steps.asked.push(how)
      if (how === 'now') steps.left = 0
      else if (how === 'after_step' && !steps.waits) steps.left = Math.max(0, steps.left - 1)
      return steps.left === 0
    },
    markChatMoved: async (...args) => { await disk.written(); marks.push(args) },
  }
  const platform = { full: false, refuse: null as Refuse | null, calls: [] as string[], size: 0, parts: new Map<number, Uint8Array>(), files: [] as Uint8Array[] }
  const configDir = join(w.dir, 'config')
  const fetch = async (url: string, init: RequestInit) => {
    expect(new Headers(init.headers).get('authorization')).toBe(`Bearer ${TOKEN}`)
    const at = new URL(url)
    const rest = /^\/internal\/v1\/runner\/chat-moves\/[0-9a-f-]{36}\/(.+)$/.exec(at.pathname)![1]!
    platform.calls.push(`${init.method} ${rest}`)
    const refused = await platform.refuse?.(init.method!, rest, platform.calls.length)
    if (refused) return refused
    if (rest === 'begin') {
      platform.size = (JSON.parse(init.body as string) as { sizeBytes: number }).sizeBytes
      platform.parts.clear()
      return Response.json({ partBytes: CHAT_MOVE_LIMITS.partBytes, parts: chatMoveParts(platform.size) })
    }
    if (rest === 'finish') {
      const file = Buffer.concat(Array.from({ length: chatMoveParts(platform.size) }, (_, i) => platform.parts.get(i + 1)!))
      expect(file.length).toBe(platform.size)
      platform.files.push(new Uint8Array(file))
      return Response.json({ state: 'ready' })
    }
    const bytes = init.body as Uint8Array
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(at.searchParams.get('sha256')!)
    platform.parts.set(Number(rest.split('/')[1]), bytes.slice())
    return Response.json({ part: 1, sizeBytes: bytes.length })
  }
  const create = () => new RunnerChatMoves({
    baseUrl: 'http://platform.test', token: () => TOKEN, configDir, workspaceRoot: join(w.dir, 'cloud'), workspace: () => ({ id: 'ws', name: 'Shop' }), checkouts: () => [], engine: () => engine,
    newChatId: () => 'new', sources: () => [], moved: new MovedFolders(configDir), diskFull: () => platform.full, used: () => {}, backoffMs: 2, fetch,
  })
  const folder = join(configDir, 'chat-moves-out')
  const args = (more: Partial<ChatMovesGiveArgs> = {}): ChatMovesGiveArgs => ({ moveId: randomUUID(), chatId: chat.id, has: [], stop: 'after_step', ...more })
  return { w, chat, steps, disk, marks, platform, folder, create, moves: create(), args, left: () => (existsSync(folder) ? readdirSync(folder).sort() : []) }
}
type Runner = ReturnType<typeof runnerOf>

/** Asks until it is over, as the desktop app does. */
async function given(runner: Runner, args: ChatMovesGiveArgs, moves = runner.moves): Promise<ChatMovesGiveResult> {
  for (;;) {
    const answer = await moves.out.give(args)
    if (answer.state === 'stored' || answer.state === 'failed') return answer
    await Bun.sleep(5)
  }
}

/** The file as the computer reads it, and its folder made there. */
async function opened({ w, platform }: Runner, checkout: string | null = w.computer) {
  const path = join(w.dir, `${randomUUID()}.move`)
  writeFileSync(path, platform.files.at(-1)!)
  const reader = await PackReader.open(path)
  const pack = readManifest(reader)
  const place = pack.folders[0] ? await choosePlace(pack.folders[0], { checkout, parent: join(w.dir, 'computer') }) : null
  if (place) await makeFolder(reader, pack.folders[0]!, place)
  return { reader, pack, folder: place?.folder }
}

describe('what a computer hears of a chat', () => {
  it('its folder, its branch, its commits and its moves; no key, and nothing of a chat that is not here', async () => {
    const runner = runnerOf(world())
    runner.chat.moves.push({ id: 'm-beside', way: 'in', at: 2, other: { side: 'computer' }, lastMessageId: 'm2', cameAs: 'another' })
    const { look } = await runner.moves.out.look({ chatId: 'calm-river' })
    expect(look).toMatchObject({ chat: { id: 'calm-river', name: 'Why is the total wrong?' }, isWorking: false, moves: [{ id: 'm-in', lastMessageId: 'm1' }] })
    expect(look!.folders[0]).toMatchObject({ name: 'shop-demo', branch: 'voucher', commits: 1, fileCount: 2, ignored: ['.env'] })
    expect(look!.asks[0]!.remotes).toEqual([{ name: 'origin', url: 'https://github.com/acme/shop-demo.git' }])
    expect(look!.asks[0]!.commits).toContain(git(runner.w.cloud, 'rev-parse', 'HEAD~1').trim())
    expect(JSON.stringify(look)).not.toMatch(/ghp_|"keys"|pay\.ts","line/)
    expect(await runner.moves.out.look({ chatId: 'nobody' })).toEqual({ look: null })
    expect(runner.steps.asked).toEqual([])
  })

  it('while the agent works it is only looked at', async () => {
    const runner = runnerOf(world())
    runner.steps.left = 3
    const looks = await Promise.all([runner.moves.out.look({ chatId: 'calm-river' }), runner.moves.out.look({ chatId: 'calm-river' })])
    expect(looks.map(one => one.look!.isWorking)).toEqual([true, true])
    expect(runner.steps).toMatchObject({ left: 3, asked: [] })
  })
})

describe('the file', () => {
  it('holds the chat with its key, its commits and its changes, and not the ignored files', async () => {
    const runner = runnerOf(world())
    const args = runner.args({ has: [[git(runner.w.computer, 'rev-parse', 'HEAD').trim()]] })
    expect(await given(runner, args)).toEqual({ state: 'stored' })
    const { pack, folder } = await opened(runner)
    expect(pack).toMatchObject({ id: args.moveId, from: { side: 'cloud', system: 'linux' }, chat: { id: 'calm-river', lastMessageId: 'm2', moves: [{ id: 'm-in', lastMessageId: 'm1' }] } })
    expect(says(folder!)).toEqual(says(runner.w.cloud))
    expect(await Bun.file(join(folder!, 'test/pay.ts')).text()).toContain(KEY)
    expect(existsSync(join(folder!, '.env'))).toBe(false)
    // Only what the computer lacks: the one commit
    expect(pack.folders[0]!.git!.bases).toEqual(args.has[0]!)
    // Asked again it says the same and does nothing
    const calls = runner.platform.calls.length
    expect(await runner.moves.out.give(args)).toEqual({ state: 'stored' })
    expect(runner.platform.calls).toHaveLength(calls)
    expect(runner.left()).toEqual([`${args.moveId}.json`])
    expect(lines.some(line => line.includes('runner.chat_given'))).toBe(true)
  })

  it('without anything that the computer has: the whole history goes, and a commit that is none of this chat does not count', async () => {
    const runner = runnerOf(world())
    await given(runner, runner.args({ has: [['a'.repeat(40)]] }))
    const { pack, folder } = await opened(runner, null)
    expect(pack.folders[0]!.git!.bases).toEqual([])
    expect(says(folder!)).toEqual(says(runner.w.cloud))
  })

  it('12 MB in three parts, with a line that is away for a while and parts that get lost', async () => {
    const runner = runnerOf(world())
    put(runner.w.cloud, 'big.bin', randomBytes(12 * 1024 * 1024))
    const seen = new Map<string, number>()
    runner.platform.refuse = (method, rest) => {
      const times = (seen.get(rest) ?? 0) + 1
      seen.set(rest, times)
      if (times > 6) return null
      if (times % 3 === 0) throw new TypeError('the line is gone')
      return refusal(times % 2 ? 503 : 429, method)
    }
    expect(await given(runner, runner.args())).toEqual({ state: 'stored' })
    expect(runner.platform.parts.size).toBe(3)
    expect(says((await opened(runner)).folder!)).toEqual(says(runner.w.cloud))
  })

  it('a line that stays away: it failed, nothing is left here, and asked again it begins anew', async () => {
    const runner = runnerOf(world())
    const args = runner.args()
    runner.platform.refuse = () => { throw new TypeError('the line is gone') }
    expect(await given(runner, args)).toEqual({ state: 'failed', failure: 'failed' })
    expect(runner.left()).toEqual([])
    runner.platform.refuse = null
    expect(await given(runner, args)).toEqual({ state: 'stored' })
  })

  it('the platform says that the move is over: nothing is asked twice', async () => {
    const runner = runnerOf(world())
    runner.platform.refuse = (_, rest) => (rest.startsWith('parts') ? refusal(409, 'conflict') : null)
    expect((await given(runner, runner.args())).state).toBe('failed')
    expect(runner.platform.calls).toEqual(['POST begin', 'PUT parts/1'])
  })

  it('a full disk, Git in the middle of something, a chat that is gone: each is said', async () => {
    const runner = runnerOf(world())
    runner.platform.full = true
    expect(await given(runner, runner.args())).toEqual({ state: 'failed', failure: 'no_room' })
    runner.platform.full = false
    expect(await given(runner, runner.args({ chatId: 'nobody' }))).toEqual({ state: 'failed', failure: 'no_chat' })
    mkdirSync(join(runner.w.cloud, '.git/rebase-merge'))
    expect(await given(runner, runner.args())).toEqual({ state: 'failed', failure: 'folder' })
    expect([runner.left(), runner.platform.calls]).toEqual([[], []])
  })

  it('a chat without a folder goes as it is', async () => {
    const runner = runnerOf(world())
    runner.chat.workingDirectory = undefined
    expect(await given(runner, runner.args())).toEqual({ state: 'stored' })
    expect((await opened(runner)).pack).toMatchObject({ folders: [], works: null, chat: { messages: 2 } })
  })
})

describe('an agent that works', () => {
  it('ends its step first; the file is made after that', async () => {
    const runner = runnerOf(world())
    runner.steps.left = 4
    const args = runner.args()
    const first = runner.moves.out.give(args)
    expect(['ending_step', 'packing', 'stored']).toContain((await first).state)
    expect(await given(runner, args)).toEqual({ state: 'stored' })
    expect(runner.steps.asked).toEqual(['after_step', 'after_step', 'after_step', 'after_step'])
  })

  it('waits for an answer of a person, or for a long command: "ending_step" until the person says now', async () => {
    const runner = runnerOf(world())
    Object.assign(runner.steps, { left: 1, waits: true })
    const args = runner.args()
    expect(await runner.moves.out.give(args)).toEqual({ state: 'ending_step' })
    expect(await runner.moves.out.give(args)).toEqual({ state: 'ending_step' })
    expect(runner.platform.calls).toEqual([])
    expect(await given(runner, { ...args, stop: 'now' })).toEqual({ state: 'stored' })
  })

  it('stopped by the person meanwhile: the agent may go on', async () => {
    const runner = runnerOf(world())
    Object.assign(runner.steps, { left: 1, waits: true })
    const args = runner.args()
    await runner.moves.out.give(args)
    expect(await runner.moves.drop({ moveId: args.moveId })).toEqual({ chatId: null })
    expect(runner.steps.asked.at(-1)).toBeNull()
    expect([runner.left(), runner.platform.calls, runner.steps.left]).toEqual([[], [], 1])
  })
})

describe('the chat is on the computer', () => {
  it('told: the one here says so, once', async () => {
    const runner = runnerOf(world())
    const args = runner.args()
    await given(runner, args)
    expect(await runner.moves.out.gone({ moveId: args.moveId, chatId: 'bright-lake' })).toEqual({ isTold: true })
    expect(runner.marks).toEqual([['calm-river', args.moveId, { id: args.moveId, way: 'out', at: expect.any(Number), lastMessageId: 'm2', other: { side: 'computer', chatId: 'bright-lake' } }]])
    expect(runner.left()).toEqual([])
    expect(await runner.moves.out.gone({ moveId: args.moveId, chatId: 'bright-lake' })).toEqual({ isTold: false })
    expect(runner.marks).toHaveLength(1)
  })

  it('what is needed to say it stays until the chat says it on the disk', async () => {
    const runner = runnerOf(world())
    const args = runner.args()
    await given(runner, args)
    const kept = runner.left()
    expect(kept).toContain(`${args.moveId}.json`)
    let written = () => {}
    runner.disk.written = () => new Promise<void>(resolve => { written = resolve })
    const told = runner.moves.out.gone({ moveId: args.moveId, chatId: 'bright-lake' })
    await Bun.sleep(20)
    expect(runner.left()).toEqual(kept)
    written()
    expect(await told).toEqual({ isTold: true })
    expect(runner.left()).toEqual([])
  })

  it('nobody told it, and the runner started again: the chat that comes back proves it', async () => {
    const runner = runnerOf(world())
    const args = runner.args()
    await given(runner, args)
    const moves = runner.create()
    await moves.out.arrivedWith(['another', args.moveId])
    expect(runner.marks.map(([chat, move, mark]) => [chat, move, mark!.way, mark!.lastMessageId])).toEqual([['calm-river', args.moveId, 'out', 'm2']])
    expect(runner.left()).toEqual([])
  })

  it('what a runner that died left behind goes with the next one; a note is kept for a while', async () => {
    const runner = runnerOf(world())
    mkdirSync(runner.folder, { recursive: true })
    const [half, old, fresh] = [randomUUID(), randomUUID(), randomUUID()]
    writeFileSync(join(runner.folder, `${half}.move`), 'half of a file')
    for (const id of [old, fresh]) writeFileSync(join(runner.folder, `${id}.json`), '{}')
    const long = new Date(Date.now() - 100 * 86_400_000)
    utimesSync(join(runner.folder, `${old}.json`), long, long)
    const args = runner.args()
    await given(runner, args)
    expect(runner.left()).toEqual([`${args.moveId}.json`, `${fresh}.json`].sort())
  })
})

describe('the channels', () => {
  const served = (moves: Parameters<typeof registerChatMoveHandlers>[1]) => {
    const handlers = new Map<string, HandlerFn>()
    registerChatMoveHandlers({ handle: (channel: string, handler: HandlerFn) => handlers.set(channel, handler) } as unknown as RpcServer, moves)
    return async (channel: string, args: unknown, sub: string | undefined = PERSON) => handlers.get(channel)!({ principal: { kind: 'platform', service: 'chat-moves', ...(sub ? { actingFor: { sub } } : {}) } } as unknown as RequestContext, args)
  }
  const { LOOK, GIVE, GONE } = RPC_CHANNELS.chatMoves

  it('each needs a person and its arguments', async () => {
    const runner = runnerOf(world())
    const call = served(runner.moves)
    expect(await call(LOOK, { chatId: 'nobody' })).toEqual({ look: null })
    for (const channel of [LOOK, GIVE, GONE]) {
      await expect(call(channel, { chatId: 'nobody', moveId: randomUUID(), has: [], stop: 'now' }, '')).rejects.toThrow('for a person')
      await expect(call(channel, { moveId: '../x', chatId: '' })).rejects.toThrow()
    }
    await expect(call(GIVE, { ...runner.args(), has: [['--output=/etc/x']] })).rejects.toThrow()
    await expect(served(null)(LOOK, { chatId: 'x' })).rejects.toThrow('takes no chats')
  })

  it('switched off: no look and no file; that it arrived is still written down', async () => {
    const runner = runnerOf(world())
    const args = runner.args()
    await given(runner, args)
    setDisabledFeatures([CHAT_MOVES_FEATURE])
    const call = served(runner.moves)
    await expect(call(LOOK, { chatId: 'calm-river' })).rejects.toThrow('switched off')
    await expect(call(GIVE, runner.args())).rejects.toThrow('switched off')
    expect(await call(GONE, { moveId: args.moveId, chatId: 'bright-lake' })).toEqual({ isTold: true })
  })
})
