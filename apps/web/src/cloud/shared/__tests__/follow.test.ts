/** SHW-4: how the page of a shared chat follows it. The page itself, with a platform behind it, is in apps/web/e2e/shared-chats.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { SharedChatEntries, SharedChatEntry } from '@nexgile/platform-client'
import type { VisitClient } from '../../published/visit'
import { SharedChatFollow } from '../follow'

const entry = (id: string, more: Partial<SharedChatEntry> = {}): SharedChatEntry => ({ id, type: 'assistant', at: 1, content: id, ...more })
const NOW = { isWorking: false, doing: null, ask: null, repository: null, branch: null, pullRequest: null, isCutAtStart: false }
const SHARE = { id: 's', title: 'Tax', can: 'write', until: null, sharedBy: { id: 'm', name: 'Mia Member' }, sharedAt: '2027-01-07T10:00:00.000Z', chat: null, mayEnd: false } as SharedChatEntries['share']
const refusal = (status: number, code = 'not_found') => Object.assign(new Error(code), { status, code, details: {} })

interface Ask { route: string; query: Record<string, unknown>; body: unknown; signal?: AbortSignal; answer(data: unknown): void; fail(error: unknown): void }

/** A platform that answers when the test says so. */
function world({ isHidden = false } = {}) {
  const asks: Ask[] = []
  const waits: number[] = []
  let changed = () => {}
  const w = { isHidden, asks, waits, downloads: 0, signedOut: [] as string[] }
  const client = {
    call: (route: string, input: { query?: Record<string, unknown>; body?: unknown }, options: { signal?: AbortSignal } = {}) => new Promise((answer, fail) => {
      asks.push({ route, query: input.query ?? {}, body: input.body, signal: options.signal, answer, fail })
      options.signal?.addEventListener('abort', () => fail(new DOMException('gone', 'AbortError')))
    }),
    download: async () => { w.downloads += 1; if (w.downloads === 1) throw new Error('cut'); return new Response(new Uint8Array([1, 2, 3])) },
  } as unknown as VisitClient
  let ids = 0
  const follow = new SharedChatFollow(client, { orgId: 'o', sharedChatId: 's' }, {
    isHidden: () => w.isHidden, onVisibility: (look) => { changed = look; return () => { changed = () => {} } }, newId: () => `mine-${++ids}`, now: () => 5, wait: async (ms) => { waits.push(ms) }, onSignedOut: (text) => { w.signedOut.push(text) },
  })
  const tick = async () => { for (let i = 0; i < 8; i++) await Promise.resolve() }
  const last = () => asks.filter(({ route }) => route === 'sharedChats.entries').at(-1)!
  const tell = async (more: Partial<SharedChatEntries>, ask = last()) => {
    ask.answer({ share: SHARE, n: 1, total: 0, now: NOW, isAwake: true, isWhole: false, entries: [], waiting: [], wakers: [], mark: 'a', ...more } satisfies SharedChatEntries)
    await tick()
  }
  const whole = (from: number, ids_: string[], more: Partial<SharedChatEntries> = {}) => tell({ isWhole: true, total: from + ids_.length, entries: ids_.map((id, n) => ({ place: from + n, entry: entry(id) })), ...more })
  const open = () => { const state = follow.snapshot(); if (state.status !== 'open') throw new Error(state.status); return state }
  const shown = () => open().chat.entries.map(({ content }) => content)
  return { w, follow, asks, waits, tick, last, tell, whole, open, shown, see: async (isSeen: boolean) => { w.isHidden = !isSeen; changed(); await tick() } }
}

describe('following a shared chat', () => {
  test('reads the end of it, then waits for changes from where it stands', async () => {
    const { follow, asks, last, tell, whole, open, shown, tick } = world()
    const stop = follow.start()
    expect(follow.snapshot()).toEqual({ status: 'loading' })
    expect(last().query).toEqual({})
    await whole(40, ['a', 'b'], { n: 7, mark: 'm1' })
    expect([shown(), open().chat.first]).toEqual([['a', 'b'], 40])
    expect(last().query).toEqual({ after: 7, mark: 'm1', waitFor: 'change' })
    // One changed, one is new, and one before what is here changed
    await tell({ n: 9, mark: 'm2', total: 43, entries: [{ place: 3, entry: entry('old') }, { place: 41, entry: entry('b', { content: 'b2' }) }, { place: 42, entry: entry('c') }] })
    expect(shown()).toEqual(['a', 'b2', 'c'])
    expect(last().query).toEqual({ after: 9, mark: 'm2', waitFor: 'change' })
    // Nothing new: the same objects, so that nothing is drawn anew
    const before = open().chat.entries
    await tell({ n: 9, mark: 'm3', total: 43 })
    expect(open().chat.entries).toBe(before)
    stop()
    await tick()
    expect(asks.at(-1)!.signal!.aborted).toBe(true)
    expect(asks).toHaveLength(4)
  })

  test('takes entries away that are not there any more, and asks anew for what does not fit together', async () => {
    const { follow, last, tell, whole, shown } = world()
    follow.start()
    await whole(0, ['a', 'b', 'c'])
    await tell({ n: 2, total: 2 })
    expect(shown()).toEqual(['a', 'b'])
    // 3 never came
    await tell({ n: 3, total: 5, entries: [{ place: 4, entry: entry('e') }] })
    expect([last().query, shown()]).toEqual([{}, ['a', 'b']])
    await whole(0, ['a', 'b', 'c', 'd', 'e'], { n: 3 })
    expect(shown()).toEqual(['a', 'b', 'c', 'd', 'e'])
  })

  test('a chat that begins anew replaces everything', async () => {
    const { follow, whole, tell, last, shown, open } = world()
    follow.start()
    await whole(200, ['a', 'b'], { n: 90 })
    // Shorter than the first one that is here
    await tell({ n: 91, total: 3, entries: [{ place: 2, entry: entry('z') }] })
    expect(last().query).toEqual({})
    await whole(0, ['x', 'y', 'z'], { n: 91 })
    expect([shown(), open().chat.first]).toEqual([['x', 'y', 'z'], 0])
  })

  test('older messages come in front, as they are by then', async () => {
    const { follow, asks, tell, whole, shown, open, tick } = world()
    follow.start()
    await whole(2, ['c', 'd'], { n: 5 })
    const waiting = asks.at(-1)!
    const reading = follow.older()
    await tick()
    expect(open().isReadingOlder).toBe(true)
    const older = asks.at(-1)!
    expect(older.query).toEqual({ before: 2 })
    void follow.older()
    await tick()
    expect(asks.at(-1)).toBe(older)
    // It changes while the page of it is under way
    await tell({ n: 6, total: 4, entries: [{ place: 1, entry: entry('b', { content: 'b2' }) }] }, waiting)
    await tell({ total: 4, entries: [{ place: 0, entry: entry('a') }, { place: 1, entry: entry('b') }] }, older)
    await reading
    expect([shown(), open().chat.first, open().isReadingOlder]).toEqual([['a', 'b2', 'c', 'd'], 0, false])
    // None before the first
    const count = asks.length
    await follow.older()
    expect(asks).toHaveLength(count)
  })

  test('a failure of an older page leaves the page as it is, to be asked for again', async () => {
    const { follow, asks, whole, shown, open, tick } = world()
    follow.start()
    await whole(2, ['c'])
    const reading = follow.older()
    await tick()
    asks.at(-1)!.fail(new Error('cut'))
    await expect(reading).rejects.toThrow('cut')
    expect([shown(), open().isReadingOlder]).toEqual([['c'], false])
  })

  test('asks for nothing in the background, and at once when somebody looks again', async () => {
    const { follow, asks, last, whole, see } = world({ isHidden: true })
    follow.start()
    expect(asks).toHaveLength(0)
    await see(true)
    await whole(0, ['a'], { n: 4, mark: 'm' })
    await see(false)
    expect([asks.length, last().signal!.aborted]).toEqual([2, true])
    await see(true)
    expect(last().query).toEqual({ after: 4, mark: 'm' })
  })

  test('without an answer it asks again, later each time, and says that what is here may be old', async () => {
    const { follow, last, waits, tick, whole, tell, open } = world()
    follow.start()
    await whole(0, ['a'])
    for (let i = 0; i < 7; i++) {
      last().fail(refusal(i % 2 ? 503 : 429, 'busy'))
      await tick()
      expect(open().isLate).toBe(i >= 1)
    }
    expect(waits).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000])
    await tell({ n: 1, total: 1 })
    expect(open().isLate).toBe(false)
  })

  test('never open: it says why, and goes on by itself; a refusal waits for the person', async () => {
    const { follow, asks, last, tick, whole, shown } = world()
    follow.start()
    last().fail(new Error('no network'))
    await tick()
    expect(follow.snapshot().status).toBe('loading')
    last().fail(new Error('no network'))
    await tick()
    expect(follow.snapshot()).toMatchObject({ status: 'failed' })
    last().fail(refusal(403, 'feature_disabled'))
    await tick()
    const count = asks.length
    expect(follow.snapshot()).toMatchObject({ status: 'failed', error: { code: 'feature_disabled' } })
    follow.again()
    expect([asks.length, follow.snapshot().status]).toEqual([count + 1, 'loading'])
    await whole(0, ['a'])
    expect(shown()).toEqual(['a'])
  })

  test('the sharing ends: nothing of the chat stays, and nothing is asked any more', async () => {
    const { follow, asks, last, tick, whole } = world()
    follow.start()
    await whole(0, ['a'])
    last().fail(refusal(404))
    await tick()
    expect(follow.snapshot()).toEqual({ status: 'over' })
    expect(asks).toHaveLength(2)
  })

  test('not for them, but they work in its workspace: where the chat itself is', async () => {
    const { follow, last, tick } = world()
    const chat = { workspaceId: '01a2c000-0000-7000-8000-000000000001', chatId: 'chat-1' }
    follow.start()
    last().fail(Object.assign(refusal(404), { details: { chat } }))
    await tick()
    expect(follow.snapshot()).toEqual({ status: 'over', itself: chat })
  })
})

describe('writing in it', () => {
  test('a message stands there until it is in the chat, whichever answer comes first', async () => {
    const { follow, asks, tell, whole, open, tick } = world()
    follow.start()
    await whole(0, ['a'])
    const waiting = asks.at(-1)!
    void follow.say('Add a test')
    void follow.say('And another')
    await tick()
    const [first, second] = asks.slice(-2)
    expect(first).toMatchObject({ route: 'sharedChats.say', body: { id: 'mine-1', text: 'Add a test' } })
    expect(open().outgoing.map(({ text, state }) => [text, state])).toEqual([['Add a test', 'sending'], ['And another', 'sending']])
    // It is in the chat before its own answer came
    await tell({ n: 2, total: 2, entries: [{ place: 1, entry: entry('u1', { type: 'user', sentAs: 'mine-1' }) }], waiting: [{ id: 'mine-2', text: 'And another', at: '2027-01-07T10:00:00.000Z' }] }, waiting)
    expect([open().outgoing, open().chat.waiting.map(({ id }) => id)]).toEqual([[], ['mine-2']])
    first!.answer({ result: 'sent' })
    second!.answer({ result: 'waits' })
    await tick()
    expect(open().outgoing).toEqual([])
    // It arrived, though the list still names it
    await tell({ n: 3, total: 3, entries: [{ place: 2, entry: entry('u2', { type: 'user', sentAs: 'mine-2' }) }], waiting: [{ id: 'mine-2', text: 'And another', at: '2027-01-07T10:00:00.000Z' }] })
    expect(open().chat.waiting).toEqual([])
  })

  test('one that failed keeps its number, so that sending it again never doubles it; or the person takes it back', async () => {
    const { w, follow, asks, whole, open, tick } = world()
    follow.start()
    await whole(0, ['a'])
    void follow.say('Add a test')
    await tick()
    asks.at(-1)!.fail(refusal(503, 'busy'))
    await tick()
    expect(open().outgoing).toMatchObject([{ id: 'mine-1', state: 'failed', error: { code: 'busy' } }])
    void follow.sayAgain('mine-1')
    await tick()
    expect(asks.at(-1)!.body).toEqual({ id: 'mine-1', text: 'Add a test' })
    const count = asks.length
    void follow.sayAgain('mine-1')
    await tick()
    expect(asks).toHaveLength(count)
    asks.at(-1)!.fail(refusal(409, 'limit_reached'))
    await tick()
    expect([follow.takeBack('mine-1'), open().outgoing]).toEqual(['Add a test', []])
    expect(w.signedOut).toEqual([])
    // The sign-in had ended: the page goes, and the words are kept for the next one
    void follow.say('And for Spain')
    await tick()
    asks.at(-1)!.fail(refusal(401, 'unauthenticated'))
    await tick()
    expect(w.signedOut).toEqual(['And for Spain'])
  })
})

test('a file is read once; a failure is not kept', async () => {
  const { follow, w } = world()
  await expect(follow.file('k')).rejects.toThrow('cut')
  const [one, two] = await Promise.all([follow.file('k'), follow.file('k')])
  expect([[...one], one === two, w.downloads]).toEqual([[1, 2, 3], true, 2])
})
