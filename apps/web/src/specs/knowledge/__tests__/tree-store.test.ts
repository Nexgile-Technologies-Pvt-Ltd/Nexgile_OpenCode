/** KNW-1: what the tree of a project's knowledge reads, when it reads it again, and what quick moves show. With a server that answers when the test says so. */
import { afterEach, describe, expect, test } from 'bun:test'
import { PlatformApiError, type KnowledgeTreeItem } from '@nexgile/platform-client'
import { levelKey, moveInto, ONLY_YOU, openedToAll, OURS, type NewPlace } from '../tree-model'
import { KnowledgeTreeStore, TREE_GAP_MS } from '../tree-store'

type Asked = { route: string; placeId: string; query: { of?: string; in?: string; cursor?: string }; body: unknown; answer(value: unknown): void; refuse(error: unknown): void }

const file = (id: string, over: Partial<KnowledgeTreeItem> = {}): KnowledgeTreeItem => ({ kind: 'file', fileId: id, folderId: null, documentId: null, name: `${id}.md`, contentType: 'text/markdown', status: 'ready', below: 0, needs: null, connected: false, ...over })
const folder = (id: string, below: number): KnowledgeTreeItem => ({ ...file(id), kind: 'folder', fileId: null, folderId: id, name: id, status: null, contentType: null, below })
const PLACE = { reading: 0, needs: { secret: 0, unread: 0, personal_data: 0, old: 0 } }
const page = (items: KnowledgeTreeItem[], over: object = {}) => ({ items, nextCursor: null, hidden: 0, noPages: null, place: PLACE, ...over })
const TOP = levelKey(OURS, null)
const notFound = () => new PlatformApiError({ status: 404, code: 'not_found', message: 'gone', requestId: 'r' } as never)
const settled = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

/** A server whose answers wait until the test gives them, except those of `standing`. */
function world(standing: Record<string, (asked: Asked) => unknown> = {}) {
  const asked: Asked[] = []
  const client = {
    call: (route: string, { params = {}, query = {}, body }: { params?: { placeId?: string; projectId?: string }; query?: Asked['query']; body?: unknown }) =>
      new Promise((answer, refuse) => {
        const one: Asked = { route: route.replace('specs.knowledge.', ''), placeId: params.placeId ?? params.projectId ?? '', query, body, answer, refuse }
        const known = standing[one.route]
        if (known) return answer(known(one))
        asked.push(one)
      }),
  }
  const store = new KnowledgeTreeStore(client as never, 'org', 'project')
  const names = (key = TOP) => store.snapshot().levels.get(key)?.items.map((one) => one.name)
  /** The next question of this kind that nobody answered yet. */
  const next = (route: string, of?: string) => {
    const at = asked.findIndex((one) => one.route === route && (of === undefined || `${one.query.of ?? ''}/${one.query.in ?? ''}` === of))
    if (at < 0) throw new Error(`nobody asked for ${route} ${of ?? ''}: ${asked.map((one) => one.route).join(', ')}`)
    return asked.splice(at, 1)[0]!
  }
  return { store, asked, names, next }
}
const top: NewPlace = { isPrivate: false, folderId: null }
/** With a person who keeps nothing for themselves, and may not (KNW-3). */
const around = { 'private.get': () => ({ area: null, mayHave: false }), 'project.folders.list': () => ({ folders: [] }), 'project.sources.list': () => ({ sources: [], shared: [], ask: null }) }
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

  test('more files that somebody asks for while the level is read again stay there, however the answers come, and it is read once more', async () => {
    const first = () => page([file('a'), file('b')], { nextCursor: 'n' })
    const more = () => page([file('c')])
    for (const isMoreFirst of [true, false]) {
      const w = world(around)
      stops.push(w.store.subscribe(() => undefined))
      const begun = w.store.refresh()
      w.next('tree.level').answer(first())
      await begun
      // as while files are being read: the level is asked for again and again, and the person goes on
      const again = w.store.refresh()
      const adding = w.store.more(TOP)
      const [ofRefresh, ofMore] = [w.next('tree.level'), w.next('tree.level')]
      expect([ofRefresh.query.cursor, ofMore.query.cursor]).toEqual([undefined, 'n'])
      if (isMoreFirst) ofMore.answer(more())
      else ofRefresh.answer(first())
      await settled()
      expect(w.store.snapshot().levels.get(TOP)).toMatchObject(isMoreFirst ? { state: 'ready', nextCursor: null } : { state: 'more' })
      if (isMoreFirst) ofRefresh.answer(first())
      else ofMore.answer(more())
      await Promise.all([again, adding])
      expect(w.names()).toEqual(['a.md', 'b.md', 'c.md'])
      expect(w.store.snapshot().levels.get(TOP)).toMatchObject({ state: 'ready', nextCursor: null })
      // what is new in the files before them comes with the next reading, which asks for all of them
      await Bun.sleep(TREE_GAP_MS + 50)
      w.next('tree.level').answer(page([file('a')], { nextCursor: 'n' }))
      await settled()
      w.next('tree.level').answer(page([file('c')], { nextCursor: 'm' }))
      await settled()
      w.next('tree.level').answer(page([file('d')]))
      await settled()
      expect(w.names()).toEqual(['a.md', 'c.md', 'd.md'])
    }
  })

  test('more files that somebody asked for before something was moved hold up nothing', async () => {
    const w = world(around)
    const begun = w.store.refresh()
    w.next('tree.level').answer(page([folder('a', 0), file('b')], { nextCursor: 'n' }))
    await begun
    const adding = w.store.more(TOP)
    const ofMore = w.next('tree.level')
    const moving = w.store.move(moveInto(file('b'), top, { folderId: 'a' }))
    await settled()
    w.next('tree.move').answer({ folderId: 'a' })
    await settled()
    w.next('tree.level').answer(page([folder('a', 1)], { nextCursor: 'n' }))
    await moving
    ofMore.answer(page([file('c')]))
    await adding
    expect(w.names()).toEqual(['a'])
    expect(w.store.snapshot().levels.get(TOP)).toMatchObject({ state: 'ready', nextCursor: 'n' })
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

  test('an event that comes while everything is read has it read once more, and the next event is heard too', async () => {
    const w = world(around)
    stops.push(w.store.subscribe(() => {}))
    const first = w.store.refresh()
    w.store.refreshSoon()
    // it is due at once: nothing was read before
    await Bun.sleep(5)
    w.next('tree.level').answer(page([]))
    await settled()
    w.next('tree.level').answer(page([file('one')]))
    await first
    expect([w.names(), w.asked]).toEqual([['one.md'], []])
    // a colleague adds the next one, and nobody touches this page
    w.store.refreshSoon()
    await Bun.sleep(TREE_GAP_MS + 100)
    w.next('tree.level').answer(page([file('one'), file('two')]))
    await settled()
    expect(w.names()).toEqual(['one.md', 'two.md'])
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
    const one = w.store.move(moveInto(file('b'), top, { folderId: 'a' }))
    const two = w.store.move(moveInto(file('c'), top, { folderId: 'a' }))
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
    const moved = w.store.move(moveInto(file('b'), top, { fileId: 'c' }))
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
    const plan = moveInto(file('b'), top, { folderId: 'a' })
    const moved = w.store.move(openedToAll(plan))
    await settled()
    expect(w.next('tree.move').body).toEqual({ item: { fileId: 'b' }, under: { folderId: 'a' }, openToAll: true })
    expect(plan.body).not.toHaveProperty('openToAll')
    void moved
  })

  test('a refused one says why, and the tree shows what the server has', async () => {
    const w = await start()
    const moved = w.store.move(moveInto(file('b'), top, { folderId: 'a' }))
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
    const moved = w.store.move(moveInto(file('b'), top, { folderId: 'a' }))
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

describe('what only the person sees (KNW-3)', () => {
  const PRIVATE = levelKey(ONLY_YOU, null)
  const NEEDS_ONE = { reading: 1, needs: { secret: 0, unread: 1, personal_data: 0, old: 0 } }
  /** A project with one file, and an area with a folder that holds a note. */
  const withArea = (over: Record<string, (asked: Asked) => unknown> = {}) =>
    world({
      ...around,
      'private.get': () => ({ area: { id: 'area' }, mayHave: true }),
      'project.folders.list': ({ placeId }) => ({ folders: placeId === 'area' ? [{ id: 'mine', name: 'My notes', parentId: null }] : [] }),
      'tree.level': ({ placeId, query }) => (placeId === 'area' ? page(query.in ? [file('idea')] : [folder('mine', 1)], { place: NEEDS_ONE }) : page([file('shared')], { place: NEEDS_ONE })),
      ...over,
    })

  test('comes with the first refresh, beside the files of the project, and is asked for at the id of the area', async () => {
    const w = withArea()
    w.store.need('tree', [TOP, PRIVATE, levelKey(ONLY_YOU, 'mine')])
    await w.store.refresh()
    const { state, area, place } = w.store.snapshot()
    expect(state).toBe('ready')
    expect(area).toMatchObject({ id: 'area', folders: [{ id: 'mine' }] })
    expect([w.names(), w.names(PRIVATE), w.names(levelKey(ONLY_YOU, 'mine'))]).toEqual([['shared.md'], ['mine'], ['idea.md']])
    // what needs somebody is counted in both
    expect(place).toEqual({ reading: 2, needs: { secret: 0, unread: 2, personal_data: 0, old: 0 } })
  })

  test('is not there for who keeps nothing yet, and nothing is asked for in its place', async () => {
    const seen: string[] = []
    const w = world({ ...around, 'private.get': () => ({ area: null, mayHave: true }), 'tree.level': ({ placeId }) => (seen.push(placeId), page([file('shared')])) })
    w.store.need('page', [levelKey(ONLY_YOU, 'mine')])
    await w.store.refresh()
    expect(w.store.snapshot().area).toEqual({ id: null, folders: [] })
    expect([w.names(PRIVATE), w.names(levelKey(ONLY_YOU, 'mine'))]).toEqual([undefined, undefined])
    expect(seen).toEqual(['project'])
  })

  test('stays unknown to who may not keep anything', async () => {
    const w = world({ ...around, 'tree.level': () => page([file('shared')]) })
    await w.store.refresh()
    expect(w.store.snapshot().area).toBeNull()
  })

  test('is asked for again at once when the person may do something else in the project, such as when its system is opened again', async () => {
    let asked = 0
    let mayHave = false
    const w = world({ ...around, 'private.get': () => (asked++, { area: null, mayHave }), 'tree.level': () => page([file('shared')]) })
    await w.store.refresh()
    mayHave = true
    await w.store.refresh()
    expect([asked, w.store.snapshot().area]).toEqual([1, null])
    w.store.askAreaAgain()
    await w.store.refresh()
    expect([asked, w.store.snapshot().area]).toEqual([2, { id: null, folders: [] }])
  })

  test('begins with the first thing that is kept, once, and is read from then on', async () => {
    let opened = 0
    const w = withArea({ 'private.get': () => ({ area: null, mayHave: true }), 'private.open': () => (opened++, { area: { id: 'area' } }) })
    await w.store.refresh()
    expect(w.names(PRIVATE)).toBeUndefined()
    expect(await w.store.openArea()).toBe('area')
    expect(await w.store.openArea()).toBe('area')
    expect(opened).toBe(1)
    await w.store.refresh()
    expect([w.names(PRIVATE), w.store.snapshot().area?.folders.map(({ id }) => id)]).toEqual([['mine'], ['mine']])
  })

  test('an area that is made while everything is read again is not forgotten', async () => {
    const w = world({ ...around, 'private.get': () => ({ area: null, mayHave: true }) })
    const first = w.store.refresh()
    await settled()
    w.store.takeArea('area')
    w.next('tree.level', TOP).answer(page([file('shared')]))
    await settled()
    // its files are asked for as soon as the first answer is there
    w.next('tree.level', TOP).answer(page([file('idea')]))
    await first
    await settled()
    expect(w.store.snapshot().area?.id).toBe('area')
    expect([w.names(), w.names(PRIVATE)]).toEqual([['shared.md'], ['idea.md']])
  })

  test('that cannot be read says so, and the files of the project stand there all the same', async () => {
    let isDown = true
    const w = withArea({
      'tree.level': ({ placeId }) => {
        if (placeId === 'area' && isDown) return Promise.reject(new Error('down'))
        return page([file(placeId === 'area' ? 'idea' : 'shared')])
      },
    })
    await w.store.refresh()
    expect([w.store.snapshot().state, w.names(), w.store.snapshot().levels.get(PRIVATE)?.state]).toEqual(['ready', ['shared.md'], 'failed'])
    isDown = false
    await w.store.more(PRIVATE)
    expect(w.names(PRIVATE)).toEqual(['idea.md'])
  })

  test('is moved among itself, at the id of the area', async () => {
    const moves: [string, unknown][] = []
    const w = withArea({ 'tree.move': ({ placeId, body }) => (moves.push([placeId, body]), {}) })
    w.store.need('tree', [TOP, PRIVATE, levelKey(ONLY_YOU, 'mine')])
    await w.store.refresh()
    await w.store.move(moveInto(file('idea'), { isPrivate: true, folderId: 'mine' }, null))
    await w.store.move(moveInto(file('shared'), top, null))
    expect(moves).toEqual([['area', { item: { fileId: 'idea' }, under: null }], ['project', { item: { fileId: 'shared' }, under: null }]])
  })
})
