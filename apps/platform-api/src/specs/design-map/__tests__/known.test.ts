/**
 * MAP-3: what is known of a box: its state and its differences, the worst of what a part and its pieces have, the work on it, its
 * criteria, and what became of it since a release. The rows come from around.ts, which design-map-known.integration.ts tests.
 */
import { describe, expect, test } from 'bun:test'
import { DesignMap, type DesignMapBox, type DesignMapState } from '@nexgile/platform-client'
import { buildMap, levelOf, type MapInput } from '../build.ts'
import { knownOf, NOTHING_AROUND, type AroundDifference, type AroundRelease, type AroundWork, type MapAround } from '../known.ts'
import { documentId, inputOf } from './shop.ts'
import { SHOP, type ShopDocument } from './shop-documents.ts'

/** A level of the map; the suggestions that wait are read beside it. */
const Level = DesignMap.omit({ waiting: true })
type Level = Omit<DesignMap, 'waiting'>

const [CHECKOUT, CLEARING, WEB, GATEWAY, OVERVIEW] = ['checkout-service', 'clearing-job', 'web-shop', 'payment-gateway', 'whole-system'].map(documentId) as [string, string, string, string, string]
const FEATURE = '00000000-0000-7000-8000-000000000900'
/** The shop with the design of a feature that names the clearing job and, with `#`, the merge of baskets. */
const withFeature = (input: MapInput = inputOf(SHOP)): MapInput => ({
  ...input,
  documents: [...input.documents, { id: FEATURE, title: 'Design', scope: null, name: null, spec: 'saved-basket', feature: 'Saved basket', createdAt: new Date(), facts: { line: null, relations: [], parts: [] }, status: null, date: null, repository: null }],
  links: [
    ...input.links,
    { documentId: FEATURE, href: '../../steering/design-clearing-job.md', targetDocumentId: CLEARING, component: null, code: null },
    { documentId: FEATURE, href: 'https://app.example.test/o/acme-dev/specs/SHOP/design/components/BasketMerge', targetDocumentId: null, component: 'basketmerge', code: null },
  ],
})

interface Asked {
  input?: MapInput
  level?: string
}
const answer = (around: Partial<MapAround>, { input = inputOf(SHOP), level = 'system' }: Asked = {}): Level => {
  const map = buildMap(input)
  return Level.parse(levelOf(map, level, knownOf(map, { ...NOTHING_AROUND, ...around })))
}
const box = (map: Level, name: string): DesignMapBox => map.boxes.find((b) => b.name === name)!
const states = (map: Level, ...names: string[]) => names.map((n) => [box(map, n).state, box(map, n).differences])
const difference = (number: number, ...places: AroundDifference['places'][number][]): AroundDifference => ({ number, state: 'waits', isMine: false, itemId: null, places })
const inDocument = (documentId: string, heading: string | null = null) => ({ documentId, heading })
const inCode = (path: string, repository: string | null = null) => ({ repository, path })

describe('the differences of a box', () => {
  test('a difference in a piece is one of the piece, of its part and of the system', () => {
    const around = { differences: [difference(4, inDocument(CLEARING, 'Clearing job'), inCode('services/checkout/src/clearing.ts'))] }
    const system = answer(around)
    expect(states(system, 'Clearing job', 'Checkout service', 'Web shop', 'Payment gateway')).toEqual([['differs', 1], ['differs', 1], ['matches', 0], ['matches', 0]])
    expect(system.differences).toEqual([{ number: 4, state: 'waits', isMine: false, boxes: [CLEARING] }])
    expect(answer(around, { level: CHECKOUT }).differences).toHaveLength(1)
    expect(answer(around, { level: GATEWAY }).differences).toEqual([])
  })
  test('a part has each difference once, also when two of its pieces have it, and adds the places that are not there', () => {
    const both = difference(1, inDocument(CLEARING), inDocument(CHECKOUT))
    const code = { 'services/checkout/src/clearing.ts': 'missing' as const }
    const map = answer({ differences: [both, difference(2, inDocument(CHECKOUT, 'Basket merge'))] }, { input: inputOf(SHOP, { code }) })
    expect(states(map, 'Clearing job', 'Basket merge', 'Checkout service')).toEqual([['differs', 2], ['differs', 1], ['differs', 3]])
    expect([box(map, 'Clearing job').missing, box(map, 'Checkout service').missing, box(map, 'Basket merge').missing]).toEqual([1, 1, 0])
  })
  test('one path that two links name is one place that is not there', () => {
    const doc = { title: 'Letters', name: 'letters', scope: 'service', text: '[a](services/letters/a.ts) [b](services/letters/a.ts "again") [c](services/letters/c.ts)' } as const satisfies ShopDocument
    const input = inputOf([doc], { code: { 'services/letters/a.ts': 'missing' } })
    expect(box(answer({}, { input: { ...input, links: [...input.links, input.links[0]!] } }), 'Letters')).toMatchObject({ state: 'differs', differences: 1, missing: 1 })
  })
  test('in a text about the whole, the heading says which box it is about; without one it is of the system alone', () => {
    const at = (heading: string | null) => answer({ differences: [difference(1, inDocument(OVERVIEW, heading))] })
    expect(states(at('Baskets and orders'), 'Baskets and orders')).toEqual([['differs', 1]])
    expect(states(at('BasketsAndOrders'), 'Baskets and orders')).toEqual([['differs', 1]])
    for (const heading of ['Who uses it', null]) {
      const map = at(heading)
      expect(map.boxes.filter((b) => b.differences > 0)).toEqual([])
      expect(map.differences).toEqual([{ number: 1, state: 'waits', isMine: false, boxes: [] }])
    }
  })
  test('code belongs to the box that names it most closely, and to none in another repository', () => {
    const at = (path: string, repository: string | null = null) => answer({ differences: [difference(1, inCode(path, repository))] }).boxes.filter((b) => b.differences > 0).map((b) => b.name)
    expect(at('services/checkout/src/clearing.ts')).toEqual(['Checkout service', 'Clearing job'])
    expect(at('services/checkout/src/orders.ts')).toEqual(['Checkout service'])
    expect(at('services/checkout-old/x.ts')).toEqual([])
    expect(at('services/checkout/src/clearing.ts', 'acme/another')).toEqual([])
  })
  test('one that was decided is no difference any more, and the box says that it is still to be put right', () => {
    const map = answer({ differences: [{ ...difference(1, inDocument(CLEARING)), state: 'decided' }] })
    expect(states(map, 'Clearing job', 'Checkout service')).toEqual([['decided', 0], ['decided', 0]])
    expect([box(map, 'Clearing job').decided, box(map, 'Checkout service').decided]).toEqual([1, 1])
  })
})

describe('the worst of a part', () => {
  // an own state of the part, one of its piece, and what the part says
  const piece = (name: string, text: string) => ({ title: name, name: name.toLowerCase(), scope: 'module' as const, text: `Does it.\n\n${text}` })
  const docs = (own: string, inside: string): ShopDocument[] => [{ title: 'Part', name: 'part', scope: 'service', text: `Runs.\n\n${own}` }, piece('Piece', `${inside}\n\n\`\`\`component\nname: Piece\npart_of: Part\n\`\`\``)]
  const [part, inside] = ['00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002']
  const code = (path: string) => `[code](${path})`
  const say = (state: 'waits' | 'decided', at: string): AroundDifference => ({ ...difference(state === 'waits' ? 1 : 2, inDocument(at)), state })
  const table: Array<[own: string, inside: string, found: Parameters<typeof inputOf>[1], differences: AroundDifference[], state: DesignMapState]> = [
    [code('a/'), code('a/b.ts'), {}, [], 'matches'],
    [code('a/'), code('a/b.ts'), { code: { 'a/b.ts': 'missing' } }, [], 'differs'],
    [code('a/'), code('a/b.ts'), { code: { 'a/': 'missing' } }, [], 'differs'],
    [code('a/'), code('a/b.ts'), { code: { 'a/b.ts': 'unchecked' } }, [], 'not_checked'],
    [code('a/'), '', {}, [], 'matches'],
    ['', code('a/b.ts'), {}, [], 'not_checked'],
    [code('a/'), code('a/b.ts'), {}, [say('decided', inside)], 'decided'],
    [code('a/'), code('a/b.ts'), { code: { 'a/': 'unchecked' } }, [say('decided', inside)], 'decided'],
    [code('a/'), code('a/b.ts'), {}, [say('decided', part), say('waits', inside)], 'differs'],
    [code('a/'), code('a/b.ts'), {}, [say('waits', part)], 'differs'],
  ]
  test('is what the part says, whatever is worse', () => {
    for (const [own, within, found, differences, state] of table) {
      const map = answer({ differences }, { input: inputOf(docs(own, within), found) })
      expect([own, within, found, box(map, 'Piece').parent, box(map, 'Part').state]).toEqual([own, within, found, part, state])
    }
  })
  test('a part that nobody described stays so, until one of its pieces differs', () => {
    const lonely = [piece('Piece', `${code('a/b.ts')}\n\n\`\`\`component\nname: Piece\npart_of: Depot\n\`\`\``)]
    const id = '00000000-0000-7000-8000-000000000001'
    expect(states(answer({}, { input: inputOf(lonely) }), 'Piece', 'Depot')).toEqual([['matches', 0], ['not_written', 0]])
    expect(states(answer({ differences: [difference(1, inDocument(id))] }, { input: inputOf(lonely) }), 'Depot')).toEqual([['differs', 1]])
  })
})

describe('what is not known, and what is known no more', () => {
  test('without the differences nobody says that something matches; a place that is not there still differs', () => {
    const map = answer({ failed: new Set(['differences']) }, { input: inputOf(SHOP, { code: { 'services/payments/': 'missing' } }) })
    expect(states(map, 'Web shop', 'Clearing job', 'Checkout service', 'Payment gateway')).toEqual([['unknown', 0], ['unknown', 0], ['unknown', 0], ['differs', 1]])
    expect(map.failed).toEqual(['differences'])
  })
  test('nothing is known of a box that nobody described: it says that, and not that something failed', () => {
    const docs: ShopDocument[] = [{ title: 'System', name: 'system', scope: 'overview', text: '## Services\n\n| Service | What it does |\n| --- | --- |\n| Letters | Sends letters |' }]
    expect(states(answer({ failed: new Set(['differences']) }, { input: inputOf(docs) }), 'Letters')).toEqual([['not_written', 0]])
  })
  test('a look that is too long ago: not checked, with its day; a part has it from its piece', () => {
    const input = inputOf(SHOP)
    const old = new Date(Date.UTC(2026, 9, 1))
    const links = input.links.map((l) => (l.documentId === CLEARING && l.code ? { ...l, code: { ...l.code, checkedAt: old } } : l))
    const map = answer({ checkedAfter: new Date(Date.UTC(2026, 10, 1)) }, { input: { ...input, links } })
    expect(['Clearing job', 'Checkout service', 'Web shop'].map((n) => [box(map, n).state, box(map, n).checkedAt])).toEqual([
      ['not_checked', old.toISOString()],
      ['not_checked', old.toISOString()],
      ['matches', '2026-12-01T00:00:00.000Z'],
    ])
  })
  test('a part of which something was never looked at has no day', () => {
    const map = answer({}, { input: inputOf(SHOP, { code: { 'services/checkout/src/clearing.ts': 'unchecked' } }) })
    expect([box(map, 'Checkout service').state, box(map, 'Checkout service').checkedAt]).toEqual(['not_checked', null])
  })
})

describe('the work on a box', () => {
  const item = (n: number, o: Partial<AroundWork> = {}): AroundWork => ({ id: `00000000-0000-7000-8000-00000000080${n}`, key: `SHOP-${n}`, title: `Item ${n}`, status: 'in_progress', run: null, spec: null, places: [], ...o })
  const on = (around: Partial<MapAround>, ...names: string[]) => {
    const map = answer(around, { input: withFeature() })
    return names.map((n) => box(map, n).work.map((w) => w.key))
  }
  test('of its spec, whose design names it; the part has the work on its pieces, each item once', () => {
    expect(on({ work: [item(1, { spec: 'saved-basket' })] }, 'Clearing job', 'Basket merge', 'Price check', 'Checkout service', 'Web shop')).toEqual([['SHOP-1'], ['SHOP-1'], [], ['SHOP-1'], []])
    expect(on({ work: [item(1, { spec: 'another' })] }, 'Clearing job', 'Checkout service')).toEqual([[], []])
  })
  test('of the pages that somebody put on it, and then not of every box of its spec', () => {
    const work = [item(1, { spec: 'saved-basket', places: [inDocument(WEB)] })]
    expect(on({ work }, 'Web shop', 'Clearing job')).toEqual([['SHOP-1'], []])
    // the design of the feature itself is about no single box
    expect(on({ work: [item(1, { spec: 'saved-basket', places: [inDocument(FEATURE)] })] }, 'Clearing job')).toEqual([['SHOP-1']])
  })
  test('of the difference that it repairs, also of one that was decided', () => {
    const differences = [{ ...difference(3, inDocument(GATEWAY)), state: 'decided' as const, itemId: item(2).id }]
    expect(on({ differences, work: [item(2)] }, 'Payment gateway', 'Web shop')).toEqual([['SHOP-2'], []])
  })
  test('of a spec whose requirements link its document, or name the component', () => {
    const asks = [{ spec: 'pay', documentId: GATEWAY, component: null }, { spec: 'pay', documentId: null, component: 'pricecheck' }, { spec: 'pay', documentId: null, component: 'nobody' }]
    expect(on({ asks, work: [item(4, { spec: 'pay' })] }, 'Payment gateway', 'Price check', 'Checkout service', 'Web shop')).toEqual([['SHOP-4'], ['SHOP-4'], ['SHOP-4'], []])
  })
  test('of a feature that the spec changes: at the boxes that the lasting design of the feature names', () => {
    const lasting = withFeature()
    const input = { ...lasting, documents: lasting.documents.map((d) => (d.id === FEATURE ? { ...d, scope: 'feature' as const, spec: null } : d)) }
    const map = answer({ asks: [{ spec: 'pay', documentId: FEATURE, component: null }], work: [item(4, { spec: 'pay' })] }, { input })
    expect(['Clearing job', 'Basket merge', 'Checkout service', 'Web shop'].map((n) => box(map, n).workCount)).toEqual([1, 1, 1, 0])
  })
  test('what waits for a person stands first, then what an agent does; a box names five and counts all', () => {
    const places = [inDocument(WEB)]
    const work = [item(1, { places }), item(2, { places, run: 'queued' }), item(3, { places, run: 'running' }), item(4, { places, run: 'needs_you' }), item(5, { places, status: 'in_review' }), item(6, { places })]
    const web = box(answer({ work }), 'Web shop')
    expect([web.work.map((w) => w.key), web.workCount]).toEqual([['SHOP-4', 'SHOP-3', 'SHOP-2', 'SHOP-1', 'SHOP-5'], 6])
    // what the map does not need stays here
    expect(Object.keys(web.work[0]!).sort()).toEqual(['id', 'key', 'run', 'status', 'title'])
  })
})

describe('the criteria of a box', () => {
  const criteria = new Map([
    ['saved-basket', [{ id: '1.1', state: 'proved' as const }, { id: '1.2', state: 'failed' as const }, { id: '1.3', state: 'was_proved' as const }]],
    ['pay', [{ id: '1.1', state: 'proved' as const }]],
    ['another', [{ id: '9.9', state: 'proved' as const }]],
  ])
  const asks = [{ spec: 'pay', documentId: CHECKOUT, component: null }]
  test('are those of its specs; a part adds those of its pieces, each spec once', () => {
    const map = answer({ criteria, asks }, { input: withFeature() })
    expect(['Clearing job', 'Basket merge', 'Checkout service', 'Web shop'].map((n) => box(map, n).tests)).toEqual([{ criteria: 3, proved: 1, failed: 1 }, { criteria: 3, proved: 1, failed: 1 }, { criteria: 4, proved: 2, failed: 1 }, null])
  })
  test('are not there when nobody asked, or when they could not be read', () => {
    expect(answer({ asks }, { input: withFeature() }).boxes.every((b) => b.tests === null)).toBe(true)
  })
})

describe('since the release', () => {
  const same = (...more: Array<[string, string | null]>): AroundRelease => ({ id: FEATURE, name: '1.4', at: new Date(Date.UTC(2026, 11, 1)), held: new Map([...SHOP.map((d): [string, string | null] => [documentId(d.name), null]), ...more]), done: [] })
  const since = (release: AroundRelease, ...names: string[]) => {
    const map = answer({ release }, { input: withFeature() })
    return names.map((n) => box(map, n).since)
  }
  test('nothing happened', () => {
    expect(since(same(), 'Checkout service', 'Customer')).toEqual([{ text: null, done: 0 }, { text: null, done: 0 }])
    expect(answer({ release: same() }).release).toEqual({ id: FEATURE, name: '1.4', at: '2026-12-01T00:00:00.000Z' })
  })
  test('a document that is another one now, one that the release does not have, and the part of a piece that changed', () => {
    expect(since(same([CLEARING, '# Clearing job\n\nRemoved them at noon.\n']), 'Clearing job', 'Checkout service', 'Web shop')).toEqual([{ text: 'changed', done: 0 }, { text: 'changed', done: 0 }, { text: null, done: 0 }])
    const release = same()
    const held = new Map(release.held)
    held.delete(GATEWAY)
    expect(since({ ...release, held }, 'Payment gateway')).toEqual([{ text: 'new', done: 0 }])
  })
  test('of a box that is a block in another document, only its own block counts', () => {
    const was = (more: string) => `# Whole system\n\n\`\`\`component\nname: Customer\nkind: person\nresponsibility: Phone or laptop\ndepends_on: [WebShop]\n\`\`\`\n${more}`
    const [customer, baskets] = since(same([OVERVIEW, was('\n```component\nname: BasketsAndOrders\ntitle: Baskets and orders\nkind: store\nresponsibility: MySQL\n```\n')]), 'Customer', 'Baskets and orders')
    expect([customer!.text, baskets!.text]).toEqual([null, 'changed'])
    expect(since(same([OVERVIEW, was('')]), 'Baskets and orders')).toEqual([{ text: 'new', done: 0 }])
  })
  test('the items that were finished since, each once for a part', () => {
    const done = [{ id: 'a', spec: 'saved-basket', places: [] }, { id: 'b', spec: null, places: [inDocument(CLEARING)] }, { id: 'c', spec: null, places: [] }]
    expect(since({ ...same(), done }, 'Clearing job', 'Basket merge', 'Checkout service', 'Web shop').map((s) => s!.done)).toEqual([2, 1, 2, 0])
  })
  test('without a release nothing is compared', () => {
    const map = answer({})
    expect([map.release, map.boxes.every((b) => b.since === null)]).toEqual([null, true])
  })
})
