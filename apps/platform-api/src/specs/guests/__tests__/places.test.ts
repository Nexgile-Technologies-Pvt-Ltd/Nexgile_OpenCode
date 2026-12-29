/** QAL-2: the order in which a guest finds their documents, what a page names around one of them, and which address names a document. */
import { describe, expect, test } from 'bun:test'
import { aroundOf, documentOfAddress, placed, type Placed } from '../places.ts'

type Row = Parameters<typeof placed>[0][number]
const row = (id: string, over: Partial<Row> = {}): Row => ({
  id, title: id, kind: 'feature', name: id, projectId: 'p', specId: null, specTitle: null, specType: null, parentId: null, position: null, updatedAt: new Date('2027-01-01T00:00:00Z'), isWritten: true, firstText: null, ...over,
})
const of = (spec: string, kind: Row['kind'], over: Partial<Row> = {}): Row => row(`${spec}/${kind}`, { kind, name: null, specId: spec, specTitle: spec, specType: 'feature', ...over })
const order = (rows: Row[], changes: Record<string, string[]> = {}) => placed(rows, new Map(Object.entries(changes))).map((p) => [p.row.id, p.underId])
/** Any order of the same rows gives the same. */
const shuffled = <T>(list: readonly T[]): T[] => list.map((value, i) => ({ value, at: (i * 7919) % 13 })).toSorted((a, b) => a.at - b.at).map((x) => x.value)

describe('the order', () => {
  test('a feature, the specs that change it with their documents as they are read, then the features under it by their place', () => {
    const rows = [
      row('checkout', { position: 'a' }), row('boxes', { position: 'b', parentId: 'checkout' }), row('cards', { position: 'a', parentId: 'checkout' }), row('refunds', { position: 'b' }),
      of('pay', 'tasks'), of('pay', 'requirements'), of('pay', 'design'), of('tokens', 'requirements'), of('fix', 'bugfix'), of('fix', 'design'),
    ]
    const changes = { pay: ['checkout'], tokens: ['cards'], fix: ['checkout'] }
    const expected = [
      ['checkout', null], ['fix/bugfix', 'checkout'], ['fix/design', 'checkout'], ['pay/requirements', 'checkout'], ['pay/design', 'checkout'], ['pay/tasks', 'checkout'],
      ['cards', 'checkout'], ['tokens/requirements', 'cards'], ['boxes', 'checkout'], ['refunds', null],
    ]
    expect(order(rows, changes)).toEqual(expected)
    expect(order(shuffled(rows), changes)).toEqual(expected)
  })

  test('a spec that changes two features stands once, under the first; without a feature of theirs it stands alone, the newest first', () => {
    const rows = [row('b', { position: 'b' }), row('a', { position: 'a' }), of('both', 'requirements'), of('old', 'requirements'), of('new', 'requirements', { updatedAt: new Date('2027-02-01T00:00:00Z') }), row('product', { kind: 'product', updatedAt: new Date('2027-01-15T00:00:00Z') })]
    expect(order(rows, { both: ['b', 'a'] })).toEqual([['a', null], ['both/requirements', 'a'], ['b', null], ['new/requirements', null], ['product', null], ['old/requirements', null]])
  })

  test('a feature whose parent is not theirs stands at the top, and nothing says that there is one', () => {
    expect(order([row('parcels', { parentId: 'secret' }), of('track', 'design')], { track: ['parcels', 'secret'] })).toEqual([['parcels', null], ['track/design', 'parcels']])
  })

  test('features without a place, or with the same one, stand by name; nothing given is nothing listed', () => {
    expect(order([row('zebra'), row('ähre'), row('apfel')]).map(([id]) => id)).toEqual(['ähre', 'apfel', 'zebra'].toSorted((a, b) => a!.localeCompare(b!)))
    expect(order([])).toEqual([])
  })
})

describe('what stands around a document', () => {
  const place = (id: string, over: Partial<Placed> = {}): Placed => ({ id, title: id, kind: 'feature', specId: null, specTitle: null, written: true, underId: null, ...over })
  const places = [
    place('checkout'), place('r', { kind: 'requirements', specId: 'pay', specTitle: 'Pay', underId: 'checkout' }), place('d', { kind: 'design', specId: 'pay', specTitle: 'Pay', underId: 'checkout', written: false }),
    place('cards', { underId: 'checkout' }), place('visa', { underId: 'cards' }), place('alone', { kind: 'requirements', specId: 'x', specTitle: 'X' }),
  ]
  const ids = (list: Array<{ documentId: string }>) => list.map((p) => p.documentId)
  test('the features above it from the top, the documents of its spec, what is right under a feature with each spec once', () => {
    const at = (id: string) => { const a = aroundOf(places, id); return [ids(a.above), ids(a.beside), ids(a.below)] }
    expect(at('checkout')).toEqual([[], [], ['r', 'cards']])
    expect(at('d')).toEqual([['checkout'], ['r', 'd'], []])
    expect(at('visa')).toEqual([['checkout', 'cards'], [], []])
    expect(at('alone')).toEqual([[], ['alone'], []])
    expect(at('not theirs')).toEqual([[], [], []])
    expect(aroundOf(places, 'r').beside[1]).toEqual({ documentId: 'd', title: 'd', kind: 'design', specTitle: 'Pay', written: false })
  })
})

describe('the address of a page', () => {
  const at = (href: string) => documentOfAddress(href, 'acme')
  test('names a document of a spec or of the project, also with an anchor, a query and letters of any language', () => {
    const inSpec = { projectKey: 'SHOP', specSlug: 'pay', kinds: null, name: null, id: null }
    expect(at('https://app.test/o/acme/specs/SHOP/s/pay/design#limits')).toEqual({ ...inSpec, kinds: ['design'] })
    expect(at('/o/acme/specs/SHOP/s/pay')).toEqual(inSpec)
    expect(at('/o/acme/specs/SHOP/s/pay/contract/abc')).toEqual({ ...inSpec, id: 'abc' })
    const own = { projectKey: 'SHOP', specSlug: null, id: null }
    expect(at('/o/acme/specs/SHOP/features/gr%C3%B6%C3%9Fe?x=1')).toEqual({ ...own, kinds: ['feature'], name: 'größe' })
    expect(at('/o/acme/specs/SHOP/design/api')).toEqual({ ...own, kinds: ['system_design'], name: 'api' })
    expect(at('/o/acme/specs/SHOP/product/tone')).toEqual({ ...own, kinds: ['product', 'steering'], name: 'tone' })
    expect(at('/o/acme/specs/SHOP/skills/review')).toEqual({ ...own, kinds: ['skill'], name: 'review' })
  })
  test('any other page, another organisation and an address that cannot be read name none', () => {
    for (const href of ['/o/other/specs/SHOP/s/pay/design', '/o/acme/specs/SHOP', '/o/acme/specs/SHOP/items/SHOP-1', '/o/acme/specs/SHOP/s/pay/design/more', '/o/acme/specs/SHOP/s/pay/contract', '/o/acme/specs/SHOP/constructor/x', '/o/acme/specs/SHOP/features/a/second-look', '/o/acme/specs/SHOP/features/%E0%A4%A', '/shared/acme/x', '../design.md', '#limits', 'mailto:a@b.test', 'https://', ''])
      expect([href, at(href)]).toEqual([href, null])
  })
})
