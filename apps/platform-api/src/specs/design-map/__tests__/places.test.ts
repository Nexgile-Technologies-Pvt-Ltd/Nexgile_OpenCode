/** MAP-1: where boxes stand: columns as the calls go, the same places for the same boxes, circles, and how few others a new box moves. */
import { describe, expect, test } from 'bun:test'
import { placesOf, type PlacedNode } from '../places.ts'

const node = (id: string, kind: PlacedNode['kind'] = 'service', since = id): PlacedNode => ({ id, kind, since })
const arrow = (text: string) => text.split(' ').map((a) => ({ from: a.split('>')[0]!, to: a.split('>')[1]! }))
const read = (places: ReturnType<typeof placesOf>) => Object.fromEntries([...places].map(([id, p]) => [id, `${p.column} ${p.band} ${p.row}`]))

/** The same numbers on every run. */
const numbers = (seed: number) => () => {
  seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
  return seed / 2_147_483_648
}
function many(count: number, seed = 7) {
  const next = numbers(seed)
  const kinds = ['application', 'service', 'service', 'service', 'job', 'store', 'outside', 'person'] as const
  const nodes = Array.from({ length: count }, (_, i) => node(`n${String(i).padStart(4, '0')}`, kinds[Math.floor(next() * kinds.length)]))
  const arrows = Array.from({ length: count * 2 }, () => ({ from: nodes[Math.floor(next() * count)]!.id, to: nodes[Math.floor(next() * count)]!.id }))
  return { nodes, arrows }
}

describe('columns, bands and rows', () => {
  test('follow the calls from an application on, by the longest way', () => {
    expect(read(placesOf([node('web', 'application'), node('api'), node('till'), node('bank')], arrow('web>api api>till till>bank api>bank')))).toEqual({ web: '0 middle 0', api: '1 middle 0', till: '2 middle 0', bank: '3 middle 0' })
  })
  test('people stand over what they use, stores under what writes to them, others one column after who calls them', () => {
    expect(read(placesOf([node('buyer', 'person'), node('web', 'application'), node('api'), node('till'), node('db', 'store'), node('card', 'outside')], arrow('buyer>web web>api api>till till>db api>db till>card api>card')))).toEqual({
      buyer: '0 top 0',
      web: '0 middle 0',
      api: '1 middle 0',
      till: '2 middle 0',
      db: '1 bottom 0',
      card: '2 bottom 0',
    })
  })
  test('a part that nobody calls stands beside the applications, and one that nothing ties to the others has a place too', () => {
    expect(read(placesOf([node('web', 'application'), node('api'), node('night', 'job'), node('db', 'store'), node('mail', 'outside')], arrow('web>api')))).toEqual({ web: '0 middle 0', api: '1 middle 0', night: '1 middle 1', db: '1 bottom 0', mail: '2 bottom 0' })
    expect(read(placesOf([node('buyer', 'person')], []))).toEqual({ buyer: '0 top 0' })
    expect(placesOf([], [])).toEqual(new Map())
  })
  test('a system of others that calls ours stands before it', () => {
    expect(read(placesOf([node('web', 'application'), node('api'), node('till'), node('partner', 'outside')], arrow('web>api api>till partner>till')))).toMatchObject({ partner: '1 bottom 0' })
  })
  test('circles end, also one that nothing outside calls, and an arrow to itself or to a box that is not there', () => {
    expect(read(placesOf([node('a'), node('b'), node('c')], arrow('a>b b>c c>a a>a a>x')))).toEqual({ a: '0 middle 0', b: '1 middle 0', c: '2 middle 0' })
    expect(read(placesOf([node('web', 'application'), node('a'), node('b')], arrow('web>a a>b b>a b>web')))).toEqual({ web: '0 middle 0', a: '1 middle 0', b: '2 middle 0' })
  })
  test('no two boxes stand in one place: 5, 12, 60, 200 and 1,000 boxes with circles', () => {
    for (const count of [5, 12, 60, 200, 1000]) {
      const { nodes, arrows } = many(count)
      expect(new Set([...placesOf(nodes, arrows).values()].map((p) => JSON.stringify(p))).size).toBe(count)
    }
  })
})

describe('the same picture', () => {
  test('20 calls with the boxes and arrows in another order each time give the same places', () => {
    const { nodes, arrows } = many(60)
    const first = JSON.stringify([...placesOf(nodes, arrows)].sort())
    const next = numbers(3)
    let same = 0
    for (let i = 0; i < 20; i++) {
      const shuffled = <T>(list: readonly T[]): T[] => [...list].map((v) => [next(), v] as const).sort((a, b) => a[0] - b[0]).map(([, v]) => v)
      if (JSON.stringify([...placesOf(shuffled(nodes), shuffled(arrows))].sort()) === first) same++
    }
    expect(same).toBe(20)
  })
  test('a new box moves no other when nothing is called through it, and else only those', () => {
    const { nodes, arrows } = many(60)
    const before = placesOf(nodes, arrows)
    const moved = (more: PlacedNode, its: Array<{ from: string; to: string }>) => {
      const after = placesOf([...nodes, more], [...arrows, ...its])
      return nodes.filter((n) => JSON.stringify(after.get(n.id)) !== JSON.stringify(before.get(n.id))).map((n) => n.id)
    }
    const services = nodes.filter((n) => n.kind === 'service')
    for (const kind of ['service', 'job', 'store', 'outside', 'person'] as const) {
      expect(moved(node('z', kind), [])).toEqual([])
      if (kind !== 'person') for (const s of services) expect(moved(node('z', kind), [{ from: s.id, to: 'z' }])).toEqual([])
    }
    // between two parts of a row it moves the second one, and nothing before it
    const row = [node('a'), node('b'), node('c')]
    const was = placesOf(row, arrow('a>b'))
    const now = placesOf([...row, node('z')], arrow('a>b a>z z>b'))
    expect([now.get('a'), now.get('c')]).toEqual([was.get('a'), was.get('c')])
    expect(now.get('b')!.column).toBe(2)
  })
  test('1,000 boxes with 5,000 arrows, and a chain of 1,000, take no time', () => {
    const { nodes } = many(1000)
    const next = numbers(11)
    const arrows = Array.from({ length: 5000 }, () => ({ from: nodes[Math.floor(next() * 1000)]!.id, to: nodes[Math.floor(next() * 1000)]!.id }))
    const chain = Array.from({ length: 1000 }, (_, i) => node(`c${String(i).padStart(4, '0')}`))
    const at = performance.now()
    placesOf(nodes, arrows)
    const last = placesOf(chain, chain.slice(1).map((n, i) => ({ from: chain[i]!.id, to: n.id })))
    expect(last.get('c0999')!.column).toBe(999)
    expect(performance.now() - at).toBeLessThan(500)
  })
})
