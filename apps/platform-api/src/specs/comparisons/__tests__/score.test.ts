/** RPO-16: which features of made-up systems are offered as the same capability. */
import { describe, expect, test } from 'bun:test'
import { candidatePairs, LEAST_SCORE, type ScoredFeature, type ScoredSystem } from '../score.ts'
import { madeUp, SAME, SYSTEMS, type SystemName } from './made-up-systems.ts'

const named = (systems: readonly ScoredSystem[]) => candidatePairs(systems).map((p) => `${p.a.feature} = ${p.b.feature}`)
const same = SAME.map(([a, b]) => `${a} = ${b}`)

describe('candidatePairs, with what the language model says of the texts', () => {
  test('two shared capabilities of three systems are found, and nothing else', () => {
    const found = named(madeUp(['shop', 'wholesale', 'factory'], { read: true }))
    expect(found.toSorted()).toEqual(same.toSorted())
  })

  test('"Orders" and "Order of steps" are not the same', () => {
    const only = (name: SystemName, title: string): ScoredSystem => ({ id: name, features: madeUp([name], { read: true })[0]!.features.filter((f) => f.title === title) })
    expect(candidatePairs([only('shop', 'Orders'), only('factory', 'Order of steps')])).toEqual([])
    expect(named(madeUp(['shop', 'factory'], { read: true }))).not.toContain('Orders = Order of steps')
    // nor by words alone
    expect(named(madeUp(['shop', 'factory'], { read: false }))).not.toContain('Orders = Order of steps')
  })

  test('systems that have nothing in common offer nothing', () => {
    expect(named(madeUp(['shop', 'clinic'], { read: true }))).toEqual([])
    expect(named(madeUp(['clinic', 'factory'], { read: true }))).toEqual([])
  })

  test('where all texts are near to each other, as those of one trade are, only the one that is nearer than the rest counts', () => {
    const TOPICS = ['offers', 'stock', 'people', 'cars', 'taxes']
    // two texts of different topics are 0.87 near, two of the same one are the same
    const about = (topic: string) => Float32Array.from({ length: 6 }, (_, i) => (i === 0 ? Math.sqrt(0.87) : i === TOPICS.indexOf(topic) + 1 ? Math.sqrt(0.13) : 0))
    const system = (id: string, topics: string[]): ScoredSystem => ({ id, features: topics.map((topic, i) => ({ id: `${id}: ${topic}`, title: `${id}${i}`, overview: '', rules: [], code: [], vector: about(topic) })) })
    expect(named([system('A', ['offers', 'stock', 'people']), system('B', ['cars', 'offers', 'taxes'])])).toEqual(['A: offers = B: offers'])
    expect(named([system('A', ['stock', 'people']), system('B', ['cars', 'taxes'])])).toEqual([])
  })

  test('a pair says what speaks for it, the most alike first', () => {
    const pairs = candidatePairs(madeUp(['shop', 'wholesale', 'factory'], { read: true }))
    expect(pairs.every((p, i) => p.score >= LEAST_SCORE && p.score <= 1 && (i === 0 || p.score <= pairs[i - 1]!.score))).toBe(true)
    const pricing = pairs.find((p) => p.a.feature === 'Pricing' && p.b.feature === 'Conditions')!
    expect(pricing).toMatchObject({ a: { system: 'shop' }, b: { system: 'wholesale' }, shared: ['price_list'] })
    expect(pricing.why).toContain('meaning')
    expect(pricing.why).toContain('code')
    expect(candidatePairs(madeUp(['shop', 'wholesale', 'factory'], { read: true }), 2)).toEqual(pairs.slice(0, 2))
  })
})

describe('candidatePairs, by words and names alone', () => {
  const feature = (id: string, more: Partial<ScoredFeature> = {}): ScoredFeature => ({ id, title: id, overview: '', rules: [], code: [], vector: null, ...more })
  const others = (prefix: string) => ['Machine hours', 'Letters', 'Shelf plan', 'Sign in'].map((t) => feature(`${prefix} ${t}`, { title: `${prefix} ${t}`, rules: [`${prefix} has ${t}.`] }))

  test('the same tables and routes offer a pair whose names say nothing', () => {
    const [pair] = candidatePairs([
      { id: 'a', features: [feature('KDK-7', { code: ["insert into refunds (id)", "app.post('/api/v1/refunds')", 'select * from credit_notes'] }), ...others('First')] },
      { id: 'b', features: [feature('Money back', { code: ['UPDATE REFUNDS SET STATE = 1', '@PostMapping("/refunds")', 'SELECT ID FROM CREDIT_NOTES'] }), ...others('Second')] },
    ])
    expect(pair).toMatchObject({ a: { feature: 'KDK-7' }, b: { feature: 'Money back' }, why: ['code'], shared: ['refunds', 'credit_notes'] })
  })

  test('two features of the same name are always offered', () => {
    const [pair] = candidatePairs([
      { id: 'a', features: [feature('a1', { title: 'Refunds', overview: 'Money goes back.' }), ...others('First')] },
      { id: 'b', features: [feature('b1', { title: 'refund', overview: 'Something else.' }), ...others('Second')] },
    ])
    expect(pair).toMatchObject({ a: { feature: 'a1' }, b: { feature: 'b1' }, why: ['name'] })
  })

  test('a feature is offered with the best partner of a system, not with every one that is a little alike', () => {
    const rules = ['A refund above 500 EUR waits for a second person.', 'The bank gets the refund within 3 days.']
    const found = named([
      { id: 'a', features: [feature('Repayment', { rules }), ...others('First')] },
      { id: 'b', features: [feature('Gutschrift', { rules }), feature('Bank days', { rules: ['The bank gets the file within 3 days.'] }), ...others('Second')] },
    ])
    expect(found).toEqual(['Repayment = Gutschrift'])
  })

  test('two features that say next to nothing are not the same because of one word', () => {
    expect(
      candidatePairs([
        { id: 'a', features: [feature('Alpha', { rules: ['It has limits.'] }), ...others('First')] },
        { id: 'b', features: [feature('Beta', { rules: ['Beta has colours.'] }), ...others('Second')] },
      ]),
    ).toEqual([])
  })

  test('no features, one system, features without a word', () => {
    expect(candidatePairs([])).toEqual([])
    expect(candidatePairs([{ id: 'a', features: [feature('Refunds')] }])).toEqual([])
    expect(candidatePairs([{ id: 'a', features: [] }, { id: 'b', features: [feature('Refunds')] }])).toEqual([])
    expect(candidatePairs([{ id: 'a', features: [feature('1', { title: '***' })] }, { id: 'b', features: [feature('2', { title: '…' })] }])).toEqual([])
  })
})

test('three systems of 200 features each take less than two seconds', () => {
  const words = 'order price refund shelf driver truck letter bank customer branch steps shift plan machine review search stock count month year person limit amount discount freight account password lock mail print'.split(' ')
  let seed = 7
  const next = (max: number) => (seed = (seed * 48_271) % 2_147_483_647) % max
  const text = (n: number) => Array.from({ length: n }, () => `${words[next(words.length)]}${next(40)}`).join(' ')
  const systems = ['a', 'b', 'c'].map((id) => ({
    id,
    features: Array.from({ length: 200 }, (_, i) => ({ id: `${id}${i}`, title: text(2), overview: text(40), rules: Array.from({ length: 12 }, () => text(14)), code: [`select * from ${words[next(words.length)]}_${next(90)}`], vector: Float32Array.from({ length: 384 }, () => (next(1000) - 500) / 5650) })),
  }))
  const from = performance.now()
  candidatePairs(systems, 200)
  expect(performance.now() - from).toBeLessThan(2_000)
})

test('the made-up systems have the shared capabilities the tests name', () => {
  const titles = Object.values(SYSTEMS).flatMap((s) => s.map((f): string => f.title))
  expect(SAME.flat().every((t) => titles.includes(t))).toBe(true)
})
