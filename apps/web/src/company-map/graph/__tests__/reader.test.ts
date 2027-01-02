/** How the page keeps the graph up to date (GRF-5): only what somebody has changed is read, nothing older comes over something newer, and nothing that changed is lost. */
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { type GraphEntry, graphKey, namedIn, shortOf } from '@nexgile/agent-ontology/graph'
import { MapReader } from '../reader'
import type { GraphSource, MapAnswer, MapParts, MapView, Places } from '../source'

const visible = { state: 'visible', hear: new Set<() => void>() }
const before = globalThis.document
beforeEach(() => {
  visible.state = 'visible'
  visible.hear.clear()
  Object.assign(globalThis, { document: { get visibilityState() { return visible.state }, addEventListener: (_: string, on: () => void) => visible.hear.add(on), removeEventListener: (_: string, on: () => void) => visible.hear.delete(on) } })
})
afterEach(() => { Object.assign(globalThis, { document: before }); expect(visible.hear.size).toBe(0) })

const object = (id: string, more: Partial<GraphEntry> = {}): GraphEntry => ({ kind: 'object', id, title: id, state: 'approved', sources: ['erp'], fields: [{ name: 'id', title: 'Id' }], ...more })
const NOWHERE: Record<MapView, Places> = { none: new Map(), source: new Map(), area: new Map(), owner: new Map() }
const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))

/** A map on a server, with a line that can be slow or broken. */
function world(entries: GraphEntry[], { isShort = false, hasParts = true } = {}) {
  const on = { entries, places: { ...NOWHERE }, asked: [] as string[], gate: Promise.resolve() as Promise<unknown>, isDown: false, tell: (_key: string | null): void => undefined, isHeard: false, more: false, isDeaf: false }
  const answer = async <T,>(name: string, asked: AbortSignal | null, of: () => T): Promise<T> => {
    on.asked.push(name)
    const signal = on.isDeaf ? null : asked
    const said = of()
    await Promise.race([on.gate, ...(signal ? [new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason)))] : [])])
    await wait(1)
    if (signal?.aborted) throw signal.reason
    if (on.isDown) throw new Error('down')
    return said
  }
  const sorted = (): GraphEntry[] => [...on.entries].sort((a, b) => (graphKey(a) < graphKey(b) ? -1 : 1))
  const source: GraphSource = {
    read: (signal) => answer('all', signal, (): MapAnswer => ({ entries: isShort ? sorted().map(shortOf) : sorted().map((entry) => ({ ...entry })), places: { ...on.places }, mayWrite: true, ...(isShort && { isShort }) })),
    ...(hasParts && { parts: (keys: readonly string[], isNear: boolean, signal: AbortSignal) => answer(`${keys.join(' ')}${isNear ? ' +' : ''}`, signal, (): MapParts => ({
      entries: sorted().filter((entry) => keys.includes(graphKey(entry)) || (isNear && namedIn(entry).some((key) => keys.includes(key)))), places: Object.fromEntries(Object.entries(on.places).map(([view, all]) => [view, new Map([...all].filter(([key]) => keys.includes(key)))])) as unknown as Record<MapView, Places>, names: {}, ...(on.more && { isMore: true }),
    })) }),
    async keep(view, places) {
      await answer(`keep ${view}`, null, () => undefined)
      on.places = { ...on.places, [view]: new Map([...on.places[view], ...places]) }
    },
    hear: (tell) => { on.tell = tell; on.isHeard = true; return () => { on.isHeard = false } },
  }
  const reader = new MapReader(source)
  const stop = reader.start()
  const put = (entry: GraphEntry): void => { on.entries = [...on.entries.filter((one) => graphKey(one) !== graphKey(entry)), entry]; on.tell(graphKey(entry)) }
  const titles = (): string[] => reader.now().answer?.entries.map(({ title }) => title) ?? []
  const quiet = async (): Promise<void> => { do await wait(20); while (reader.now().isReading) }
  return { on, reader, stop, put, titles, quiet }
}

test('what somebody else changes is read alone, and is there in less than half a second', async () => {
  const w = world([object('a'), object('b'), object('c')])
  await w.quiet()
  const [a] = w.reader.now().answer!.entries
  w.put(object('b', { title: 'Bees' }))
  w.put(object('c', { title: 'Cees' }))
  await wait(450)
  expect([w.titles(), w.on.asked]).toEqual([['a', 'Bees', 'Cees'], ['all', 'object/b object/c']])
  expect(w.reader.now().answer!.entries[0]).toBe(a!)
  w.stop()
  expect(w.on.isHeard).toBe(false)
})

test('what is gone is out, what is new comes with what named it, and what stands somewhere because of it is read too', async () => {
  const w = world([object('a', { sources: ['erp'] }), { kind: 'number', id: 'n', title: 'n', state: 'draft', sources: ['erp'], about: ['object/a'] }])
  await w.quiet()
  w.on.entries = [{ kind: 'number', id: 'n', title: 'n', state: 'draft', sources: [] }]
  w.on.tell('object/a')
  await wait(450)
  expect([w.reader.now().answer!.entries, w.on.asked.slice(1)]).toEqual([w.on.entries, ['object/a', 'number/n']])
  w.on.entries = [object('a'), { kind: 'number', id: 'n', title: 'n', state: 'draft', sources: ['erp'], about: ['object/a'] }]
  w.on.tell('object/a')
  await wait(450)
  expect([w.reader.now().answer!.entries.map(({ id, sources }) => [id, ...sources]), w.on.asked.slice(3)]).toEqual([[['n', 'erp'], ['a', 'erp']], ['object/a +']])
  w.stop()
})

test('everything is read when nobody knows what changed, when very much did, and when more names it than one answer holds', async () => {
  const w = world(Array.from({ length: 130 }, (_, n) => object(`o${n}`)))
  await w.quiet()
  for (let n = 0; n < 130; n++) w.on.tell(`object/o${n}`)
  await wait(400)
  expect(w.on.asked).toEqual(['all', 'all'])
  w.on.more = true
  w.on.tell('object/new')
  await wait(450)
  expect(w.on.asked.slice(2)).toEqual(['object/new +', 'all'])
  w.stop()
  const old = world([object('a')], { hasParts: false })
  await old.quiet()
  old.put(object('a', { title: 'A' }))
  await wait(3_200)
  expect([old.titles(), old.on.asked]).toEqual([['A'], ['all', 'all']])
  old.stop()
}, 10_000)

test('a change that comes while something is read is not lost, and no older answer comes over it', async () => {
  const w = world([object('a')])
  await w.quiet()
  let open = (): void => undefined
  w.on.gate = new Promise<void>((done) => { open = done })
  w.put(object('a', { title: 'two' }))
  await wait(350)
  w.put(object('a', { title: 'three' }))
  const saved = w.reader.again()
  w.on.gate = Promise.resolve()
  await saved
  expect(w.titles()).toEqual(['three'])
  open()
  await wait(400)
  expect(w.titles()).toEqual(['three'])
  w.stop()
})

test('an answer that was there already when it was called off is not taken either', async () => {
  const w = world([object('a')])
  await w.quiet()
  const seen: string[] = []
  w.reader.subscribe(() => seen.push(w.titles().join()))
  let open = (): void => undefined
  Object.assign(w.on, { gate: new Promise<void>((done) => { open = done }), isDeaf: true, entries: [object('a', { title: 'two' })] })
  const first = w.reader.again()
  await wait(5)
  w.on.entries = [object('a', { title: 'three' })]
  const second = w.reader.again()
  open()
  await Promise.all([first, second])
  expect([w.titles(), seen.includes('two')]).toEqual([['three'], false])
  w.stop()
})

test('whoever has saved something waits until the picture has it, and only that is read', async () => {
  const w = world([object('a'), object('b')])
  await w.quiet()
  w.on.entries = [object('a', { title: 'saved' }), object('b')]
  await w.reader.again(['object/a'])
  expect([w.titles(), w.on.asked]).toEqual([['saved', 'b'], ['all', 'object/a']])
  await w.reader.again([])
  expect(w.on.asked.length).toBe(3)
  w.stop()
})

test('a line that breaks loses nothing: the picture stays, says that it is old, and everything is read afterwards', async () => {
  const w = world([object('a')])
  await w.quiet()
  w.on.isDown = true
  w.put(object('a', { title: 'later' }))
  await wait(450)
  expect([w.titles(), (w.reader.now().error as Error).message, w.reader.now().isReading]).toEqual([['a'], 'down', false])
  w.on.isDown = false
  await w.reader.again()
  expect([w.titles(), w.reader.now().error]).toEqual([['later'], null])
  w.stop()
})

test('a box that somebody moves while the map is read stays where they have put it', async () => {
  const w = world([object('a')])
  await w.quiet()
  let open = (): void => undefined
  w.on.gate = new Promise<void>((done) => { open = done })
  const read = w.reader.again()
  const keep = w.reader.keep('none', new Map([['object/a', { x: 64, y: 32 }]]))
  w.on.entries = [object('a', { title: 'b' })]
  expect(w.reader.now().answer!.places.none.get('object/a')).toEqual({ x: 64, y: 32 })
  open()
  expect(await keep).toBe(true)
  await read
  expect(w.reader.now().answer!.places.none.get('object/a')).toEqual({ x: 64, y: 32 })
  // from then on the place of whoever comes last counts
  w.on.places = { ...NOWHERE, none: new Map([['object/a', { x: 1, y: 1 }]]) }
  await w.reader.again()
  expect(w.reader.now().answer!.places.none.get('object/a')).toEqual({ x: 1, y: 1 })
  w.on.isDown = true
  expect(await w.reader.keep('none', new Map([['object/a', { x: 9, y: 9 }]]))).toBe(false)
  w.stop()
})

test('of a large map what is in a box comes when somebody looks at it, once, and new when it has changed', async () => {
  const w = world([object('a'), object('b'), object('c')], { isShort: true })
  await w.quiet()
  expect(w.reader.now().answer!.entries[0]).toMatchObject({ fieldCount: 1 })
  expect(w.reader.now().answer!.entries[0]!.fields).toBeUndefined()
  w.reader.look(['object/a', 'object/b'])
  w.reader.look(['object/a'])
  await wait(20)
  w.reader.look(['object/a', 'object/b'])
  await wait(20)
  expect([w.on.asked, [...w.reader.now().details.keys()], w.reader.now().details.get('object/a')!.fields!.length]).toEqual([['all', 'object/a object/b'], ['object/a', 'object/b'], 1])
  const { answer } = w.reader.now()
  w.put(object('a', { fields: [{ name: 'id', title: 'Id' }, { name: 'day', title: 'Day' }] }))
  await wait(450)
  expect(w.reader.now().details.get('object/a')!.fields!.length).toBe(2)
  expect(w.reader.now().answer!.entries[1]).toBe(answer!.entries[1]!)
  // everything again: what may be old is asked for again when it is looked at, and what is gone is not kept
  w.on.entries = [object('a', { title: 'x' })]
  await w.reader.again()
  expect([...w.reader.now().details.keys()]).toEqual(['object/a'])
  w.reader.look(['object/a'])
  await wait(20)
  expect(w.reader.now().details.get('object/a')!.title).toBe('x')
  w.stop()
})

test('a page that nobody looks at reads nothing by itself, and reads when somebody comes back', async () => {
  const w = world([object('a')])
  await w.quiet()
  const now = Date.now
  try {
    visible.state = 'hidden'
    Date.now = () => now() + 7_200_000
    for (const hear of visible.hear) hear()
    await w.quiet()
    expect(w.on.asked.length).toBe(1)
    visible.state = 'visible'
    for (const hear of visible.hear) hear()
    await w.quiet()
    expect(w.on.asked.length).toBe(2)
  } finally {
    Date.now = now
    w.stop()
  }
})
