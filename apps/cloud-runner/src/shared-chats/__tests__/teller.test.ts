/**
 * SHW-4, the runner's half (`src/shared-chats`): when the platform gets what of a shared chat, its files, and what its readers write and answer.
 * The platform is a stand-in with the platform's own schemas. That both halves agree over a line that loses calls is in
 * `apps/platform-api/test/shared-chats-runner.integration.ts`.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NOTHING_HIDDEN, type SharedChatAsk, type SharedChatEntry, type SharedChatHides } from '@nexgile/platform-client'
import { type RunnerSharedChat, RunnerSharedChatCopy, RunnerSharedChats, RunnerSharedChatTell, SharedChatTaken, type SharedChatWords } from '@nexgile/platform-client/internal'
import { resetDisabledFeatures, setDisabledFeatures } from '../../disabled-features.ts'
import { PlatformApiError, type PlatformApi } from '../../platform-api.ts'
import { registerSharedChatHandlers } from '../handlers.ts'
import { SHARED_CHATS_FEATURE, SharedChatTeller } from '../teller.ts'

/** One second of the module is one millisecond here. */
const SCALE = 1 / 1_000
const [SHARE, OTHER, WORDS, PERSON] = ['0190a0a0-0000-7000-8000-000000000001', '0190a0a0-0000-7000-8000-000000000002', '0190a0a0-0000-7000-8000-000000000003', '0190a0a0-0000-7000-8000-000000000004']
const hash = (value: unknown) => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex')

interface Chat { id: string; texts: string[]; files: Record<number, string>; ask: SharedChatAsk | null }

let chats: Map<string, Chat>
let listed: RunnerSharedChat[]
let words: SharedChatWords[]
/** The platform's copies. */
let copies: Map<string, { n: number; entries: Array<{ digest: string; entry: SharedChatEntry }>; files: Map<string, string>; title: string; ask: unknown }>
let calls: string[]
let tells: RunnerSharedChatTell[]
/** What the next calls meet instead of an answer: before the platform did it, or after. */
let faults: Array<{ at?: RegExp; when: 'before' | 'after'; status: number | null }>
/** Calls that wait. */
let held: { at: RegExp; until: Promise<void> } | null
let said: unknown[]
let times: number
/** The chat takes words only when this is through. */
let free: Promise<void>
let isReady: boolean
let notLooked: boolean
let folder: string
let made: SharedChatTeller<Chat>[]
let forgotten: string[]

const share = (id = SHARE, chatId = 'one', more: Partial<RunnerSharedChat> = {}): RunnerSharedChat => ({ id, chatId, hides: NOTHING_HIDDEN, revision: 1, ...more })
const refuse = (status: number | null): never => { throw new PlatformApiError('shared-chats', status, null as never, 'no') }
const copyOf = (id: string) => {
  if (!listed.some(one => one.id === id)) refuse(404)
  if (!copies.has(id)) copies.set(id, { n: 0, entries: [], files: new Map(), title: '', ask: null })
  return copies.get(id)!
}

function answerTo(method: string, route: string, body: unknown): unknown {
  const [, id, more] = route.split('/')
  if (route === 'shared-chats') return RunnerSharedChats.parse({ chats: structuredClone(listed), words: structuredClone(words) })
  if (id === 'words') {
    SharedChatTaken.parse(body)
    words = words.filter(one => one.id !== more)
    return { isKnown: true }
  }
  const copy = copyOf(id!)
  if (more === 'gone') {
    listed = listed.filter(one => one.id !== id)
    return { isOver: true }
  }
  if (method === 'GET') return RunnerSharedChatCopy.parse({ n: copy.n, entries: copy.entries.map(({ digest, entry }) => ({ id: entry.id, digest })), files: [...copy.files.keys()] })
  const told = RunnerSharedChatTell.parse(body)
  if (told.after !== copy.n || told.revision !== listed.find(one => one.id === id)!.revision) return { result: 'again', n: copy.n }
  copy.n++
  for (const { place, digest, entry } of told.changes) copy.entries[place] = { digest, entry }
  copy.entries.length = told.total
  expect(copy.entries.every(one => !!one)).toBe(true)
  Object.assign(copy, { title: told.title, ask: told.now.ask })
  tells.push(told)
  return { result: 'taken', n: copy.n }
}
const meet = async (name: string, act: () => unknown) => {
  calls.push(name)
  await Bun.sleep(0)
  if (held?.at.test(name)) await held.until
  const fault = faults.findIndex(({ at }) => !at || at.test(name))
  const [met] = fault >= 0 ? faults.splice(fault, 1) : []
  if (met?.when === 'before') refuse(met.status)
  const answer = act()
  return met ? refuse(met.status) : answer
}
const api = { baseUrl: 'http://platform', call: ({ method, route, token, body }: { method: string; route: string; token: string; body?: unknown }) => {
  expect(token).toBe('nrs_now')
  return meet(`${method} ${route.replace('shared-chats', '')}`, () => answerTo(method, route, body))
} } as unknown as PlatformApi

let put: (key: string, text: string, share: string) => Response | Promise<Response>
const taken: typeof put = (key, text, id) => {
  if (hash(text) !== key) return Response.json({ error: { code: 'checksum_mismatch' } }, { status: 400 })
  copyOf(id).files.set(key, text)
  return Response.json({ result: 'taken' })
}

const copier = {
  copy: async (chat: Chat, hides: SharedChatHides) => {
    if (notLooked) throw Object.assign(new Error('no'), { name: 'NotLookedAt' })
    return {
      title: chat.id,
      now: { isWorking: false, doing: null, ask: chat.ask, repository: null, branch: null, pullRequest: null, isCutAtStart: false },
      entries: chat.texts.map((content, i) => {
        const text = chat.files[i]
        const file = text === undefined ? null : { key: hash(text), path: join(folder, `${hash(text)}`), size: text.length }
        const entry: SharedChatEntry = hides.steps.includes(`m${i}`) ? { id: `m${i}`, type: 'left_out', at: 0, content: '', why: 'author' }
          : { id: `m${i}`, type: 'assistant', at: i, content, ...(file ? { files: [{ kind: 'picture', name: 'p.png', type: 'image/png', size: file.size, key: file.key }] } : {}) } as never
        return { entry, digest: hash(entry).slice(0, 32), files: file && entry.type !== 'left_out' ? [file] : [] }
      }),
    }
  },
  preview: async (chat: Chat) => {
    if (notLooked) throw Object.assign(new Error('no'), { name: 'NotLookedAt' })
    return { title: chat.id, items: [], files: [], pictures: 0, films: 0, creations: 0, secrets: 0 }
  },
  forget: (id: string) => { forgotten.push(id) },
}
function teller(): SharedChatTeller<Chat> {
  const one = new SharedChatTeller<Chat>({
    api, token: () => 'nrs_now', timeScale: SCALE, copier, digest: entry => hash(entry).slice(0, 32), readFile: path => Bun.file(path),
    workspace: () => (isReady ? { id: 'ws' } : null),
    chats: () => ({
      chat: async (_ws, id) => chats.get(id) ?? null,
      say: async (_ws, id, words) => {
        await Bun.sleep(1)
        await free
        if (id === 'full') throw new Error('The disk is full')
        if (!chats.has(id)) return 'gone'
        // As in the chat, by its number
        if (!said.some(one => (one as { id?: string }).id === words.id)) said.push(words)
        times++
        return 'taken'
      },
      answer: async (...args) => { said.push(args.slice(1)); return 'taken' },
    }),
    fetch: (async (url: string, init: RequestInit) => {
      const [, , , id, , key] = new URL(url).pathname.split('/').slice(2)
      expect(new URL(url).pathname).toBe(`/internal/v1/runner/shared-chats/${id}/files/${key}`)
      const text = await (init.body as Blob).text()
      return await meet(`PUT /${id}/files`, () => put(key!, text, id!)) as Response
    }) as never,
  })
  made.push(one)
  return one
}
const chat = (texts: string[], more: Partial<Chat> = {}, id = 'one') => { const it: Chat = { id, texts, files: {}, ask: null, ...more }; chats.set(id, it); for (const text of Object.values(it.files)) writeFileSync(join(folder, hash(text)), text); return it }
const there = (id = SHARE) => copies.get(id)?.entries.map(({ entry }) => entry.content) ?? null
const until = async (done: () => boolean) => {
  for (let i = 0; i < 1_000 && !done(); i++) await Bun.sleep(1)
  expect(done()).toBe(true)
}

beforeEach(() => {
  ;[chats, listed, words, copies, calls, tells, faults, said, isReady, notLooked, made, forgotten, put] = [new Map(), [share()], [], new Map(), [], [], [], [], true, false, [], [], taken]
  times = 0
  free = Promise.resolve()
  held = null
  folder = mkdtempSync(join(tmpdir(), 'teller-'))
  resetDisabledFeatures()
})
afterEach(() => {
  for (const one of made) one.stop()
  resetDisabledFeatures()
  rmSync(folder, { recursive: true, force: true })
})

describe('the copy', () => {
  test('is sent whole in calls that the platform takes, then what changed, then nothing', async () => {
    const it = chat(Array.from({ length: 230 }, (_, i) => `t${i}`))
    const one = teller()
    await one.tell()
    expect(tells.map(({ after, total, changes }) => [after, total, changes.length])).toEqual([[0, 100, 100], [1, 200, 100], [2, 230, 30]])
    expect(there()).toEqual(it.texts)
    await one.tell()
    expect(tells).toHaveLength(3)
    it.texts[7] = 'changed'
    it.texts.push('new')
    await one.tell()
    expect(tells.slice(3).map(({ total, changes }) => [total, changes.map(({ place }) => place)])).toEqual([[231, [7, 230]]])
    // Rewound: fewer than before
    it.texts.length = 3
    await one.tell()
    expect([there(), tells.at(-1)!.changes]).toEqual([['t0', 't1', 't2'], []])
  })

  test('of long messages goes in more calls, each under the size that is taken', async () => {
    chat(Array.from({ length: 150 }, (_, i) => `${i}${'ü'.repeat(19_000)}`))
    await teller().tell()
    expect(tells.length).toBeGreaterThan(2)
    for (const told of tells) expect(Buffer.byteLength(JSON.stringify(told))).toBeLessThan(1024 * 1024)
    expect(there()).toHaveLength(150)
  })

  test('is the same after a new process, which sends only what differs', async () => {
    const it = chat(['a', 'b'])
    await teller().tell()
    it.texts.push('c')
    await teller().tell()
    expect(tells.map(({ changes }) => changes.length)).toEqual([2, 1])
    await teller().tell()
    // It can not know what the platform thinks the chat does now
    expect(tells.slice(2).map(({ changes }) => changes.length)).toEqual([0])
  })

  test('goes on after a call without an answer, whether the platform had it or not', async () => {
    const it = chat(['a', 'b'])
    const one = teller()
    for (const when of ['before', 'after'] as const) {
      faults = [{ at: /^POST/, when, status: null }]
      it.texts.push(when)
      await one.tell()
      await one.tell()
      expect(there()).toEqual(it.texts)
    }
  })

  test('leaves out what somebody took out in this moment, and never sends it again', async () => {
    const it = chat(['a', 'secret plan', 'c'])
    const one = teller()
    await one.tell()
    it.texts.push('d')
    listed = [share(SHARE, 'one', { hides: { ...NOTHING_HIDDEN, steps: ['m1'] }, revision: 2 })]
    copies.get(SHARE)!.entries[1] = { digest: 'left-out', entry: { id: 'm1', type: 'left_out', at: 0, content: '', why: 'author' } }
    const before = tells.length
    await one.tell()
    await one.tell()
    expect(there()).toEqual(['a', '', 'c', 'd'])
    expect(JSON.stringify(tells.slice(before))).not.toContain('secret plan')
  })

  test('is not made while nobody can look into the messages, and soon after', async () => {
    chat(['a'])
    notLooked = true
    const one = teller()
    one.start()
    await until(() => calls.length > 0)
    await Bun.sleep(3)
    expect(tells).toEqual([])
    notLooked = false
    await until(() => tells.length === 1)
  })

  test('of a chat that is gone is over, and others are told all the same', async () => {
    listed = [share(), share(OTHER, 'two')]
    chat(['x'], {}, 'two')
    const one = teller()
    await one.tell()
    expect(calls).toContain(`POST /${SHARE}/gone`)
    expect(there(OTHER)).toEqual(['x'])
    // Ended by whoever shared it, between two calls
    listed = []
    chats.get('two')!.texts.push('y')
    await one.tell()
    expect(forgotten).toEqual(['one', 'two'])
    // The one that said so
    expect(calls.filter(call => call === `POST /${OTHER}`)).toHaveLength(2)
    await one.tell()
    expect(calls.filter(call => call === `POST /${OTHER}`)).toHaveLength(2)
  })
})

describe('files', () => {
  test('follow the message, which says that they are coming', async () => {
    chat(['see', 'and'], { files: { 0: 'picture', 1: 'film' } })
    let go = () => {}
    const waits = new Promise<void>(resolve => { go = resolve })
    put = async (...args) => { await waits; return taken(...args) }
    const one = teller()
    one.start()
    await until(() => tells.length === 1)
    const files = () => copies.get(SHARE)!.entries.map(({ entry }) => entry.files!.map(({ key, why }) => (key ? copies.get(SHARE)!.files.get(key) : why)))
    expect(files()).toEqual([['coming'], ['coming']])
    go()
    await until(() => JSON.stringify(files()) === '[["picture"],["film"]]')
    // Neither is sent twice, by a new process neither
    await teller().tell()
    expect(calls.filter(call => call.startsWith('PUT'))).toHaveLength(2)
    expect(files()).toEqual([['picture'], ['film']])
  })

  test('one that arrives while the platform is told of new words is not sent a second time', async () => {
    const it = chat(['see'], { files: { 0: 'picture' } })
    let [arrives, isTold] = [() => {}, () => {}]
    const waits = new Promise<void>(resolve => { arrives = resolve })
    put = async (...args) => { await waits; return taken(...args) }
    const one = teller()
    one.start()
    const count = (method: string) => calls.filter(call => call.startsWith(method)).length
    await until(() => count('PUT') === 1)
    held = { at: /^POST/, until: new Promise<void>(resolve => { isTold = resolve }) }
    it.texts.push('more')
    one.hint()
    await until(() => count('POST') === 2)
    arrives()
    await until(() => copies.get(SHARE)!.files.size === 1)
    await Bun.sleep(5)
    held = null
    isTold()
    await until(() => copies.get(SHARE)!.entries[0]!.entry.files![0]!.key !== null)
    await Bun.sleep(20)
    expect(there()).toEqual(['see', 'more'])
    expect(count('PUT')).toBe(1)
  })

  test('that do not arrive come again; one that is not taken, or gone, says so', async () => {
    const it = chat(['a', 'b', 'c'], { files: { 0: 'one', 1: 'two', 2: 'three' } })
    rmSync(join(folder, hash('three')))
    put = (key, text, id) => (text === 'two' ? Response.json({ result: 'no_room' }) : taken(key, text, id))
    faults = [{ at: /^PUT/, when: 'before', status: null }, { at: /^PUT/, when: 'after', status: 503 }]
    const one = teller()
    one.start()
    const files = () => copies.get(SHARE)?.entries.map(({ entry }) => (entry.files![0]!.key ? 'there' : entry.files![0]!.why))
    await until(() => JSON.stringify(files()) === '["there","no_room","gone"]')
    const sent = calls.length
    it.texts.push('d')
    one.hint()
    await until(() => files()?.length === 3 || there()?.length === 4)
    expect(calls.slice(sent).filter(call => call.startsWith('PUT'))).toEqual([])
  })

  test('of a chat that is not shared any more are not sent', async () => {
    chat(['a', 'b'], { files: { 0: 'one', 1: 'two' } })
    let go = () => {}
    put = () => new Promise<Response>(resolve => { go = () => resolve(Response.json({ error: { code: 'not_found' } }, { status: 404 })) })
    const one = teller()
    one.start()
    await until(() => calls.some(call => call.startsWith('PUT')))
    listed = []
    one.follow()
    await until(() => forgotten.length === 1)
    go()
    await Bun.sleep(20)
    expect(calls.filter(call => call.startsWith('PUT'))).toHaveLength(1)
  })
})

describe('when', () => {
  test('a moment after something happened, at once when what is shared changed, and every thirty seconds in any case', async () => {
    listed = []
    const it = chat(['a'])
    const one = teller()
    one.start()
    await until(() => calls.length === 1)
    // Nothing is shared: nothing is made
    one.hint()
    await Bun.sleep(5)
    expect(tells).toEqual([])
    listed = [share()]
    one.follow()
    await until(() => tells.length === 1)
    for (let i = 0; i < 50; i++) {
      it.texts[0] = `t${i}`
      one.hint()
    }
    await until(() => there()![0] === 't49')
    expect(tells.length).toBeLessThan(10)
    it.texts[0] = 'nobody said it'
    await until(() => there()![0] === 'nobody said it')
  })

  test('later and later while the platform does not answer, then all of it', async () => {
    chat(['a'])
    faults = Array.from({ length: 4 }, () => ({ when: 'before' as const, status: 503 }))
    const one = teller()
    one.start()
    await until(() => there()?.[0] === 'a')
    expect(calls.filter(call => call === 'GET ')).toHaveLength(5)
  })

  test('hardly ever from a platform that does not know it', async () => {
    chat(['a'])
    faults = Array.from({ length: 50 }, () => ({ when: 'before' as const, status: 404 }))
    teller().start()
    await Bun.sleep(80)
    expect(calls).toHaveLength(1)
  })

  test('not before the workspace is there, and not while it is switched off', async () => {
    const it = chat(['a'])
    isReady = false
    const one = teller()
    await one.tell()
    expect(calls).toEqual([])
    expect(await one.look('one', NOTHING_HIDDEN)).toEqual({ result: 'starting' })
    isReady = true
    one.start()
    await until(() => tells.length === 1)
    setDisabledFeatures([SHARED_CHATS_FEATURE])
    it.texts.push('b')
    one.hint()
    const before = calls.length
    await one.tell()
    await Bun.sleep(40)
    expect(calls).toHaveLength(before)
    await expect(one.look('one', NOTHING_HIDDEN)).rejects.toThrow('switched off')
    setDisabledFeatures([])
    await until(() => there()!.length === 2)
  })
})

describe('what its readers do', () => {
  const word = (more: Partial<SharedChatWords> = {}): SharedChatWords => ({ id: WORDS, sharedChatId: SHARE, chatId: 'one', text: 'Hello', from: { id: PERSON, name: 'Victor' }, mayChange: false, ...more })

  test('words that waited come into the chat once, also when they are brought at the same moment', async () => {
    chat(['a'])
    words = [word()]
    const one = teller()
    const { promise, resolve } = Promise.withResolvers<void>()
    free = promise
    const direct = one.say(word())
    // The list with the same words comes while the chat still takes them
    await one.tell()
    resolve()
    expect(await direct).toEqual({ result: 'taken' })
    expect([said, times]).toEqual([[{ id: WORDS, text: 'Hello', from: { id: PERSON, name: 'Victor', mayChange: false } }], 1])
    // The platform hears of it with the next list
    one.start()
    await until(() => words.length === 0)
    expect(said).toHaveLength(1)
    expect(await one.say(word({ chatId: 'gone' }))).toEqual({ result: 'gone' })
  })

  test('words that the chat could not take wait on the list and come again; those of a chat that is gone do not', async () => {
    chat(['a'])
    words = [word({ chatId: 'full' }), word({ id: OTHER, chatId: 'gone' })]
    const one = teller()
    await one.tell()
    await until(() => words.length === 1)
    expect(calls.filter(call => call.endsWith('/taken'))).toEqual([`POST /words/${OTHER}/taken`])
    words[0]!.chatId = 'one'
    one.start()
    await until(() => words.length === 0)
    expect(said).toHaveLength(1)
  })

  test('only what they see as a question now is answered, for the person of the call', async () => {
    const it = chat(['a'])
    const one = teller()
    const run = new Map<string, (ctx: unknown, args: unknown) => Promise<unknown>>()
    registerSharedChatHandlers({ handle: (channel: string, fn: never) => { run.set(channel, fn) } } as never, one as never)
    const ctx = { principal: { kind: 'platform', actingFor: { sub: PERSON } } }
    const answer = { chatId: 'one', askId: 'q1', answer: { text: 'Nine' }, from: { id: SHARE, name: 'Victor' }, mayChange: true }
    expect(await run.get('sharedChats:answer')!(ctx, answer)).toEqual({ result: 'over' })
    it.ask = { kind: 'member' }
    expect(await run.get('sharedChats:answer')!(ctx, answer)).toEqual({ result: 'over' })
    it.ask = { kind: 'question', id: 'q1', questions: [{ header: '', text: 'Which?', isMultiple: false, choices: [] }] }
    expect(await run.get('sharedChats:answer')!(ctx, answer)).toEqual({ result: 'taken' })
    expect(said).toEqual([['one', 'q1', { text: 'Nine' }, { id: PERSON, name: 'Victor', mayChange: true }]])
    // Whom the call names is not whom it is from
    await run.get('sharedChats:say')!(ctx, word({ from: { id: SHARE, name: 'Victor' } }))
    expect(said[1]).toMatchObject({ from: { id: PERSON } })
    await expect(run.get('sharedChats:say')!({ principal: { kind: 'platform' } }, word())).rejects.toThrow()
    await expect(run.get('sharedChats:say')!(ctx, { ...word(), text: '' })).rejects.toThrow()
    listed = []
    it.ask = { ...it.ask, id: 'q2' }
    one.follow()
    // Asked for the list, which has it no more
    await one.tell()
    expect(await run.get('sharedChats:answer')!(ctx, { ...answer, askId: 'q2' })).toEqual({ result: 'over' })
    expect(await run.get('sharedChats:look')!(ctx, { chatId: 'one', hides: NOTHING_HIDDEN })).toMatchObject({ result: 'seen' })
    expect(await run.get('sharedChats:look')!(ctx, { chatId: 'two', hides: NOTHING_HIDDEN })).toEqual({ result: 'gone' })
    notLooked = true
    expect(await run.get('sharedChats:look')!(ctx, { chatId: 'one', hides: NOTHING_HIDDEN })).toEqual({ result: 'starting' })
  })

  test('a runner without it says so', async () => {
    const run = new Map<string, (ctx: unknown, args: unknown) => Promise<unknown>>()
    registerSharedChatHandlers({ handle: (channel: string, fn: never) => { run.set(channel, fn) } } as never, null)
    expect([...run.keys()].sort()).toEqual(['sharedChats:answer', 'sharedChats:follow', 'sharedChats:look', 'sharedChats:say'])
    await expect(run.get('sharedChats:follow')!({}, undefined)).rejects.toMatchObject({ code: 'NOT_OFFERED_IN_CLOUD' })
  })
})
