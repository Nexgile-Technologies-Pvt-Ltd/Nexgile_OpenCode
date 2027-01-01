/**
 * CLI-5 on the runner: `chatMoves:prepare`, `take` and `drop` with files that the desktop app's own code packed
 * (`@nexgile/server-core/chat-moves/send`), real Git folders, and a stand-in of the platform's content route. The chat itself is
 * made in memory here; how the real engine makes it, also after a crash, is in `packages/server-core/src/chat-moves/__tests__`.
 *
 * - Where a folder goes: a worktree of the connected repository, or a folder of its own that its owner may trust.
 * - A line that breaks, a piece that is too short, an answer of another file, a file that is gone; a full disk; a newer file; a damaged one.
 * - Asked twice, also at once; dropped before and after; what a start finds of a move that was cut off.
 * - The switch, a call without a person, arguments that are none. No name, no path and no address is in a log line.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { TRANSFER_PART_BYTES, TRANSFER_SIZE_HEADER } from '@nexgile/platform-client/internal'
import { packMove } from '@nexgile/server-core/chat-moves/send'
import type { NewChat } from '@nexgile/server-core/chat-moves/take'
import type { HandlerFn, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import { isFolderTrusted, setConfigFolderTrustRule } from '@nexgile/shared/config'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { commit, files, git, put, says, setUp, tearDown, world, type World } from '../../../../packages/server-core/src/chat-moves/__tests__/move-lib.ts'
import { CHAT_MOVES_FEATURE, MovedFolders, registerChatMoveHandlers, RunnerChatMoves, type ChatMovesEngine } from '../chat-moves.ts'
import { setDisabledFeatures } from '../disabled-features.ts'
import type { ConnectedCheckout } from '../github/checkouts.ts'
import { setLogWriters } from '../log.ts'
import { restoreTrustedFolders, saveTrustedFolders } from '../trust/__tests__/fixtures.ts'
import { TrustService } from '../trust/service.ts'
import { worktreeTrustRule } from '../trust/worktree-trust.ts'

setDefaultTimeout(60_000)

const HOST_URL = 'https://github.com/acme/shop-demo.git'
const TOKEN = 'nrs_a-session-of-the-runner'
const PERSON = randomUUID()
let lines: string[] = []
let restoreLog: () => void
let trusted: string[]
beforeAll(() => {
  setUp()
  trusted = saveTrustedFolders()
  restoreLog = setLogWriters({ info: line => lines.push(line), warn: line => lines.push(line), error: line => lines.push(line) })
})
afterAll(() => {
  restoreLog()
  restoreTrustedFolders(trusted)
  setConfigFolderTrustRule(null)
  tearDown()
})
beforeEach(() => { lines = [] })
afterEach(() => {
  setDisabledFeatures([])
  // What a line of the log may not say: the chat, the folder, the branch, a path, the token
  for (const line of lines.filter(line => !line.includes('trust.'))) expect(line).not.toMatch(/Why is the|shop-demo|voucher|notes-of-ana|\/cloud\/|\/tmp\/|nrs_/)
})

/** What only a chat that joins or leaves needs: `chat-moves-out.test.ts` has the real one. */
const outEngine = (): Omit<ChatMovesEngine, 'waitForSessionsLoaded' | 'hasMovedChat' | 'makeMovedChat' | 'deleteSession'> => ({
  foldersOfChat: () => null, partnerOfMoves: async () => null, joinMovedChat: async () => {}, forgetMove: async () => {}, tellBeside: async () => {},
  chatToMove: async () => null, endStep: async () => true, markChatMoved: async () => {},
})

interface Made { id: string; workspaceId: string; person: string | undefined; chat: NewChat; messages: number }
type Answer = (offset: number, call: number) => Response | Promise<Response> | null

/** A workspace with its platform. */
function runnerOf(w: World, options: { checkouts?: Array<Partial<ConnectedCheckout>>; sources?: string[] } = {}) {
  const root = join(w.dir, 'cloud')
  const configDir = join(w.dir, 'config')
  mkdirSync(join(configDir, 'worktrees'), { recursive: true })
  const pack = { bytes: new Uint8Array(0) as Uint8Array, full: false, answer: null as Answer | null, calls: [] as number[] }
  const made: Made[] = []
  const engine: ChatMovesEngine & { breaks?: Error } = {
    waitForSessionsLoaded: async () => {},
    hasMovedChat: id => made.some(one => one.id === id),
    ...outEngine(),
    async makeMovedChat(workspaceId, chat, person) {
      if (engine.breaks) throw engine.breaks
      const folder = join(w.dir, 'chats', chat.id)
      mkdirSync(folder, { recursive: true })
      made.push({ id: chat.id, workspaceId, person, chat, messages: (await chat.fill(folder)).messages.length })
    },
    deleteSession: async id => { made.splice(made.findIndex(one => one.id === id), 1) },
  }
  const checkouts = (options.checkouts ?? [{}]).map(more => ({ id: 'r1', nameWithOwner: 'acme/shop-demo', path: w.cloud, defaultBranch: 'main', cloneUrl: HOST_URL, ...more }) as ConnectedCheckout)
  const moved = new MovedFolders(configDir)
  let used = 0
  const create = () => new RunnerChatMoves({
    baseUrl: 'http://platform.test/', token: () => TOKEN, configDir, workspaceRoot: root, workspace: () => ({ id: 'ws', name: 'Shop' }), checkouts: () => checkouts,
    engine: () => engine, newChatId: () => `chat-${randomUUID().slice(0, 8)}`, sources: () => options.sources ?? ['github'], moved, diskFull: () => pack.full, used: () => { used++ }, backoffMs: 1,
    fetch: async (url, init) => {
      expect(new Headers(init.headers).get('authorization')).toBe(`Bearer ${TOKEN}`)
      const at = new URL(url)
      expect(at.pathname).toMatch(/^\/internal\/v1\/runner\/chat-moves\/[0-9a-f-]{36}\/content$/)
      const offset = Number(at.searchParams.get('offset'))
      pack.calls.push(offset)
      return (await pack.answer?.(offset, pack.calls.length)) ?? piece(offset)
    },
  })
  const piece = (offset: number, size = pack.bytes.length) => new Response(pack.bytes.slice(offset, offset + TRANSFER_PART_BYTES), { headers: { [TRANSFER_SIZE_HEADER]: String(size) } })
  return { root, configDir, pack, piece, made, engine, moved, create, moves: create(), used: () => used, journal: () => (existsSync(join(configDir, 'chat-moves')) ? readdirSync(join(configDir, 'chat-moves')).toSorted() : []) }
}
type Runner = ReturnType<typeof runnerOf>

/** The person's work, and the file that the desktop app makes of it after it asked this workspace. */
async function packed(w: World, runner: Runner, more: { folder?: string } = {}): Promise<{ moveId: string; sizeBytes: number }> {
  // As the person cloned it
  git(w.computer, 'remote', 'set-url', 'origin', 'git@github.com:acme/shop-demo.git')
  const chatFolder = join(w.dir, 'computer-chat')
  mkdirSync(join(chatFolder, 'attachments'), { recursive: true })
  const moveId = randomUUID()
  const path = join(w.dir, `${moveId}.move`)
  const { bytes } = await packMove({
    id: 'chat-here', name: 'Why is the total wrong?', folder: chatFolder, workingDirectory: more.folder ?? w.computer, additionalDirectories: [], moves: [],
    lacks: { sources: [], browser: false, computer: false },
    settings: { sources: [{ slug: 'github', name: 'GitHub' }, { slug: 'notes', name: 'Local notes' }] },
    messages: [{ id: 'm1', type: 'user', content: 'Why?', timestamp: 1 }, { id: 'm2', type: 'assistant', content: 'The tax.', timestamp: 2 }],
  } as unknown as Parameters<typeof packMove>[0], {
    id: moveId, path, from: { side: 'computer', system: 'linux' }, answers: {}, home: join(w.dir, 'nobody'),
    ask: async folders => (await runner.moves.prepare({ folders })).has,
  })
  runner.pack.bytes = new Uint8Array(readFileSync(path))
  return { moveId, sizeBytes: bytes }
}

function work(w: World): void {
  put(w.computer, 'src/voucher.ts', 'export const voucher = 1\n')
  commit(w.computer, 'voucher')
  appendFileSync(join(w.computer, 'src/total.ts'), '// changed\n')
  put(w.computer, 'test/pay.ts', 'new\n')
}

describe('where the folder goes', () => {
  it('a connected repository: a worktree beside the checkout\'s other ones, with the branch, the commits and the changes', async () => {
    const w = world()
    work(w)
    const runner = runnerOf(w)
    const before = says(w.cloud)
    const move = await packed(w, runner)
    // The workspace has the commits already, so only the new one travels
    expect(move.sizeBytes).toBeLessThan(12_000)
    const answer = await runner.moves.take(move, PERSON)
    expect(answer).toEqual({ state: 'taken', chatId: runner.made[0]!.id, branchRenamed: false, differs: 0 })
    const { chat, person, messages, workspaceId } = runner.made[0]!
    expect([person, messages, workspaceId]).toEqual([PERSON, 2, 'ws'])
    expect(chat.folder!.startsWith(join(runner.configDir, 'worktrees'))).toBe(true)
    expect(says(chat.folder!)).toEqual(says(w.computer))
    expect(files(chat.folder!)).toEqual(files(w.computer))
    expect(existsSync(join(chat.folder!, '.env'))).toBe(false)
    // The checkout itself is as it was
    expect(says(w.cloud)).toEqual(before)
    expect(runner.moved.all()).toEqual([])
    // Only sources that are here go on
    expect(chat.settings.sources.map(source => source.slug)).toEqual(['github'])
    // Trusted as long as its repository is
    const rule = worktreeTrustRule(runner.configDir)
    const trust = trustOf(runner, [{ nameWithOwner: 'acme/shop-demo', path: w.cloud }])
    expect(rule(chat.folder!)).toBe(false)
    await trust.trust({ sub: PERSON }, w.cloud, git(w.cloud, 'rev-parse', 'HEAD').trim())
    expect(rule(chat.folder!)).toBe(true)
    // Nothing is left of the file, and the workspace stays awake for whoever waits
    expect(runner.journal()).toEqual([`${move.moveId}.json`])
    expect(runner.used()).toBeGreaterThan(1)
  })

  const trustOf = (runner: Runner, more: Array<{ nameWithOwner: string; path: string }> = [], events: unknown[] = []) =>
    new TrustService({ configDir: runner.configDir, workspaceRoot: realpathSync(runner.root), checkouts: () => [...more, ...runner.moved.all()], emit: all => { events.push(...all) }, statusChanged: () => {} })

  it('a repository that nobody knows here, and a folder without Git: below "moved", untrusted until the owner says so', async () => {
    const w = world()
    work(w)
    const runner = runnerOf(w, { checkouts: [] })
    expect(await runner.moves.prepare({ folders: [{ name: 'shop-demo', remotes: [{ name: 'origin', url: 'https://github.com/acme/shop-demo.git' }], commits: ['a'.repeat(40)] }] })).toEqual({ has: [[]], known: [false], sources: ['github'] })
    await runner.moves.take(await packed(w, runner), PERSON)
    const repository = runner.made[0]!.chat.folder!
    expect(repository.startsWith(join(runner.root, 'moved/'))).toBe(true)
    expect(says(repository)).toEqual(says(w.computer))

    const plain = join(w.dir, 'computer', 'notes-of-ana')
    put(plain, 'one.md', '# One\n')
    put(plain, '.nexgile/settings.json', '{}\n')
    await runner.moves.take(await packed(w, runner, { folder: plain }), PERSON)
    const notes = runner.made[1]!.chat.folder!
    expect(files(notes)).toEqual(files(plain))
    expect(runner.moved.all().map(folder => folder.path)).toEqual([repository, notes])

    setConfigFolderTrustRule(worktreeTrustRule(runner.configDir))
    const events: Array<{ type: string; data: Record<string, unknown> }> = []
    const trust = trustOf(runner, [], events)
    for (const folder of [repository, notes]) {
      expect(isFolderTrusted(folder)).toBe(false)
      expect(trust.refusal(folder)).toBeNull()
      const summary = await trust.summary(folder)
      expect([summary.trusted, summary.outsideLinks]).toEqual([null, []])
      await trust.trust({ sub: PERSON }, folder, summary.headSha)
      expect(isFolderTrusted(folder)).toBe(true)
      expect((await trust.summary(folder)).trusted).toMatchObject({ by: PERSON })
    }
    expect(events.map(event => [event.type, event.data.commitSha])).toEqual([['repository.trusted', git(repository, 'rev-parse', 'HEAD').trim()], ['repository.trusted', undefined]])
    // After a start both are still theirs, and a folder beside them is not
    await trustOf(runner, [], events).reconcile()
    expect([isFolderTrusted(repository), isFolderTrusted(notes)]).toEqual([true, true])
    put(join(runner.root, 'moved', 'other'), 'x', 'x')
    expect(trust.refusal(join(runner.root, 'moved', 'other'))).not.toBeNull()
    expect(trust.refusal(join(runner.root, 'moved'))).not.toBeNull()
    await trust.untrust({ sub: PERSON }, notes)
    expect(isFolderTrusted(notes)).toBe(false)
  })

  it('a checkout that failed, that is only looked at or whose folder is gone is none', async () => {
    const w = world()
    for (const more of [{ failed: true }, { reading: true }, { readOnlyCopy: true }, { path: join(w.dir, 'gone') }] as Array<Partial<ConnectedCheckout>>) {
      const runner = runnerOf(w, { checkouts: [more] })
      const { known } = await runner.moves.prepare({ folders: [{ name: 'x', remotes: [{ name: 'origin', url: HOST_URL }], commits: [] }] })
      expect(known).toEqual([false])
    }
  })

  it('what the workspace has: of a repository and of a submodule in it, and never of a place outside', async () => {
    const w = world()
    const runner = runnerOf(w)
    const [head, unknown] = [git(w.cloud, 'rev-parse', 'HEAD').trim(), 'b'.repeat(40)]
    const inner = join(w.cloud, 'lib/inner')
    mkdirSync(inner, { recursive: true })
    git(inner, 'init', '-q')
    put(inner, 'a', 'a')
    commit(inner, 'inner')
    const outside = join(w.dir, 'cloud', 'outside')
    mkdirSync(outside)
    git(outside, 'init', '-q')
    put(outside, 'a', 'b')
    commit(outside, 'outside')
    const [innerHead, outsideHead] = [inner, outside].map(folder => git(folder, 'rev-parse', 'HEAD').trim()) as [string, string]
    const remotes = [{ name: 'origin', url: 'git@github.com:acme/shop-demo' }]
    const { has, known } = await runner.moves.prepare({ folders: [
      { name: 'shop-demo', remotes, commits: [head, unknown] },
      { name: 'inner', inside: 0, at: 'lib/inner', remotes: [], commits: [innerHead, head] },
      { name: 'outside', inside: 0, at: '../outside', remotes: [], commits: [outsideHead] },
      { name: 'loop', inside: 3, at: 'x', remotes: [], commits: [head] },
      { name: 'none', inside: 0, at: 'src', remotes: [], commits: [head] },
    ] })
    expect(has).toEqual([[head], [innerHead], [], [], []])
    expect(known).toEqual([true, false, false, false, false])
  })
})

describe('the file', () => {
  it('larger than one piece, over a line that breaks: read again where it broke, and the chat is whole', async () => {
    const w = world()
    work(w)
    put(w.computer, 'big.bin', Buffer.from(crypto.getRandomValues(new Uint8Array(65_536))).toString('hex').repeat(1) + 'x')
    const chunk = () => Buffer.concat(Array.from({ length: 16 }, () => Buffer.from(crypto.getRandomValues(new Uint8Array(65_536)))))
    put(w.computer, 'bigger.bin', Buffer.concat(Array.from({ length: 11 }, chunk)))
    const runner = runnerOf(w)
    const move = await packed(w, runner)
    expect(move.sizeBytes).toBeGreaterThan(2 * TRANSFER_PART_BYTES)
    runner.pack.answer = (offset, call) => {
      if (call === 1) return new Response('busy', { status: 503 })
      if (call === 3) throw new TypeError('the connection was closed')
      if (call === 4) return new Response(runner.pack.bytes.slice(offset, offset + 1000), { headers: { [TRANSFER_SIZE_HEADER]: String(runner.pack.bytes.length) } })
      // The session token was renewed in this moment
      if (call === 5) return new Response('{}', { status: 401 })
      return null
    }
    expect((await runner.moves.take(move, PERSON)).state).toBe('taken')
    expect(runner.pack.calls).toEqual([0, 0, TRANSFER_PART_BYTES, TRANSFER_PART_BYTES, TRANSFER_PART_BYTES, TRANSFER_PART_BYTES, 2 * TRANSFER_PART_BYTES])
    expect(files(runner.made[0]!.chat.folder!)).toEqual(files(w.computer))
  })

  it('a line that stays broken is an error, so that the platform asks again; then the chat is made once', async () => {
    const w = world()
    work(w)
    const runner = runnerOf(w)
    const move = await packed(w, runner)
    runner.pack.answer = () => new Response('', { status: 502 })
    await expect(runner.moves.take(move, PERSON)).rejects.toThrow('The chat could not be made here.')
    expect(runner.pack.calls).toHaveLength(5)
    expect(runner.journal()).toEqual([])
    runner.pack.answer = null
    expect((await runner.moves.take(move, PERSON)).state).toBe('taken')
    expect(runner.made).toHaveLength(1)
  })

  it('gone at the platform, damaged, or of a newer version: said at once, and nothing stays', async () => {
    const w = world()
    work(w)
    const runner = runnerOf(w)
    const move = await packed(w, runner)
    const good = runner.pack.bytes
    const worktrees = () => readdirSync(join(runner.configDir, 'worktrees'))
    const branches = git(w.cloud, 'branch', '--list')
    runner.pack.answer = () => Response.json({ error: { code: 'conflict', details: { reason: 'move_over' } } }, { status: 409 })
    expect(await runner.moves.take(move, PERSON)).toEqual({ state: 'failed', failure: 'failed' })
    expect(runner.pack.calls).toHaveLength(1)
    runner.pack.answer = null
    runner.pack.bytes = good.slice()
    runner.pack.bytes[good.length >> 1]! ^= 0xff
    expect(await runner.moves.take(move, PERSON)).toEqual({ state: 'failed', failure: 'damaged' })
    runner.pack.bytes = crypto.getRandomValues(new Uint8Array(good.length))
    expect(await runner.moves.take(move, PERSON)).toEqual({ state: 'failed', failure: 'damaged' })
    expect([runner.made, worktrees(), git(w.cloud, 'branch', '--list'), runner.journal().filter(name => name.endsWith('.move'))]).toEqual([[], [], branches, []])
    // "Try again" with what is stored
    runner.pack.bytes = good
    expect((await runner.moves.take(move, PERSON)).state).toBe('taken')
  })

  it('no room: before anything is read, in the middle, and when the disk says so itself', async () => {
    const w = world()
    work(w)
    const runner = runnerOf(w)
    const move = await packed(w, runner)
    runner.pack.full = true
    expect(await runner.moves.take(move, PERSON)).toEqual({ state: 'failed', failure: 'no_room' })
    expect(runner.pack.calls).toEqual([])
    runner.pack.full = false
    runner.pack.answer = () => {
      runner.pack.full = true
      return null
    }
    expect(await runner.moves.take(move, PERSON)).toEqual({ state: 'failed', failure: 'no_room' })
    runner.pack.full = false
    runner.pack.answer = null
    runner.engine.breaks = Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })
    expect(await runner.moves.take(move, PERSON)).toEqual({ state: 'failed', failure: 'no_room' })
    expect(readdirSync(join(runner.configDir, 'worktrees'))).toEqual([])
    delete runner.engine.breaks
    expect((await runner.moves.take(move, PERSON)).state).toBe('taken')
  })
})

describe('once', () => {
  it('asked twice at the same moment and again later: one chat, the same answer', async () => {
    const w = world()
    work(w)
    const runner = runnerOf(w)
    const move = await packed(w, runner)
    const drop = runner.moves.take(move, PERSON).then(() => runner.moves.drop({ moveId: move.moveId }))
    const answers = await Promise.all([runner.moves.take(move, PERSON), runner.moves.take(move, PERSON)])
    expect((await drop).chatId).toBe(runner.made[0]!.id)
    const later = await runner.create().take(move, PERSON)
    for (const answer of answers) expect(answer).toEqual(later)
    expect(runner.made).toHaveLength(1)
    const calls = runner.pack.calls.length
    await runner.moves.take(move, PERSON)
    expect(runner.pack.calls).toHaveLength(calls)
  })

  it('dropped: before anything was there, and after the chat is there it stays', async () => {
    const w = world()
    work(w)
    const runner = runnerOf(w)
    const move = await packed(w, runner)
    expect(await runner.moves.drop({ moveId: move.moveId })).toEqual({ chatId: null })
    const taken = await runner.moves.take(move, PERSON)
    expect(await runner.moves.drop({ moveId: move.moveId })).toEqual({ chatId: (taken as { chatId: string }).chatId })
    expect(runner.made).toHaveLength(1)
  })

  it('a start clears what a move left in the middle, and forgets a chat that came days ago', async () => {
    const w = world()
    work(w)
    const runner = runnerOf(w)
    const move = await packed(w, runner)
    await runner.moves.take(move, PERSON)
    const journal = join(runner.configDir, 'chat-moves')
    writeFileSync(join(journal, `${randomUUID()}.move`), 'half of a file')
    await runner.create().tidy()
    expect(runner.journal()).toEqual([`${move.moveId}.json`])
    const old = new Date(Date.now() - 3 * 86_400_000)
    utimesSync(join(journal, `${move.moveId}.json`), old, old)
    await runner.create().tidy()
    expect(runner.journal()).toEqual([])
    expect([runner.made.length, existsSync(runner.made[0]!.chat.folder!)]).toEqual([1, true])
  })
})

describe('the channels', () => {
  function served(asked: Pick<RunnerChatMoves, 'prepare' | 'take' | 'drop'> | null) {
    const moves = asked && { ...asked, out: { look: async () => ({ look: null }), give: async () => ({ state: 'packing' as const }), gone: async () => ({ isTold: true }) } }
    const handlers = new Map<string, HandlerFn>()
    registerChatMoveHandlers({ handle: (channel: string, handler: HandlerFn) => handlers.set(channel, handler) } as unknown as RpcServer, moves)
    const ctx = (sub?: string) => ({ principal: { kind: 'platform', service: 'chat-moves', ...(sub ? { actingFor: { sub } } : {}) } }) as unknown as RequestContext
    return async (channel: string, args: unknown, sub: string | undefined = PERSON) => handlers.get(channel)!(ctx(sub), args)
  }

  it('take needs a person; what is no argument is refused', async () => {
    const seen: unknown[] = []
    const call = served({ prepare: async args => { seen.push(args); return { has: [], known: [], sources: [] } }, take: async (args, person) => { seen.push([args, person]); return { state: 'failed', failure: 'failed' } }, drop: async args => { seen.push(args); return { chatId: null } } })
    const { PREPARE, TAKE, DROP } = RPC_CHANNELS.chatMoves
    const moveId = randomUUID()
    await call(TAKE, { moveId, sizeBytes: 10 })
    expect(seen).toEqual([[{ moveId, sizeBytes: 10 }, PERSON]])
    await expect(call(TAKE, { moveId, sizeBytes: 10 }, '')).rejects.toThrow('for a person')
    await expect(call(TAKE, { moveId, sizeBytes: 10 }, '../../etc')).rejects.toThrow('for a person')
    for (const wrong of [{ moveId: '../x', sizeBytes: 1 }, { moveId, sizeBytes: 0 }, { moveId, sizeBytes: 2 ** 40 }, { moveId }, null]) await expect(call(TAKE, wrong)).rejects.toThrow()
    await expect(call(PREPARE, { folders: [{ name: 'x', remotes: [], commits: ['--upload-pack=x'] }] })).rejects.toThrow()
    await expect(call(DROP, { moveId: '..' })).rejects.toThrow()
    expect(seen).toHaveLength(1)
    await expect(served(null)(PREPARE, { folders: [] })).rejects.toThrow('takes no chats')
  })

  it('switched off: it takes nothing, and what is half there can go', async () => {
    const w = world()
    work(w)
    const runner = runnerOf(w)
    const move = await packed(w, runner)
    setDisabledFeatures([CHAT_MOVES_FEATURE])
    await expect(runner.moves.prepare({ folders: [] })).rejects.toThrow('switched off')
    await expect(runner.moves.take(move, PERSON)).rejects.toThrow('switched off')
    expect(await runner.moves.drop({ moveId: move.moveId })).toEqual({ chatId: null })
    expect(runner.pack.calls).toEqual([])
  })
})
