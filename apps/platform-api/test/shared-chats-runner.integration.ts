/**
 * One chat, shared with people of the organisation (SHW-4), on PostgreSQL: both halves together. The runner's half, `SharedChatTeller`, runs here as it is,
 * over a line that loses calls, and is killed again and again; what the chat is comes from a stand-in that says what the truth is.
 * A reader asks for the changes only, as the page does.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { NOTHING_HIDDEN, SHARED_CHAT_LIMITS, SharedChat, SharedChatEntries, type SharedChatEntry, type SharedChatHides } from '@nexgile/platform-client'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPlatformApi } from '../../cloud-runner/src/platform-api.ts'
import { SharedChatTeller } from '../../cloud-runner/src/shared-chats/teller.ts'
import type { OrgTx } from '@nexgile/db'
import { entries, SHARED_CHATS_FLAG } from '../src/cowork/shares/service.ts'
import { FlagService, staticFlagSource } from '../src/flags/flags.ts'
import { RunnerCallError } from '../src/modules/runners/call-runner.ts'
import { insertCredential, newRunnerToken } from '../src/modules/runners/credentials.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from './helpers/fake-runner-calls.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(90_000)

/** In the messages of this test: no log line holds it. */
const CONTENT = `the-chat-says-${Math.random().toString(36).slice(2)}`
/** One second of the runner's half is one millisecond here. */
const SCALE = 1 / 1_000

let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let runner: FakeRunnerCalls
let A = ''
let folder = ''

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'shw4r')
  A = c.orgA.id
  const { rows, ...source } = staticFlagSource()
  rows.set(SHARED_CHATS_FLAG, { enabled: true, percent: 100 })
  const flags = new FlagService({ env: 'test', source, logger: w.deps.logger })
  await flags.start()
  runner = createFakeRunnerCalls()
  app = w.app({ deps: { flags, runnerCalls: { ...w.deps.runnerCalls, ...runner.deps } } })
  folder = mkdtempSync(join(tmpdir(), 'shw4-'))
}, 120_000)

afterAll(async () => {
  rmSync(folder, { recursive: true, force: true })
  expect([...w.lines, ...app.lines].join('\n')).not.toContain(CONTENT)
  await w.close()
}, 60_000)

interface Chat { id: string; entries: Array<{ entry: SharedChatEntry; text: string | null }> }

const hash = (value: unknown) => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex')
const digest = (entry: SharedChatEntry) => hash(entry).slice(0, 32)
/** What the copy of the chat should be: `text` is the file of an entry. */
function truthOf(chat: Chat, hides: SharedChatHides) {
  return chat.entries.map(({ entry, text }) => {
    if (hides.steps.includes(entry.id)) return { entry: { id: entry.id, type: 'left_out', at: 0, content: '', why: 'author' } satisfies SharedChatEntry, files: [] }
    if (text === null) return { entry, files: [] }
    const key = hash(text)
    return { entry: { ...entry, files: [{ kind: 'picture' as const, name: 'p.png', type: 'image/png', size: text.length, key }] }, files: [{ key, path: join(folder, key), size: text.length }] }
  })
}
const copier = {
  copy: async (chat: Chat, hides: SharedChatHides) => ({
    title: `${CONTENT} ${chat.entries.length}`,
    now: { isWorking: true, doing: `${CONTENT} step ${chat.entries.length}`, ask: null, repository: 'acme/shop-demo', branch: null, pullRequest: null, isCutAtStart: false },
    entries: truthOf(chat, hides).map((one) => ({ ...one, digest: digest(one.entry) })),
  }),
  preview: async (chat: Chat) => ({ title: chat.id, items: [], files: [], pictures: 0, films: 0, creations: 0, secrets: 0 }),
  forget: () => {},
}

let n = 0
/** A workspace with one chat, that chat as its readers' runner says it, and that runner. */
async function world(isLost: () => 'before' | 'after' | null) {
  const { owner } = c.members.A
  const id = Bun.randomUUIDv7()
  const at = new Date(w.clock.now)
  await w.t.admin`
    insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at)
    values (${id}, ${A}, ${`shw4r-${++n}`}, ${owner.userId}, 'interactive', 'running', 'running', ${at}, 'fake', ${at})`
  await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${id}, ${A}, ${owner.userId}, 'owner', ${owner.userId}, ${at})`
  const instance = Bun.randomUUIDv7()
  const token = newRunnerToken('session')
  await w.t.admin`insert into runner_instances (id, org_id, workspace_id, resource_class, image, created_at, started_at) values (${instance}, ${A}, ${id}, 'small', 'test', ${at}, ${at})`
  await w.t.db.withOrg(A, (tx) => insertCredential(tx, { workspaceId: id, runnerInstanceId: instance, kind: 'session', token, at }))

  const chat: Chat = { id: 'chat-1', entries: [] }
  const said: Array<{ id: string; text: string; from: { id: string; name: string; mayChange: boolean } }> = []
  const lost = { before: 0, after: 0 }
  const line = async (url: string, init: unknown): Promise<Response> => {
    const how = isLost()
    if (how === 'before') throw new Error(`lost before ${++lost.before}`)
    const answer = await app.request(new URL(url).pathname, { listener: 'internal', ...(init as RequestInit) })
    if (how === 'after') throw new Error(`lost after ${++lost.after}`)
    return answer
  }
  const make = () => new SharedChatTeller<Chat>({
    api: createPlatformApi({ baseUrl: 'http://platform', retries: 0, logs: 'failures', fetch: line as never }),
    token: () => token, workspace: () => ({ id }), copier, digest, readFile: (path) => Bun.file(path), fetch: line, timeScale: SCALE,
    chats: () => ({
      chat: async (_ws, chatId) => (chatId === chat.id ? chat : null),
      say: async (_ws, _chatId, words) => {
        // the chat is what is on the disk: another process finds it there
        if (!said.some((one) => one.id === words.id)) said.push(words)
        return 'taken'
      },
      answer: async () => 'taken',
    }),
  })
  const it = { id, chat, said, lost, make, teller: make() }
  runner.onCall('sharedChats:look', async (args) => it.teller.look((args as [{ chatId: string }])[0].chatId, NOTHING_HIDDEN))
  runner.onCall('sharedChats:follow', () => ({}))
  return it
}

/** The reader's page: the last answer, and then what changed. */
function page(who: Person, id: string) {
  const entries: SharedChatEntry[] = []
  let [cursor, mark] = [0, '']
  return {
    entries,
    wholes: 0,
    last: null as SharedChatEntries | null,
    async read() {
      const res = await app.call(who, 'GET', `/api/v1/orgs/${A}/shared-chats/${id}/entries${cursor ? `?after=${cursor}&mark=${mark}` : ''}`)
      expect(res.status).toBe(200)
      const got = SharedChatEntries.parse(res.body)
      if (got.isWhole) {
        this.wholes++
        entries.length = 0
      }
      for (const { place, entry } of got.entries) entries[place] = entry
      entries.length = got.total
      ;[cursor, mark] = [got.n, got.mark]
      this.last = got
      return got
    },
  }
}

test('killed thirty times over a line that loses calls: the reader misses nothing and sees nothing twice, and each message of theirs is in the chat once', async () => {
  let seed = 23_042
  const random = () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648
  let isBad = false
  const at = await world(() => {
    if (!isBad) return null
    const luck = random()
    return luck < 0.1 ? 'before' : luck < 0.2 ? 'after' : null
  })
  const { owner, editor: victor } = c.members.A
  const chatPath = `/api/v1/orgs/${A}/workspaces/${at.id}/shared-chats/chat-1`
  const res = await app.call(owner, 'PUT', `${chatPath}/people`, { to: { userId: victor.userId }, can: 'write', until: null, was: null })
  expect(res.status).toBe(200)
  const share = SharedChat.parse(res.body)
  const reader = page(victor, share.id)
  let [next, kills, hides, revision] = [0, 0, NOTHING_HIDDEN, 1]
  const sent: string[] = []
  const add = () => {
    const text = random() < 0.15 ? `picture ${next}` : null
    if (text) writeFileSync(join(folder, hash(text)), text)
    at.chat.entries.push({ entry: { id: `e${next}`, type: 'assistant', at: next, content: `${next++} ${CONTENT}` }, text })
  }
  for (let i = 0; i < 80; i++) add()
  isBad = true
  // a round is some seconds of work
  for (let round = 0; round < 300; round++) {
    for (let i = 0; i < 3; i++) {
      const what = random()
      if (what < 0.5) add()
      else if (what < 0.97) {
        const one = at.chat.entries[Math.floor(random() * at.chat.entries.length)]!
        one.entry = { ...one.entry, content: `${one.entry.id} in round ${round} ${CONTENT}` }
      } else at.chat.entries.length -= 2 // rewound
    }
    if (round % 40 === 39) {
      // somebody leaves something out meanwhile
      hides = { ...hides, steps: [...hides.steps, at.chat.entries[Math.floor(random() * at.chat.entries.length)]!.entry.id].slice(-SHARED_CHAT_LIMITS.chosen) }
      const changed = await app.call(owner, 'PUT', `${chatPath}/hides`, { hides, revision })
      expect(changed.status).toBe(200)
      // chance picks the same step twice now and then, and that changes nothing
      revision = SharedChat.parse(changed.body).revision
      at.teller.follow()
    }
    if (round % 25 === 10) {
      // the reader writes while the workspace is away, or its answer does not come back
      const id = Bun.randomUUIDv7()
      sent.push(id)
      const isAway = random() < 0.5
      runner.onCall('sharedChats:say', async (args) => {
        if (!isAway) await at.teller.say((args as [never])[0])
        throw new RunnerCallError('workspace_unavailable', 'x', 'starting')
      })
      expect((await app.call(victor, 'POST', `/api/v1/orgs/${A}/shared-chats/${share.id}/messages`, { id, text: `${id} ${CONTENT}` })).body).toEqual({ result: 'waits' })
    }
    if (round % 10 === 5) {
      // killed, now and then in the middle of a call
      if (random() < 0.5) void at.teller.tell()
      await Bun.sleep(random() * 4)
      at.teller.stop()
      at.teller = at.make()
      kills++
    }
    await at.teller.tell()
    if (round % 7 === 0) await reader.read()
  }
  expect(kills).toBe(30)
  expect(Math.min(at.lost.before, at.lost.after)).toBeGreaterThan(20)

  isBad = false
  at.teller.start()
  const isThere = () => JSON.stringify(reader.entries) === JSON.stringify(truthOf(at.chat, hides).map(({ entry }) => entry))
  for (let i = 0; i < 400 && !(isThere() && reader.last!.waiting.length === 0); i++) {
    await Bun.sleep(20)
    await reader.read()
  }
  expect(reader.entries).toEqual(truthOf(at.chat, hides).map(({ entry }) => entry))
  expect(reader.last!.waiting).toEqual([])
  expect(reader.last!.now!.doing).toContain(`step ${at.chat.entries.length}`)
  expect(at.said.map(({ id }) => id).sort()).toEqual([...sent].sort())
  expect(at.said.every(({ from }) => from.id === victor.userId)).toBe(true)
  // whoever opens it now gets the same, and each file is the one that was meant
  const fresh = page(victor, share.id)
  await fresh.read()
  expect(fresh.entries.filter(Boolean)).toEqual(reader.entries.slice(-200))
  const file = reader.entries.flatMap(({ files }) => files ?? []).at(-1)!
  const got = await app.request(`/api/v1/orgs/${A}/shared-chats/${share.id}/files/${file.key}`, { headers: { cookie: victor.cookie } })
  expect([got.status, hash(await got.text())]).toEqual([200, file.key!])
  at.teller.stop()
})

test('3,000 steps with 200 pictures: all of them arrive, the last page is there at once, and rewound to the half, the rest and its pictures are gone', async () => {
  const at = await world(() => null)
  const { owner, viewer } = c.members.A
  const share = SharedChat.parse((await app.call(owner, 'PUT', `/api/v1/orgs/${A}/workspaces/${at.id}/shared-chats/chat-1/people`, { to: { userId: viewer.userId }, can: 'read', until: null, was: null })).body)
  for (let i = 0; i < 3_000; i++) {
    const text = i % 15 === 0 ? `picture ${i}` : null
    if (text) writeFileSync(join(folder, hash(text)), text)
    at.chat.entries.push({ entry: { id: `e${i}`, type: 'tool', toolName: 'Bash', at: i, content: '', toolResult: `${i} ${'export const TAX = 0.19 '.repeat(40)}` }, text })
  }
  const began = performance.now()
  await at.teller.tell()
  console.log(`the first copy of 3,000 steps with 200 pictures: ${Math.round(performance.now() - began)} ms`)
  const files = async () => Number(((await w.t.admin`select count(*) as n from shared_chat_files where shared_chat_id = ${share.id}`) as Array<{ n: number }>)[0]!.n)
  for (let i = 0; i < 200 && (await files()) < 200; i++) await Bun.sleep(20)
  expect(await files()).toBe(200)
  // Until then an entry says that its picture is on its way
  await at.teller.tell()
  const reader = page(viewer, share.id)
  const opened = performance.now()
  const got = await reader.read()
  expect(performance.now() - opened).toBeLessThan(1_000)
  expect([got.total, got.entries.length, got.entries[0]!.place]).toEqual([3_000, 200, 2_800])
  for (let first = 2_800; first > 0; first -= 200) {
    const older = SharedChatEntries.parse((await app.call(viewer, 'GET', `/api/v1/orgs/${A}/shared-chats/${share.id}/entries?before=${first}`)).body)
    for (const { place, entry } of older.entries) reader.entries[place] = entry
  }
  expect(reader.entries).toEqual(truthOf(at.chat, NOTHING_HIDDEN).map(({ entry }) => entry))

  at.chat.entries.length = 1_500
  await at.teller.tell()
  await reader.read()
  expect(reader.entries).toEqual(truthOf(at.chat, NOTHING_HIDDEN).map(({ entry }) => entry))
  // A picture that came a moment ago may belong to a step that is still on its way: ten minutes later it is gone
  w.clock.now += 11 * 60_000
  at.chat.entries.pop()
  await at.teller.tell()
  expect(await files()).toBe(100)
  at.teller.stop()
})

test('a step that comes while an answer is put together: title and messages are of one moment, and no second answer says only the title', async () => {
  const at = await world(() => null)
  const { owner, viewer } = c.members.A
  const share = SharedChat.parse((await app.call(owner, 'PUT', `/api/v1/orgs/${A}/workspaces/${at.id}/shared-chats/chat-1/people`, { to: { userId: viewer.userId }, can: 'read', until: null, was: null })).body)
  const step = (i: number) => at.chat.entries.push({ entry: { id: `t${i}`, type: 'assistant', at: i, content: `Step ${i}` }, text: null })
  step(1)
  await at.teller.tell()
  // the first look of a reader is noted and holds the chat until it ends; the gap is in those after it
  await page(viewer, share.id).read()
  // the next step comes after the chat was looked up, and before its copy is read
  let between: (() => Promise<void>) | null = async () => {
    step(2)
    await at.teller.tell()
  }
  const through = (tx: OrgTx) => ({
    ...tx,
    named: (name: string) => async (...sql: [TemplateStringsArray, ...never[]]) => {
      if (name === 'shared_chats.copy' && between) {
        const now = between
        between = null
        await now()
      }
      return tx.named(name)(...sql)
    },
  }) as unknown as OrgTx
  const { db } = app.deps
  const slow = { ...db, withOrg: (orgId: string, run: (tx: OrgTx) => Promise<unknown>, how: never) => db.withOrg(orgId, (tx) => run(through(tx)), how) } as typeof db
  const got = await entries({ ...app.deps, db: slow }, { orgId: A, sharedChatId: share.id }, { userId: viewer.userId, isAdmin: false, actor: { type: 'user', id: viewer.userId } }, {}, { signal: new AbortController().signal, waited: () => {} } as never)
  expect(between).toBeNull()
  expect(got.entries.map(({ entry }) => entry.content)).toEqual(['Step 1', 'Step 2'])
  expect([got.total, got.share.title]).toEqual([2, `${CONTENT} 2`])
  // so a reader who waits from there waits for the next step
  const waits = app.call(viewer, 'GET', `/api/v1/orgs/${A}/shared-chats/${share.id}/entries?after=${got.n}&mark=${got.mark}&waitFor=change`)
  step(3)
  await at.teller.tell()
  expect(SharedChatEntries.parse((await waits).body).entries.map(({ entry }) => entry.content)).toEqual(['Step 3'])
  at.teller.stop()
})

test('a step is there for a reader who waits in well under three seconds', async () => {
  const at = await world(() => null)
  const { owner, viewer } = c.members.A
  const share = SharedChat.parse((await app.call(owner, 'PUT', `/api/v1/orgs/${A}/workspaces/${at.id}/shared-chats/chat-1/people`, { to: { userId: viewer.userId }, can: 'read', until: null, was: null })).body)
  for (let i = 0; i < 1_000; i++) at.chat.entries.push({ entry: { id: `e${i}`, type: 'assistant', at: i, content: `${i} ${'Some words of an answer. '.repeat(20)}` }, text: null })
  const began = performance.now()
  await at.teller.tell()
  console.log(`the first copy of 1,000 messages: ${Math.round(performance.now() - began)} ms`)
  const reader = page(viewer, share.id)
  await reader.read()
  const times: number[] = []
  for (let i = 0; i < 20; i++) {
    const { n: after, mark } = reader.last!
    const waits = app.call(viewer, 'GET', `/api/v1/orgs/${A}/shared-chats/${share.id}/entries?after=${after}&mark=${mark}&waitFor=change`)
    await Bun.sleep(20)
    const from = performance.now()
    at.chat.entries.push({ entry: { id: `n${i}`, type: 'assistant', at: i, content: `New ${i}` }, text: null })
    await at.teller.tell()
    const got = SharedChatEntries.parse((await waits).body)
    times.push(performance.now() - from)
    expect(got.entries.map(({ entry }) => entry.content)).toEqual([`New ${i}`])
    reader.last = got
  }
  const p95 = times.sort((a, b) => a - b)[18]!
  console.log(`from a step of the chat to its reader: p95 ${Math.round(p95)} ms, and 300 ms in which the runner gathers`)
  expect(p95 + 300).toBeLessThan(3_000)
  at.teller.stop()
})
