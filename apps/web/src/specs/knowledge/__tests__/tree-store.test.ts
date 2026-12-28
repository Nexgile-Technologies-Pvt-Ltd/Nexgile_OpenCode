/** KNW-1: what the tree of a project's knowledge reads, when it reads it again, and what quick moves show. With a server that answers when the test says so. */
import { afterEach, describe, expect, test } from 'bun:test'
import { PlatformApiError, type KnowledgeTreeItem } from '@nexgile/platform-client'
import { levelKey, MINE, moveInto, openedToAll, OURS } from '../tree-model'
import { JoinedTree, KnowledgeTreeStore, TREE_GAP_MS } from '../tree-store'

type Asked = { route: string; query: { of?: string; in?: string; cursor?: string }; body: unknown; answer(value: unknown): void; refuse(error: unknown): void }

const file = (id: string, over: Partial<KnowledgeTreeItem> = {}): KnowledgeTreeItem => ({ kind: 'file', fileId: id, folderId: null, documentId: null, name: `${id}.md`, contentType: 'text/markdown', status: 'ready', below: 0, needs: null, connected: false, ...over })
const folder = (id: string, below: number): KnowledgeTreeItem => ({ ...file(id), kind: 'folder', fileId: null, folderId: id, name: id, status: null, contentType: null, below })
const PLACE = { reading: 0, needs: { secret: 0, unread: 0, personal_data: 0, old: 0 } }
const page = (items: KnowledgeTreeItem[], over: object = {}) => ({ items, nextCursor: null, hidden: 0, noPages: null, place: PLACE, ...over })
const TOP = levelKey(OURS, null)
const TOP_SPOT = { of: OURS, folderId: null } as const
const notFound = () => new PlatformApiError({ status: 404, code: 'not_found', message: 'gone', requestId: 'r' } as never)
const settled = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

/** A server whose answers wait until the test gives them, except those of `standing`. */
function world(standing: Record<string, (asked: Asked) => unknown> = {}, of: typeof OURS | typeof MINE = OURS) {
  const asked: Asked[] = []
  const client = {
    call: (route: string, { query = {}, body }: { query?: Asked['query']; body?: unknown }) =>
      new Promise((answer, refuse) => {
        const one: Asked = { route: route.replace('specs.knowledge.', ''), query, body, answer, refuse }
        const known = standing[one.route]
        if (known) return answer(known(one))
        asked.push(one)
      }),
  }
  const store = new KnowledgeTreeStore(client as never, 'org', of === MINE ? 'area' : 'project', of)
  const names = (key = TOP) => store.snapshot().levels.get(key)?.items.map((one) => one.name)
  /** The next question of this kind that nobody answered yet. */
  const next = (route: string, of?: string) => {
    const at = asked.findIndex((one) => one.route === route && (of === undefined || `${one.query.of ?? ''}/${one.query.in ?? ''}` === of))
    if (at < 0) throw new Error(`nobody asked for ${route} ${of ?? ''}: ${asked.map((one) => one.route).join(', ')}`)
    return asked.splice(at, 1)[0]!
  }
  return { store, asked, names, next }
}
const around = { 'project.folders.list': () => ({ folders: [] }), 'project.sources.list': () => ({ sources: [], shared: [], ask: null }) }
const stops: (() => void)[] = []
afterEach(() => stops.splice(0).forEach((stop) => stop()))

describe('reading', () => {
  test('everything that shows comes at once, a level at a time, and what nobody shows is forgotten', async () => {
    const w = world(around)
    w.store.need('tree', [TOP, 'ours/a'])
    const first = w.store.refresh()
    // the levels of a page that begins come with its refresh, and not once more
    expect(w.asked.map((one) => `${one.query.of}/${one.query.in ?? ''}`)).toEqual([TOP, 'ours/a'])
    w.next('tree.level', TOP).answer(page([folder('a', 1)]))
    await settled()
    expect(w.store.snapshot().state).toBe('loading')
    for (const one of w.asked.splice(0)) one.answer(page([file('in-a')]))
    await first
    expect(w.store.snapshot().state).toBe('ready')
    expect([w.names(), w.names('ours/a')]).toEqual([['a'], ['in-a.md']])
    w.store.need('tree', [TOP])
    const again = w.store.refresh()
    w.next('tree.level', TOP).answer(page([folder('a', 1), file('b')]))
    await again
    expect(w.asked).toEqual([])
    expect([w.names(), w.names('ours/a')]).toEqual([['a', 'b.md'], undefined])
  })

  test('a row that is opened reads its level, once, and more of it after those', async () => {
    const w = world({ ...around, 'tree.level': ({ query }) => (query.in ? page([file(query.cursor ? 'two' : 'one')], { nextCursor: query.cursor ? null : 'next' }) : page([folder('a', 2)])) })
    await w.store.refresh()
    w.store.need('tree', [TOP, 'ours/a'])
    w.store.need('page', ['ours/a'])
    await settled()
    expect(w.names('ours/a')).toEqual(['one.md'])
    await w.store.more('ours/a')
    expect(w.names('ours/a')).toEqual(['one.md', 'two.md'])
    expect(w.store.snapshot().levels.get('ours/a')).toMatchObject({ state: 'ready', nextCursor: null })
  })

  test('a refresh brings as many as were there, so that nothing on the screen jumps', async () => {
    let round = 0
    const w = world({ ...around, 'tree.level': ({ query }) => (query.cursor ? page([file(`c${round}`)]) : page([file('a'), file('b')], { nextCursor: 'n' })) })
    await w.store.refresh()
    await w.store.more(TOP)
    expect(w.names()).toEqual(['a.md', 'b.md', 'c0.md'])
    round = 1
    await w.store.refresh()
    expect(w.names()).toEqual(['a.md', 'b.md', 'c1.md'])
  })

  test('what somebody moves while a level is read page by page stands there once', async () => {
    const w = world({ ...around, 'tree.level': ({ query }) => (query.cursor ? page([file('b'), file('c')]) : page([file('a'), file('b')], { nextCursor: 'n' })) })
    await w.store.refresh()
    await w.store.more(TOP)
    expect(w.names()).toEqual(['a.md', 'b.md', 'c.md'])
    await w.store.refresh()
    expect(w.names()).toEqual(['a.md', 'b.md', 'c.md'])
  })

  test('how many are only for others comes with the level, newest first, and none with one that could not be read', async () => {
    let hidden = 2
    const w = world({ ...around, 'tree.level': ({ query }) => page([file(query.cursor ?? 'a')], { hidden, nextCursor: query.cursor ? null : 'b' }) })
    await w.store.refresh()
    expect(w.store.snapshot().levels.get(TOP)!.hidden).toBe(2)
    hidden = 1
    await w.store.more(TOP)
    expect(w.store.snapshot().levels.get(TOP)).toMatchObject({ hidden: 1, items: [{ fileId: 'a' }, { fileId: 'b' }] })
    const failing = world(around)
    const first = failing.store.refresh()
    failing.next('tree.level').answer(page([folder('a', 1)]))
    await first
    failing.store.need('tree', [TOP, 'ours/a'])
    failing.next('tree.level', 'ours/a').refuse(new Error('offline'))
    await settled()
    expect(failing.store.snapshot().levels.get('ours/a')).toEqual({ items: [], nextCursor: null, hidden: 0, noPages: null, state: 'failed' })
  })

  test('a folder that is gone says so and reads above it; what only failed stays as it was', async () => {
    const w = world(around)
    stops.push(w.store.subscribe(() => undefined))
    w.store.need('tree', [TOP])
    const first = w.store.refresh()
    w.next('tree.level').answer(page([folder('a', 1)]))
    await first
    w.store.need('tree', [TOP, 'ours/a', 'ours/b'])
    w.next('tree.level', 'ours/a').refuse(notFound())
    w.next('tree.level', 'ours/b').refuse(new Error('offline'))
    await settled()
    expect(w.store.snapshot().levels.get('ours/a')!.state).toBe('gone')
    expect(w.store.snapshot().levels.get('ours/b')!.state).toBe('failed')
    const again = w.store.refresh()
    for (const one of w.asked.splice(0)) one.refuse(new Error('offline'))
    await again
    expect(w.store.snapshot().state).toBe('ready')
    expect(w.names()).toEqual(['a'])
  })

  test('nobody asks for a folder that was deleted here', async () => {
    const w = world({ ...around, 'tree.level': ({ query }) => page(query.in ? [] : [folder('a', 0), folder('b', 0)]) })
    w.store.need('tree', [TOP, '/a', '/b'])
    w.store.need('page', ['/a'])
    await w.store.refresh()
    const later = world(around)
    later.store.need('tree', [TOP, '/a', '/b'])
    later.store.need('page', ['/a'])
    later.store.forget('a')
    void later.store.refresh()
    expect(later.asked.map((one) => one.query.in)).toEqual([undefined, 'b'])
    w.store.forget('a')
    await w.store.refresh()
    expect([...w.store.snapshot().levels.keys()]).toEqual([TOP, '/b'])
  })

  test('with nothing there yet a failure is told', async () => {
    const w = world(around)
    const first = w.store.refresh()
    w.next('tree.level').refuse(new Error('offline'))
    await first
    expect(w.store.snapshot()).toMatchObject({ state: 'failed', error: new Error('offline') })
  })

  test('events make one refresh, and not more than one in two seconds', async () => {
    let reads = 0
    const w = world({ ...around, 'tree.level': () => (reads++, page([])) })
    // nobody looks: nothing is read
    w.store.refreshSoon()
    await Bun.sleep(5)
    expect(reads).toBe(0)
    stops.push(w.store.subscribe(() => undefined))
    await w.store.refresh()
    for (let i = 0; i < 50; i++) w.store.refreshSoon()
    await Bun.sleep(50)
    expect(reads).toBe(1)
    await Bun.sleep(TREE_GAP_MS)
    expect(reads).toBe(2)
  })

  test('while files are read only their levels are asked for', async () => {
    const reads: string[] = []
    const w = world({ ...around, 'tree.level': ({ query }) => (reads.push(query.in ?? 'top'), query.in === 'a' ? page([file('x', { status: 'processing' })]) : query.in ? page([file('y')]) : page([folder('a', 1), folder('b', 1)])) })
    w.store.need('tree', [TOP, 'ours/a', 'ours/b'])
    await w.store.refresh()
    reads.length = 0
    await w.store.refreshWaiting()
    expect(reads.sort()).toEqual(['a', 'top'])
  })
})

describe('moves', () => {
  const start = async () => {
    const w = world(around)
    w.store.need('tree', [TOP, 'ours/a'])
    const first = w.store.refresh()
    w.next('tree.level', TOP).answer(page([folder('a', 1), file('b'), file('c')]))
    await settled()
    for (const one of w.asked.splice(0)) one.answer(page([file('in-a')]))
    await first
    return w
  }
  const both = (w: Awaited<ReturnType<typeof start>>) => [w.names(), w.names('ours/a')]

  test('show at once and are sent one after the other; everything is read again when the last is done', async () => {
    const w = await start()
    const one = w.store.move(moveInto(file('b'), TOP_SPOT, { folderId: 'a' }))
    const two = w.store.move(moveInto(file('c'), TOP_SPOT, { folderId: 'a' }))
    expect(both(w)).toEqual([['a'], ['in-a.md', 'b.md', 'c.md']])
    expect(w.store.snapshot().levels.get(TOP)!.items[0]!.below).toBe(3)
    await settled()
    expect(w.asked.map((ask) => ask.body)).toEqual([{ item: { fileId: 'b' }, under: { folderId: 'a' } }])
    w.next('tree.move').answer({ folderId: 'a' })
    expect(await one).toEqual({ folderId: 'a' })
    expect(w.asked.map((ask) => ask.body)).toEqual([{ item: { fileId: 'c' }, under: { folderId: 'a' } }])
    w.next('tree.move').answer({ folderId: 'a' })
    await settled()
    w.next('tree.level', TOP).answer(page([folder('a', 3)]))
    w.next('tree.level', 'ours/a').answer(page([file('b'), file('c'), file('in-a')]))
    expect(await two).toEqual({ folderId: 'a' })
    expect(both(w)).toEqual([['a'], ['b.md', 'c.md', 'in-a.md']])
  })

  test('below a page that holds nothing yet: it leaves its level at once, and the answer names the folder that the page has now', async () => {
    const w = await start()
    const moved = w.store.move(moveInto(file('b'), TOP_SPOT, { fileId: 'c' }))
    expect(both(w)).toEqual([['a', 'c.md'], ['in-a.md']])
    await settled()
    const ask = w.next('tree.move')
    expect(ask.body).toEqual({ item: { fileId: 'b' }, under: { fileId: 'c' } })
    ask.answer({ folderId: 'new' })
    await settled()
    w.next('tree.level', TOP).answer(page([folder('a', 1), { ...file('c'), kind: 'page', folderId: 'new', below: 1 }]))
    w.next('tree.level', 'ours/a').answer(page([file('in-a')]))
    expect(await moved).toEqual({ folderId: 'new' })
  })

  test('said again with the word that others may open it', async () => {
    const w = await start()
    const plan = moveInto(file('b'), TOP_SPOT, { folderId: 'a' })
    const moved = w.store.move(openedToAll(plan))
    await settled()
    expect(w.next('tree.move').body).toEqual({ item: { fileId: 'b' }, under: { folderId: 'a' }, openToAll: true })
    expect(plan.body).not.toHaveProperty('openToAll')
    void moved
  })

  test('a refused one says why, and the tree shows what the server has', async () => {
    const w = await start()
    const moved = w.store.move(moveInto(file('b'), TOP_SPOT, { folderId: 'a' }))
    await settled()
    const error = new Error('taken')
    w.next('tree.move').refuse(error)
    await settled()
    w.next('tree.level', TOP).answer(page([folder('a', 1), file('b'), file('c')]))
    w.next('tree.level', 'ours/a').answer(page([file('in-a')]))
    expect(await moved).toEqual({ refused: error })
    expect(both(w)).toEqual([['a', 'b.md', 'c.md'], ['in-a.md']])
  })

  test('what was asked for before a move, or while one is on its way, never brings the old order back', async () => {
    const w = await start()
    const before = w.store.refresh()
    const moved = w.store.move(moveInto(file('b'), TOP_SPOT, { folderId: 'a' }))
    const old = () => {
      w.next('tree.level', TOP).answer(page([folder('a', 1), file('b'), file('c')]))
      w.next('tree.level', 'ours/a').answer(page([file('in-a')]))
    }
    old()
    await before
    expect(both(w)).toEqual([['a', 'c.md'], ['in-a.md', 'b.md']])
    // an event of somebody else, answered before the server has the move
    const between = w.store.refresh()
    old()
    await between
    expect(both(w)).toEqual([['a', 'c.md'], ['in-a.md', 'b.md']])
    w.next('tree.move').answer({ folderId: 'a' })
    await settled()
    w.next('tree.level', TOP).answer(page([folder('a', 2), file('c')]))
    w.next('tree.level', 'ours/a').answer(page([file('in-a'), file('b')]))
    await moved
    expect(both(w)).toEqual([['a', 'c.md'], ['in-a.md', 'b.md']])
  })
})

describe('what the person keeps for themselves (KNW-3)', () => {
  const MINE_TOP = levelKey(MINE, null)
  test('is another place for the server: its levels are asked for as ours there, its sources never', async () => {
    const w = world(around, MINE)
    w.store.need('tree', [MINE_TOP, 'mine/a'])
    const read = w.store.refresh()
    // nothing was asked for that has no answer here: the folders have one, and the sources are not asked for
    expect(w.asked.map(({ route, query }) => [route, query])).toEqual([['tree.level', { of: 'ours' }], ['tree.level', { of: 'ours', in: 'a' }]])
    w.next('tree.level', 'ours/').answer(page([folder('a', 1)]))
    w.next('tree.level', 'ours/a').answer(page([file('secret')]))
    await read
    expect(w.store.snapshot().state).toBe('ready')
    expect(w.store.snapshot().sources).toBeNull()
    expect([w.names(MINE_TOP), w.names('mine/a')]).toEqual([['a'], ['secret.md']])
  })
  test('one tree of both: each level, move and page of files goes to the place it is in', async () => {
    const ours = world(around)
    const mine = world(around, MINE)
    const both = new JoinedTree(ours.store, mine.store)
    both.need('tree', [TOP, 'sp/', MINE_TOP, 'mine/a'])
    const read = both.refresh()
    expect(ours.asked.map((one) => `${one.query.of}/${one.query.in ?? ''}`)).toEqual([TOP, 'sp/'])
    expect(mine.asked.map((one) => `${one.query.of}/${one.query.in ?? ''}`)).toEqual([TOP, 'ours/a'])
    for (const one of [...ours.asked.splice(0), ...mine.asked.splice(0)]) one.answer(page([file('b')], { nextCursor: 'n' }))
    await read
    void both.more('mine/a')
    expect([ours.asked, mine.asked.splice(0).map(({ query }) => query)]).toEqual([[], [{ of: 'ours', in: 'a', cursor: 'n' }]])
    void both.move(moveInto(file('b'), { of: MINE, folderId: 'a' }, null))
    await settled()
    expect(ours.asked).toEqual([])
    expect(mine.next('tree.move').body).toEqual({ item: { fileId: 'b' }, under: null })
    expect(mine.names('mine/a')).toEqual([])
    expect(ours.names()).toEqual(['b.md'])
  })
  test('without such a place everything is ours, and a deleted folder is forgotten where it was', async () => {
    const ours = world(around)
    const mine = world(around, MINE)
    const alone = new JoinedTree(ours.store, null)
    alone.need('tree', [TOP])
    const read = alone.refresh()
    ours.next('tree.level', TOP).answer(page([]))
    await read
    expect(mine.asked).toEqual([])
    const both = new JoinedTree(ours.store, mine.store)
    both.need('page', ['mine/a', 'a/'])
    both.forget({ of: MINE, folderId: 'a' })
    void both.refresh()
    expect(mine.asked.map((one) => `${one.query.of}/${one.query.in ?? ''}`)).toEqual([TOP])
  })
})
