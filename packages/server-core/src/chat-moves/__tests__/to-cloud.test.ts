/**
 * CLI-5: the desktop app's side of a move, against a cloud that is made up here and as strict as the real one: it takes the
 * routes, sizes and checksums of `@nexgile/platform-client` and nothing else. The folder and the file are real.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import type { ChatMoveMark, StoredMessage } from '@nexgile/core/types'
import { CHAT_MOVE_LIMITS, ChatMoveAskRequest, ChatMoveBeginRequest, ChatMoveTargetsRequest, chatMoveParts, type ChatMove } from '@nexgile/platform-client'
import type { MoveLook } from '@nexgile/shared/chat-moves/types'
import type { MoveOverview, MoveRequest, MoveStep, MoveUnderWay } from '@nexgile/shared/chat-moves/to-cloud'
import { createHash, randomBytes } from 'node:crypto'
import { appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CloudNotSignedInError } from '../../cloud/cloud-account'
import { CloudOAuthError } from '../../cloud/cloud-oauth'
import { ChatIsBusyError, type ChatToMove } from '../../sessions/session-manager/moves'
import { PackReader } from '../pack-file'
import { ChatsToCloud, chatAddress, type ToCloudOptions } from '../to-cloud'
import { commit, git, put, setUp, tearDown, world, type World } from './move-lib'

setDefaultTimeout(30_000)
beforeAll(setUp)
afterAll(tearDown)

const ADDRESS = 'https://cloud.example.test'
const ORG = '01a2273d-97a2-7000-9e62-918f72541c90'
const SPACE = '01a2273d-97a2-7000-9e62-918f72541c91'
const TARGET = { orgId: ORG, orgSlug: 'acme-dev', organisation: 'Acme Dev', workspaceId: SPACE, workspace: 'shop-demo' }

interface Asked { method: string; path: string; status: number }
type Problem = { status: number; code: string; reason?: string; retryAfter?: number } | 'cut'

/** Nexgile Cloud with one workspace, for one person. */
class Cloud {
  moves = new Map<string, { move: ChatMove; parts: Map<number, Uint8Array> }>()
  asked: Asked[] = []
  /** Said once each, before anything else, to a request whose line matches. */
  problems: Array<{ on: RegExp; problem: Problem; times: number }> = []
  isOffline = false
  starting = 0
  /** How often it is asked before the workspace has the chat. */
  takes = 2
  failure: ChatMove['failure'] = null
  has: string[] = []
  isTaking = false
  open = 0
  mostOpen = 0

  readonly fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input))
    const method = init.method ?? 'GET'
    const line = `${method} ${url.pathname}`
    const say = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      this.asked.push({ method, path: url.pathname, status })
      return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
    }
    const no = (status: number, code: string, reason?: string, retryAfter?: number) =>
      say(status, { error: { code, message: code, requestId: 'r', ...(reason || retryAfter ? { details: { ...(reason ? { reason } : {}), ...(retryAfter ? { retryAfterSeconds: retryAfter } : {}) } } : {}) } }, retryAfter ? { 'retry-after': String(retryAfter) } : {})
    this.open++
    this.mostOpen = Math.max(this.mostOpen, this.open)
    try {
      await Bun.sleep(1)
      init.signal?.throwIfAborted()
      if (this.isOffline) throw new TypeError('fetch failed')
      const problem = this.problems.find(one => one.times > 0 && one.on.test(line))
      if (problem) {
        problem.times--
        if (problem.problem === 'cut') throw new TypeError('socket closed')
        return no(problem.problem.status, problem.problem.code, problem.problem.reason, problem.problem.retryAfter)
      }
      if (new Headers(init.headers).get('authorization') !== 'Bearer good') return no(401, 'unauthenticated')
      const body = typeof init.body === 'string' ? JSON.parse(init.body) : null
      if (line === `POST /api/v1/orgs/${ORG}/chat-moves/targets`) {
        const { remotes } = ChatMoveTargetsRequest.parse(body)
        expect(remotes.join()).not.toContain('secret')
        const has = remotes.some(remote => remote.endsWith('origin.git'))
        return say(200, { workspaces: [{ id: SPACE, name: 'shop-demo', state: 'stopped', hasRepository: has }], repository: has ? { id: SPACE, fullName: 'acme/shop demo' } : null, mayCreate: true })
      }
      const base = `/api/v1/orgs/${ORG}/workspaces/${SPACE}/chat-moves`
      if (!url.pathname.startsWith(base)) return no(404, 'not_found')
      const [id, what, number] = url.pathname.slice(base.length + 1).split('/')
      if (method === 'POST' && id === 'ask') {
        const { folders } = ChatMoveAskRequest.parse(body)
        if (this.starting-- > 0) return say(200, { state: 'starting' })
        return say(200, { state: 'ready', has: folders.map(folder => folder.commits.filter(sha => this.has.includes(sha))), known: folders.map(() => true), sources: [] })
      }
      if (method === 'POST' && !id) {
        const begin = ChatMoveBeginRequest.parse(body)
        const before = this.moves.get(begin.id)
        if (before) return before.move.sizeBytes === begin.sizeBytes ? say(200, { move: before.move }) : no(409, 'conflict', 'other_move')
        const move: ChatMove = {
          id: begin.id, state: 'uploading', sizeBytes: begin.sizeBytes, partBytes: CHAT_MOVE_LIMITS.partBytes, parts: chatMoveParts(begin.sizeBytes), arrived: [], failure: null,
          chatId: null, branchRenamed: false, differs: 0, createdAt: '2026-12-31T10:00:00.000Z', finishedAt: null,
        }
        this.moves.set(begin.id, { move, parts: new Map() })
        return say(200, { move })
      }
      const one = this.moves.get(id!)
      if (!one) return no(404, 'not_found')
      const { move, parts } = one
      if (method === 'PUT' && what === 'parts') {
        const part = Number(number)
        const bytes = new Uint8Array(await new Response(init.body as Blob).arrayBuffer())
        if (move.state !== 'uploading') return no(409, 'conflict', 'not_uploading')
        const expected = part < move.parts ? move.partBytes : move.sizeBytes - (move.parts - 1) * move.partBytes
        if (part < 1 || part > move.parts || bytes.length !== expected) return no(400, 'bad_request', 'part_size')
        if (createHash('sha256').update(bytes).digest('hex') !== url.searchParams.get('sha256')) return no(400, 'checksum_mismatch')
        parts.set(part, bytes)
        move.arrived = [...parts.keys()].sort((a, b) => a - b)
        return say(200, { part, sizeBytes: bytes.length })
      }
      if (method === 'POST' && what === 'finish') {
        if (move.state === 'failed') Object.assign(move, { state: 'taking', failure: null })
        else if (move.state === 'uploading') {
          if (move.arrived.length < move.parts) return no(409, 'conflict', 'parts_missing')
          move.state = 'taking'
        }
        return say(200, { move })
      }
      if (method === 'GET') {
        if (move.state === 'taking' && this.takes-- <= 0 && !this.isTaking) {
          if (this.failure) Object.assign(move, { state: 'failed', failure: this.failure })
          else Object.assign(move, { state: 'taken', chatId: '261231-brave-otter' })
        }
        return say(200, { move })
      }
      if (method === 'DELETE') {
        if (move.state === 'taken') return no(409, 'conflict', 'chat_is_there')
        if (this.isTaking) return no(409, 'conflict', 'being_taken')
        Object.assign(move, { state: 'dropped' })
        parts.clear()
        return say(200, { move })
      }
      return no(404, 'not_found')
    } finally {
      this.open--
    }
  }) as typeof fetch

  /** The file as it arrived. */
  file(): Buffer {
    const [one] = [...this.moves.values()].filter(({ parts }) => parts.size)
    return Buffer.concat([...one!.parts].sort(([a], [b]) => a - b).map(([, bytes]) => bytes))
  }

  count(on: RegExp): number {
    return this.asked.filter(({ method, path, status }) => on.test(`${method} ${path} ${status}`)).length
  }
}

const open: ChatsToCloud[] = []
afterEach(async () => {
  await Promise.all(open.splice(0).map(engine => engine.close()))
})

interface Desk {
  w: World; cloud: Cloud; chat: ChatToMove; marks: ChatMoveMark[]; said: MoveOverview[]; lines: string[]; folder: string
  account: { address: string | null; token: () => Promise<string> }
  chats: { read: () => Promise<ChatToMove | null> }
  start(more?: Partial<ToCloudOptions>): ChatsToCloud
}

/** A computer with a chat about a folder with two commits that nobody else has. */
function desk(): Desk {
  const w = world()
  git(w.computer, 'remote', 'set-url', 'origin', 'https://person:secret@git.example.test/acme/origin.git')
  put(w.computer, 'src/voucher.ts', 'export const voucher = 1\n')
  commit(w.computer, 'voucher')
  appendFileSync(join(w.computer, 'README.md'), 'more\n')
  const chatFolder = join(w.dir, 'chat')
  mkdirSync(join(chatFolder, 'data'), { recursive: true })
  const cloud = new Cloud()
  cloud.has = git(w.cloud, 'log', '--format=%H').trim().split('\n')
  const chat = {
    id: 'chat-1', name: 'Voucher', folder: chatFolder, settings: {}, workingDirectory: w.computer, additionalDirectories: [], moves: [], lacks: { sources: [], browser: false, computer: false },
    messages: [{ id: 'm-1', type: 'user', content: 'Build the voucher.', timestamp: 1 }, { id: 'm-2', type: 'assistant', content: 'Done.', timestamp: 2 }] as StoredMessage[],
  } as unknown as ChatToMove
  const d: Desk = {
    w, cloud, chat, marks: [], said: [], lines: [], folder: join(w.dir, 'moves'),
    account: { address: ADDRESS, token: async () => 'good' }, chats: { read: async () => chat },
    start: more => {
      const engine = new ChatsToCloud({
        folder: d.folder, home: join(w.dir, 'computer'), fetch: cloud.fetch, timeScale: 0.002,
        account: { address: () => d.account.address, token: () => d.account.token(), organisations: async () => [{ id: ORG, slug: 'acme-dev', name: 'Acme Dev' }] },
        chats: {
          chatToMove: async (sessionId, workspaceId) => (sessionId === 'chat-1' && workspaceId === 'ws' ? d.chats.read() : null),
          foldersOfChat: () => [w.computer],
          markChatMoved: (_sessionId, _id, mark) => { if (mark) d.marks.push(mark) },
        },
        changed: overview => { d.said.push(structuredClone(overview)) },
        log: { info: line => { d.lines.push(line) }, warn: line => { d.lines.push(line) } },
        ...more,
      })
      open.push(engine)
      return engine
    },
  }
  return d
}

const REQUEST: MoveRequest = { workspaceId: 'ws', sessionId: 'chat-1', target: TARGET, answers: {} }

async function until(engine: ChatsToCloud, is: (move: MoveUnderWay | undefined, all: MoveUnderWay[]) => boolean, what = 'the step'): Promise<MoveUnderWay> {
  for (let i = 0; i < 4_000; i++) {
    const { moves } = await engine.overview()
    if (is(moves[0], moves)) return moves[0]!
    await Bun.sleep(5)
  }
  throw new Error(`${what} did not come: ${JSON.stringify((await engine.overview()).moves)}`)
}
const step = (engine: ChatsToCloud, name: MoveStep) => until(engine, move => move?.step === name, name)
const steps = (d: Desk) => d.said.flatMap(({ moves }) => moves.map(move => move.step)).filter((name, i, all) => name !== all[i - 1])
const rest = (d: Desk) => (existsSync(d.folder) ? readdirSync(d.folder).sort() : [])
/** So that the file has several parts: bytes that do not get smaller. */
const heavy = (d: Desk, megabytes: number) => put(d.w.computer, 'film.bin', randomBytes(megabytes * 1024 * 1024))

describe('the way of a chat into the cloud', () => {
  it('waits for the workspace, sends the file whole, and says where the chat is', async () => {
    const d = desk()
    d.cloud.starting = 3
    heavy(d, 12)
    const engine = d.start()
    const first = await engine.send(REQUEST)
    expect(first).toMatchObject({ step: 'waking', sentBytes: 0, bytes: 0, problem: null, isCutOff: false, sessionId: 'chat-1', target: TARGET })
    const done = await step(engine, 'done')

    expect(steps(d)).toEqual(['waking', 'packing', 'sending', 'taking', 'done'])
    const url = `${ADDRESS}/o/acme-dev/agents/w/${SPACE}?route=allSessions%2Fsession%2F261231-brave-otter`
    expect(done).toMatchObject({ id: first.id, url, problem: null, sentBytes: done.bytes })
    expect(done.bytes).toBeGreaterThan(12 * 1024 * 1024)
    expect(d.marks).toEqual([{ id: [...d.cloud.moves.keys()][0]!, way: 'out', at: expect.any(Number), lastMessageId: 'm-2', other: { side: 'cloud', chatId: '261231-brave-otter', name: 'shop-demo', organization: 'Acme Dev', address: url, workspaceId: SPACE, orgSlug: 'acme-dev' } }])
    // Nothing stays, and what arrived can be read
    expect(rest(d)).toEqual([])
    const path = join(d.w.dir, 'arrived.move')
    writeFileSync(path, d.cloud.file())
    const reader = await PackReader.open(path)
    expect(JSON.stringify(reader.manifest)).toContain('chat-1')
    // Three at a time, and the numbers only grow
    expect(d.cloud.mostOpen).toBeLessThanOrEqual(4)
    const sent = d.said.flatMap(({ moves }) => moves.map(move => move.sentBytes))
    expect(sent).toEqual([...sent].sort((a, b) => a - b))
    // One ask after another: no word of the chat, no path and no token in the log
    const log = d.lines.join('\n')
    for (const secret of ['good', 'voucher', d.w.computer]) expect(log).not.toContain(secret)
  })

  it('writes a file that only its owner can read, while it is needed', async () => {
    const d = desk()
    d.cloud.isTaking = true
    const engine = d.start()
    const { id } = await engine.send(REQUEST)
    await step(engine, 'taking')
    expect(rest(d)).toEqual([`${id}.json`, `${id}.move`])
    if (process.platform !== 'win32') {
      for (const name of rest(d)) expect(statSync(join(d.folder, name)).mode & 0o077).toBe(0)
      expect(statSync(d.folder).mode & 0o077).toBe(0)
    }
    expect(readFileSync(join(d.folder, `${id}.json`), 'utf8')).not.toContain('good')
    d.cloud.isTaking = false
    await step(engine, 'done')
    expect(rest(d)).toEqual([])
  })

  it('sends a chat once, however often it is asked', async () => {
    const d = desk()
    const engine = d.start()
    const [one, two] = [await engine.send(REQUEST), await engine.send(REQUEST)]
    expect(two.id).toBe(one.id)
    await step(engine, 'done')
    expect(d.cloud.moves.size).toBe(1)
    // Later once more: a new move, and the old one is not in the list any more
    const three = await engine.send(REQUEST)
    expect(three.id).not.toBe(one.id)
    expect((await engine.overview()).moves.length).toBe(1)
    await until(engine, move => move?.id === three.id && move.step === 'done')
    expect(d.marks.length).toBe(2)
  })
})

describe('a move that is cut off', () => {
  it('goes on when the line is there again, and sends no part twice', async () => {
    const d = desk()
    heavy(d, 24)
    const engine = d.start()
    await engine.send(REQUEST)
    await until(engine, move => move?.step === 'sending' && move.sentBytes > 0)
    d.cloud.isOffline = true
    expect(await until(engine, move => move?.isCutOff === true)).toMatchObject({ step: 'sending', problem: null })
    await Bun.sleep(60)
    d.cloud.isOffline = false
    const done = await step(engine, 'done')
    expect(done.isCutOff).toBe(false)
    expect(d.cloud.count(/^PUT .* 200$/)).toBe(chatMoveParts(done.bytes))
  })

  it('goes on after the app was closed in every one of its steps', async () => {
    for (const at of ['waking', 'packing', 'sending', 'taking'] as const) {
      const d = desk()
      heavy(d, 12)
      d.cloud.starting = at === 'waking' ? 1_000_000 : 0
      d.cloud.isTaking = true
      const before = d.start()
      await before.send(REQUEST)
      await until(before, move => move?.step === at && (at !== 'sending' || move.sentBytes > 0), at)
      await before.close()
      const sent = d.cloud.count(/^PUT .* 200$/)
      d.cloud.starting = 0
      d.cloud.isTaking = false

      const after = d.start()
      await after.start()
      const done = await step(after, 'done')
      expect({ at, moves: d.cloud.moves.size, marks: d.marks.length, rest: rest(d) }).toEqual({ at, moves: 1, marks: 1, rest: [] })
      if (at === 'taking') expect(d.cloud.count(/^PUT .* 200$/)).toBe(sent)
      if (at === 'sending') expect(d.cloud.count(/^PUT .* 200$/)).toBeLessThanOrEqual(chatMoveParts(done.bytes) + 3)
    }
  })

  it('tries again by itself what a server could not do at this moment, and a part that was damaged on the way', async () => {
    const d = desk()
    heavy(d, 6)
    d.cloud.problems = [
      { on: /ask$/, problem: { status: 503, code: 'unavailable' }, times: 2 },
      { on: /chat-moves$/, problem: 'cut', times: 1 },
      { on: /^PUT/, problem: { status: 400, code: 'checksum_mismatch' }, times: 1 },
      { on: /^PUT/, problem: { status: 429, code: 'rate_limited', retryAfter: 1 }, times: 1 },
      { on: /finish$/, problem: { status: 500, code: 'internal' }, times: 1 },
      { on: /^GET/, problem: { status: 502, code: 'internal' }, times: 3 },
    ]
    const engine = d.start()
    await engine.send(REQUEST)
    await step(engine, 'done')
    expect(d.cloud.problems.map(one => one.times)).toEqual([0, 0, 0, 0, 0, 0])
    expect(d.marks.length).toBe(1)
  })

  it('asks the person after half an hour without an answer, and goes on from there', async () => {
    const d = desk()
    const engine = d.start({ timeScale: 0 })
    d.cloud.isOffline = true
    await engine.send(REQUEST)
    const failed = await step(engine, 'failed')
    expect(failed).toMatchObject({ problem: 'unreachable', canGoOn: true })
    d.cloud.isOffline = false
    await engine.goOn(failed.id)
    await step(engine, 'done')
  })

  it('begins again once, when what was sent is gone', async () => {
    const d = desk()
    d.cloud.isTaking = true
    const engine = d.start()
    const { id } = await engine.send(REQUEST)
    await step(engine, 'taking')
    // A day passed
    for (const { move } of d.cloud.moves.values()) move.state = 'expired'
    d.cloud.isTaking = false
    const done = await step(engine, 'done')
    expect(done.id).toBe(id)
    expect([...d.cloud.moves.values()].map(({ move }) => move.state)).toEqual(['expired', 'taken'])
    expect(d.marks.map(mark => mark.id)).toEqual([[...d.cloud.moves.keys()][1]!])

    const other = desk()
    other.cloud.problems = [{ on: /finish$/, problem: { status: 409, code: 'conflict', reason: 'upload_gone' }, times: 2 }]
    const second = other.start()
    await second.send(REQUEST)
    expect(await step(second, 'failed')).toMatchObject({ problem: 'too_late', canGoOn: true })
  })
})

describe('why a move stops', () => {
  it('says what the person can do about it', async () => {
    const cases: Array<[string, (d: Desk) => void, Partial<MoveUnderWay>]> = [
      ['signed out', d => { d.account.token = async () => { throw new CloudNotSignedInError() } }, { problem: 'needs_sign_in', canGoOn: true }],
      ['another address', d => { d.chats.read = async () => { d.account.address = 'https://other.example.test'; return d.chat } }, { problem: 'needs_sign_in', canGoOn: true }],
      ['a token that is refused', d => { d.account.token = async () => 'old' }, { problem: 'needs_sign_in', canGoOn: true }],
      ['switched off', d => { d.cloud.problems = [{ on: /ask$/, problem: { status: 403, code: 'feature_disabled' }, times: 1 }] }, { problem: 'off', canGoOn: true }],
      ['no right', d => { d.cloud.problems = [{ on: /ask$/, problem: { status: 403, code: 'forbidden' }, times: 1 }] }, { problem: 'no_workspace', canGoOn: false }],
      ['a workspace that is gone', d => { d.cloud.problems = [{ on: /ask$/, problem: { status: 404, code: 'not_found' }, times: 1 }] }, { problem: 'no_workspace', canGoOn: false }],
      ['an old workspace', d => { d.cloud.problems = [{ on: /ask$/, problem: { status: 409, code: 'conflict', reason: 'workspace_outdated' }, times: 1 }] }, { problem: 'workspace_outdated', canGoOn: true }],
      ['one that can not start', d => { d.cloud.problems = [{ on: /ask$/, problem: { status: 409, code: 'conflict', reason: 'workspace_unavailable' }, times: 1 }] }, { problem: 'workspace_failed', canGoOn: true }],
      ['too many at once', d => { d.cloud.problems = [{ on: /chat-moves$/, problem: { status: 429, code: 'rate_limited', reason: 'too_many_under_way', retryAfter: 30 }, times: 1 }] }, { problem: 'too_many', canGoOn: true }],
      ['too many in an hour', d => { d.cloud.problems = [{ on: /chat-moves$/, problem: { status: 429, code: 'rate_limited', reason: 'hourly', retryAfter: 900 }, times: 1 }] }, { problem: 'too_many', canGoOn: true }],
      ['a full disk there', d => { d.cloud.failure = 'no_room' }, { problem: 'no_room', canGoOn: true }],
      ['a full disk here', d => { d.chats.read = async () => { throw Object.assign(new Error('full'), { code: 'ENOSPC' }) } }, { problem: 'no_room_here', canGoOn: true }],
      ['a runner of before', d => { d.cloud.failure = 'outdated' }, { problem: 'workspace_outdated', canGoOn: true }],
      ['a workspace that did not start', d => { d.cloud.failure = 'workspace' }, { problem: 'workspace_failed', canGoOn: true }],
      ['something else there', d => { d.cloud.failure = 'failed' }, { problem: 'failed', canGoOn: true }],
      ['a chat that works', d => { d.chats.read = async () => { throw new ChatIsBusyError() } }, { problem: 'busy', canGoOn: true }],
      ['a chat that is gone', d => { d.chats.read = async () => null }, { problem: 'no_chat', canGoOn: false }],
      ['a key that nobody was asked about', d => put(d.w.computer, 'pay.ts', `const key = 'ghp_${'aB3dE6gH9jK2mN5pQ8rS1tU4vW7xY0zA1bC2'}'\n`), { problem: 'new_key', canGoOn: false }],
      ['a folder whose Git is broken', d => writeFileSync(join(d.w.computer, '.git/index'), 'broken'), { problem: 'folder', canGoOn: true }],
    ]
    for (const [name, prepare, expected] of cases) {
      const d = desk()
      prepare(d)
      const engine = d.start()
      await engine.send(REQUEST)
      const { problem, canGoOn } = await step(engine, 'failed').catch(error => { throw new Error(`${name}: ${error.message}`) })
      expect({ name, problem, canGoOn }).toEqual({ name, ...expected } as never)
      expect(d.marks).toEqual([])
      await engine.close()
    }
  })

  it('waits when only the renewal of the sign-in does not answer', async () => {
    const d = desk()
    const problems: Array<() => never> = [() => { throw new TypeError('fetch failed') }, () => { throw new CloudOAuthError('no', undefined, 503) }]
    d.account.token = async () => problems.shift()?.() ?? 'good'
    const engine = d.start()
    await engine.send(REQUEST)
    await step(engine, 'done')
  })

  it('makes the chat when the person tries once more, with what is stored there already', async () => {
    const d = desk()
    d.cloud.failure = 'no_room'
    const engine = d.start()
    const { id } = await engine.send(REQUEST)
    await step(engine, 'failed')
    const sent = d.cloud.count(/^PUT/)
    d.cloud.failure = null
    d.cloud.takes = 1
    expect(await engine.goOn(id)).toMatchObject({ step: 'taking', problem: null })
    await step(engine, 'done')
    expect(d.cloud.count(/^PUT/)).toBe(sent)
    expect(await engine.goOn('no such move')).toBeNull()
  })

  it('stays failed over a restart, with its reason', async () => {
    const d = desk()
    d.cloud.failure = 'no_room'
    const before = d.start()
    await before.send(REQUEST)
    await step(before, 'failed')
    await before.close()
    const asked = d.cloud.asked.length
    const after = d.start()
    expect((await after.overview()).moves[0]).toMatchObject({ step: 'failed', problem: 'no_room', canGoOn: true })
    await Bun.sleep(30)
    // Only whether it is offered at all
    expect(d.cloud.asked.slice(asked).every(({ path }) => path.endsWith('/targets'))).toBe(true)
  })
})

describe('stopping', () => {
  it('leaves nothing there and nothing here', async () => {
    for (const at of ['waking', 'sending'] as const) {
      const d = desk()
      heavy(d, 24)
      d.cloud.starting = at === 'waking' ? 1_000_000 : 0
      const engine = d.start()
      const { id } = await engine.send(REQUEST)
      await until(engine, move => move?.step === at && (at === 'waking' || move.sentBytes > 0))
      expect(await engine.stop(id)).toBeNull()
      expect((await engine.overview()).moves).toEqual([])
      expect(rest(d)).toEqual([])
      expect([...d.cloud.moves.values()].map(({ move, parts }) => [move.state, parts.size])).toEqual(at === 'waking' ? [] : [['dropped', 0]])
      expect(d.marks).toEqual([])
      expect(await engine.stop(id)).toBeNull()
    }
  })

  it('goes on when the workspace makes the chat already', async () => {
    const d = desk()
    d.cloud.isTaking = true
    const engine = d.start()
    const { id } = await engine.send(REQUEST)
    await step(engine, 'taking')
    expect(await engine.stop(id)).toMatchObject({ step: 'taking', problem: null })
    d.cloud.isTaking = false
    await step(engine, 'done')
    expect(await engine.stop(id)).toMatchObject({ step: 'done' })
    expect(d.marks.length).toBe(1)
  })

  it('tells the cloud later when there is no line, also after the app was closed', async () => {
    const d = desk()
    heavy(d, 24)
    const engine = d.start()
    const { id } = await engine.send(REQUEST)
    await until(engine, move => move?.step === 'sending' && move.sentBytes > 0)
    d.cloud.isOffline = true
    expect(await engine.stop(id)).toBeNull()
    expect((await engine.overview()).moves).toEqual([])
    await engine.close()
    expect(rest(d)).toEqual([`${id}.json`, `${id}.move`])
    d.cloud.isOffline = false
    const after = d.start()
    await after.start()
    for (let i = 0; i < 1_000 && rest(d).length; i++) await Bun.sleep(5)
    expect(rest(d)).toEqual([])
    expect([...d.cloud.moves.values()].map(({ move }) => move.state)).toEqual(['dropped'])
    expect((await after.overview()).moves).toEqual([])
  })

  it('never makes two chats of one: a new try looks first what became of the last one', async () => {
    const d = desk()
    const engine = d.start({ timeScale: 0 })
    d.cloud.problems = [{ on: /^GET/, problem: 'cut', times: 1_000 }]
    await engine.send(REQUEST)
    expect(await step(engine, 'failed')).toMatchObject({ problem: 'unreachable' })
    // It arrived, and only the answer did not
    d.cloud.problems = []
    for (const { move } of d.cloud.moves.values()) Object.assign(move, { state: 'taken', chatId: '261231-brave-otter' })
    await engine.send(REQUEST)
    await step(engine, 'done')
    expect(d.cloud.moves.size).toBe(1)
    expect(d.marks.length).toBe(1)
  })
})

describe('where a chat can go', () => {
  it('names the organisations that have it, the workspaces, and the page that makes one', async () => {
    const d = desk()
    const engine = d.start()
    expect(await engine.targets('ws', 'chat-1')).toEqual({
      state: 'ok',
      organisations: [{
        id: ORG, slug: 'acme-dev', name: 'Acme Dev', repository: 'acme/shop demo', newWorkspaceUrl: `${ADDRESS}/o/acme-dev/agents/new?repository=acme%2Fshop%20demo`,
        workspaces: [{ id: SPACE, name: 'shop-demo', state: 'stopped', hasRepository: true }],
      }],
    })
    d.cloud.isOffline = true
    expect(await engine.targets('ws', 'chat-1')).toEqual({ state: 'unreachable' })
    d.cloud.isOffline = false
    d.account.token = async () => 'old'
    expect(await engine.targets('ws', 'chat-1')).toEqual({ state: 'needs_sign_in' })
    d.account.address = null
    expect(await engine.targets('ws', 'chat-1')).toEqual({ state: 'needs_sign_in' })
  })

  it('is offered only to somebody who is signed in and whose organisation has it', async () => {
    const d = desk()
    const offered = async (engine: ChatsToCloud) => {
      await engine.overview()
      await Bun.sleep(30)
      return (await engine.overview()).isOffered
    }
    expect(await offered(d.start())).toBe(true)
    expect(d.said.at(-1)).toEqual({ isOffered: true, moves: [] })

    const off = desk()
    off.cloud.problems = [{ on: /targets$/, problem: { status: 403, code: 'feature_disabled' }, times: 1_000 }]
    const engine = off.start()
    expect(await offered(engine)).toBe(false)
    expect(await engine.targets('ws', 'chat-1')).toEqual({ state: 'off' })
    // It is asked once, not with every look
    const asked = off.cloud.asked.length
    for (let i = 0; i < 5; i++) await engine.overview()
    expect(off.cloud.asked.length).toBe(asked)
    off.cloud.problems = []
    engine.accountChanged()
    expect(await offered(engine)).toBe(true)
    off.account.address = null
    expect((await engine.overview()).isOffered).toBe(false)
    await expect(engine.send(REQUEST)).rejects.toThrow('Sign in')
  })

  it('shows what goes along before anything is sent, and says why it can not', async () => {
    const d = desk()
    const engine = d.start()
    const look = (await engine.look('ws', 'chat-1')) as MoveLook
    expect(look).toHaveProperty('folders')
    expect(d.cloud.asked).toEqual([])
    d.chats.read = async () => { throw new ChatIsBusyError() }
    expect(await engine.look('ws', 'chat-1')).toEqual({ problem: 'busy' })
    expect(await engine.look('ws', 'another')).toEqual({ problem: 'no_chat' })
  })

  it('writes the address of a chat so that nothing in a name can change it', () => {
    expect(chatAddress('https://cloud.example.test/', 'a/b', 'w?x', 'c&d')).toBe('https://cloud.example.test/o/a%2Fb/agents/w/w%3Fx?route=allSessions%2Fsession%2Fc%26d')
  })
})

describe('the folder of the moves', () => {
  it('survives a file that is broken, and throws away what belongs to nothing', async () => {
    const d = desk()
    mkdirSync(d.folder, { recursive: true })
    writeFileSync(join(d.folder, 'x.json'), '{"version":1,')
    writeFileSync(join(d.folder, 'y.move'), 'left over')
    const engine = d.start()
    expect((await engine.overview()).moves).toEqual([])
    expect(rest(d)).toEqual(['x.json'])
    await engine.send(REQUEST)
    await step(engine, 'done')
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('says so when it can not be written', async () => {
    const d = desk()
    mkdirSync(d.folder)
    chmodSync(d.folder, 0o500)
    await expect(d.start().send(REQUEST)).rejects.toThrow()
    chmodSync(d.folder, 0o700)
  })
})
