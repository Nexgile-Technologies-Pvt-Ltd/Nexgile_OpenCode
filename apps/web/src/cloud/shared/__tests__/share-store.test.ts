/** SHW-4: with whom the chats of a workspace are shared, as the button and the panel know it. */
import { afterEach, describe, expect, jest, test } from 'bun:test'
import { NOTHING_HIDDEN, type SharedChat, type SharedChatPerson } from '@nexgile/platform-client'
import { ChatShareStore, READ_MS } from '../share-store'

const refusal = (status: number, code = 'not_found') => Object.assign(new Error(code), { status, code, details: {} })
const person = (id: string): SharedChatPerson => ({ id, to: { userId: `u-${id}` }, name: id, people: null, can: 'read', until: null, givenBy: 'me', givenByName: 'Me', givenAt: '2027-01-07T10:00:00.000Z' })
const shared = (more: Partial<SharedChat> = {}): SharedChat => ({ id: 's', workspaceId: 'w', chatId: 'c', title: 'Tax', people: [person('victor')], hides: NOTHING_HIDDEN, revision: 1, createdAt: '2027-01-07T10:00:00.000Z', reading: [], ...more })

/** A platform that answers when the test says so. */
function world() {
  const asks: Array<{ route: string; input: any; answer(data: unknown): void; fail(error: unknown): void }> = []
  const w = { isVisible: true, now: 1_000_000, sight: () => {} }
  const store = new ChatShareStore({
    client: { call: (route: string, input: unknown) => new Promise((answer, fail) => { asks.push({ route, input, answer, fail }) }) } as never,
    orgId: 'o', workspaceId: 'w', now: () => w.now, isVisible: () => w.isVisible, onSight: (look) => { w.sight = look; return () => { w.sight = () => {} } },
  })
  const settle = () => new Promise<void>((done) => { setImmediate(done) })
  let drawn = 0
  store.subscribe(() => { drawn += 1 })
  return { store, asks, w, settle, drawn: () => drawn, last: () => asks.at(-1)! }
}

afterEach(() => { jest.useRealTimers() })

describe('the shares of one workspace', () => {
  test('a chat is offered by the rule, or because it is shared; what another chat said counts until it is read', async () => {
    const { store, last, settle } = world()
    expect([store.of('c'), store.isOffered('c')]).toEqual([null, false])
    void store.load('c')
    last().answer({ share: null, most: 'write' })
    await settle()
    expect([store.isOffered('c'), store.isOffered('other')]).toEqual([true, true])
    void store.load('other')
    last().answer({ share: null, most: 'nobody' })
    await settle()
    expect([store.isOffered('other'), store.isOffered('third')]).toEqual([false, false])
    // nobody may share any more, but this one is still shared: whoever opens it can end it
    void store.load('c')
    last().answer({ share: shared(), most: 'nobody' })
    await settle()
    expect(store.isOffered('c')).toBe(true)
  })

  test('asked twice at the same time it reads once; a failure keeps what is known, a refusal does not', async () => {
    const { store, asks, last, settle, drawn } = world()
    void store.load('c')
    void store.load('c')
    expect(asks.map(({ route }) => route)).toEqual(['sharedChats.ofChat'])
    expect(asks[0]!.input).toEqual({ params: { orgId: 'o', workspaceId: 'w', chatId: 'c' } })
    last().answer({ share: shared(), most: 'write' })
    await settle()
    const before = drawn()
    for (const error of [refusal(500, 'internal'), new Error('offline'), refusal(403, 'feature_disabled')]) {
      void store.load('c')
      last().fail(error)
      await settle()
    }
    // the same answer again draws nothing
    void store.load('c')
    last().answer({ share: shared(), most: 'write' })
    await settle()
    expect([store.isOffered('c'), drawn()]).toEqual([true, before])
    void store.load('c')
    last().fail(refusal(403, 'forbidden'))
    await settle()
    expect([store.of('c'), store.isOffered('c')]).toEqual(['refused', false])
  })

  test('a change is shown at once, and an answer that was asked for before it is thrown away', async () => {
    const { store, asks, last, settle } = world()
    void store.load('c')
    asks[0]!.answer({ share: null, most: 'write' })
    await settle()
    void store.load('c')
    const old = last()
    const giving = store.give('c', { to: { userId: 'u-victor' }, can: 'read', until: null, was: null, hides: NOTHING_HIDDEN })
    last().answer(shared())
    expect(await giving).toEqual(shared())
    old.answer({ share: null, most: 'write' })
    await settle()
    expect(store.of('c')).toEqual({ share: shared(), most: 'write' })
  })

  test('refused: whoever tried hears it after what is there now was read', async () => {
    const { store, asks, last, settle } = world()
    void store.load('c')
    last().answer({ share: shared(), most: 'write' })
    await settle()
    const hiding = store.hide('c', { ...NOTHING_HIDDEN, files: true }, 1).then(() => 'done', (error: Error) => [error.message, store.of('c')])
    expect(last().input.body).toEqual({ hides: { ...NOTHING_HIDDEN, files: true }, revision: 1 })
    last().fail(refusal(409, 'conflict'))
    await settle()
    expect(asks.at(-1)!.route).toBe('sharedChats.ofChat')
    last().answer({ share: shared({ revision: 4 }), most: 'write' })
    expect(await hiding).toEqual(['conflict', { share: shared({ revision: 4 }), most: 'write' }])
  })

  test('the last person ends it, and what was left out is left out again the next time', async () => {
    const { store, asks, last, settle } = world()
    const chosen = { ...NOTHING_HIDDEN, steps: ['m1'] }
    store.keepDraft('c', chosen)
    expect([store.draftOf('c'), store.draftOf('other')]).toEqual([chosen, NOTHING_HIDDEN])
    void store.load('c')
    const both = shared({ people: [person('victor'), person('support')], hides: { ...chosen, files: true } })
    last().answer({ share: null, most: 'write' })
    await settle()
    const giving = store.give('c', { to: { userId: 'u-victor' }, can: 'read', until: null, was: null })
    last().answer(both)
    await giving
    const first = store.take('c', both, 'victor')
    expect(last().input).toEqual({ params: { orgId: 'o', sharedChatId: 's', personId: 'victor' } })
    last().answer({ isOver: false })
    await settle()
    // gone at once, and then how it is now
    expect((store.of('c') as { share: SharedChat }).share.people.map(({ id }) => id)).toEqual(['support'])
    expect(last().route).toBe('sharedChats.ofChat')
    last().answer({ share: shared({ people: [person('support')], hides: both.hides, revision: 3 }), most: 'write' })
    await first
    const count = asks.length
    const second = store.take('c', both, 'support')
    last().answer({ isOver: true })
    await second
    expect([store.of('c'), store.draftOf('c'), asks.length]).toEqual([{ share: null, most: 'write' }, both.hides, count + 1])
  })

  test('somebody is taken off while the chat is being read: it is read once more, because that answer is from before (#2493)', async () => {
    const { store, asks, last, settle } = world()
    const both = shared({ people: [person('victor'), person('support')] })
    void store.load('c')
    last().answer({ share: both, most: 'write' })
    await settle()
    void store.load('c')
    const look = last()
    const taken = store.take('c', both, 'victor')
    last().answer({ isOver: false })
    await settle()
    look.answer({ share: both, most: 'write' })
    await settle()
    expect(asks.filter(({ route }) => route === 'sharedChats.ofChat')).toHaveLength(3)
    last().answer({ share: shared({ people: [person('support')], revision: 3 }), most: 'read' })
    await taken
    expect(store.of('c')).toEqual({ share: shared({ people: [person('support')], revision: 3 }), most: 'read' })
  })

  test('it reads while somebody looks: again and again only when it is shared, and when the page comes into sight', async () => {
    jest.useFakeTimers()
    const { store, asks, last, w } = world()
    const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve() }
    const pass = async (ms: number) => { w.now += ms; jest.advanceTimersByTime(ms); await settle() }
    const off = store.watch('c')
    last().answer({ share: null, most: 'write' })
    await settle()
    await pass(READ_MS * 3)
    expect(asks.length).toBe(1)
    w.sight()
    expect(asks.length).toBe(2)
    last().answer({ share: shared(), most: 'write' })
    await settle()
    // two steps between windows in the same moment
    w.sight()
    expect(asks.length).toBe(2)
    await pass(READ_MS)
    expect(asks.length).toBe(3)
    last().answer({ share: shared({ reading: [{ userId: 'u', name: 'Victor', since: '2027-01-07T10:00:00.000Z' }] }), most: 'write' })
    await settle()
    w.isVisible = false
    await pass(READ_MS * 2)
    expect(asks.length).toBe(3)
    w.isVisible = true
    off()
    await pass(READ_MS * 2)
    w.sight()
    expect(asks.length).toBe(3)
  })

  test('what it shows is never older than fifteen seconds, also when it was read between two looks', async () => {
    jest.useFakeTimers()
    const { store, asks, last, w } = world()
    const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve() }
    const pass = async (ms: number) => { w.now += ms; jest.advanceTimersByTime(ms); await settle() }
    const offs = [store.watch('c'), store.watch('c')]
    last().answer({ share: shared(), most: 'write' })
    await settle()
    await pass(6_000)
    w.sight()
    expect(asks.length).toBe(2)
    last().answer({ share: shared(), most: 'write' })
    await settle()
    await pass(READ_MS - 1_000)
    expect(asks.length).toBe(2)
    await pass(1_000)
    expect(asks.length).toBe(3)
    for (const off of offs) off()
  })
})
