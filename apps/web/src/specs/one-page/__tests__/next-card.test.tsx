import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { FeatureNext, type FeatureDesign } from '@nexgile/platform-client'
import { en as t, render } from '../../__tests__/fixtures'
import { nextCard, nextCardKey, type NextCard, type NextRights } from '../next-card'
import { alertOf, workFact } from '../useFeatureNext'

const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const ALL: NextRights = { edits: true, seesAll: true, makesItems: true, agentDrafts: true }
const item = (n: number, status: FeatureNext['items'][number]['status'] = 'backlog') => ({ id: id(100 + n), key: `SHOP-${n}`, title: `Part ${n}`, status, statusName: null })
const next = (over: Partial<FeatureNext> = {}): FeatureNext => FeatureNext.parse({ documentId: id(1), isDraft: true, work: 'not_built', requirements: 3, items: [], counts: { items: 0, done: 0 }, toBuild: null, pair: null, ...over })
const design = (state: FeatureDesign['state']) => ({ state })
const PAIR = { specId: id(9), slug: 'checkout', title: 'Checkout' }

describe('which card stands on the page of a feature', () => {
  test('requirements and no work item: the agent makes them, with the design first where nobody wrote one', () => {
    for (const state of ['none', 'empty'] as const) expect(nextCard(next(), design(state), ALL)).toEqual({ kind: 'items', asks: true, designFirst: true, hasDesign: false })
    expect(nextCard(next(), design('up_to_date'), ALL)).toEqual({ kind: 'items', asks: true, designFirst: false, hasDesign: true })
    expect(nextCard(next(), null, ALL)).toEqual({ kind: 'items', asks: true, designFirst: false, hasDesign: false })
  })
  test('nothing while the design is written, or while its suggestions wait', () => {
    for (const state of ['running', 'suggested'] as const) expect(nextCard(next(), design(state), ALL)).toBeNull()
  })
  test('without an agent a person writes the first item', () => {
    expect(nextCard(next(), design('none'), { ...ALL, agentDrafts: false })).toEqual({ kind: 'items', asks: false, designFirst: false, hasDesign: false })
  })
  test('nothing for an empty page, a feature that is built or has a change, and for whoever makes no work items', () => {
    expect(nextCard(next({ requirements: 0 }), design('none'), ALL)).toBeNull()
    expect(nextCard(next({ isDraft: false, work: 'built' }), design('none'), ALL)).toBeNull()
    expect(nextCard(next({ work: 'planned' }), design('none'), ALL)).toBeNull()
    expect(nextCard(next(), design('none'), { ...ALL, makesItems: false })).toBeNull()
  })
  test('items: the first that can be built, as long as there is one', () => {
    const items = [item(1, 'done'), item(2, 'blocked'), item(3)]
    const planned = next({ work: 'doing', items, counts: { items: 3, done: 1 }, toBuild: 'SHOP-3' })
    expect(nextCard(planned, design('up_to_date'), ALL)).toMatchObject({ kind: 'build', item: { key: 'SHOP-3' } })
    expect(nextCard({ ...planned, toBuild: null }, design('up_to_date'), ALL)).toBeNull()
    expect(nextCard(planned, null, { ...ALL, makesItems: false })).toBeNull()
  })
  test('a second page of the same name comes before all of it, for everybody who reads', () => {
    expect(nextCard(next({ pair: PAIR }), design('none'), { edits: false, seesAll: true, makesItems: false, agentDrafts: false })).toEqual({ kind: 'pair', pair: PAIR, joins: false })
  })
  test('whoever may edit both pages can join them, as long as nothing of the feature is built', () => {
    const joins = (over: Partial<FeatureNext>, rights: Partial<NextRights>) => (nextCard(next({ pair: PAIR, ...over }), null, { ...ALL, ...rights }) as { joins: boolean }).joins
    expect([joins({}, {}), joins({ isDraft: false }, {}), joins({}, { edits: false }), joins({}, { seesAll: false })]).toEqual([true, false, false, false])
  })
  test('a card that was closed is there again when it says something else', () => {
    const build = (n: number): NextCard => ({ kind: 'build', item: item(n) })
    const items: NextCard = { kind: 'items', asks: true, designFirst: true, hasDesign: false }
    const keys = [build(1), build(2), items, { kind: 'pair', pair: PAIR, joins: true } as const].map((card) => nextCardKey(id(1), card))
    expect(new Set(keys).size).toBe(4)
    expect(nextCardKey(id(1), { ...items, hasDesign: true })).toBe(nextCardKey(id(1), items))
    expect(nextCardKey(id(2), items)).not.toBe(nextCardKey(id(1), items))
  })
})

describe('what it says', () => {
  const pressed: string[] = []
  const press = (name: string) => () => void pressed.push(name)
  const alert = (card: NextCard) => alertOf(card, { orgSlug: 'acme', projectKey: 'SHOP' }, { ask: async () => press('ask')(), write: press('write'), writeDesign: async () => press('design')(), close: press('close'), join: async () => press('join')() }, t)
  const isWhole = (text: string) => expect(text).not.toMatch(/specs\.|\{\{/)

  test('one button does the next thing, the other one the design or "Not now"', async () => {
    const asks = alert({ kind: 'items', asks: true, designFirst: true, hasDesign: false })
    expect([asks.title, asks.main.label, 'choices' in asks.quiet! ? null : asks.quiet!.label]).toEqual(['Nothing of this is built yet', 'Make the work items', 'Write the design first'])
    await asks.main.onPress!()
    if (asks.quiet && 'onPress' in asks.quiet) await asks.quiet.onPress!()
    const byHand = alert({ kind: 'items', asks: false, designFirst: false, hasDesign: false })
    await byHand.main.onPress!()
    expect(pressed).toEqual(['ask', 'design', 'write'])
    expect(alert({ kind: 'items', asks: true, designFirst: false, hasDesign: true }).text).toContain('and the design')
    const build = alert({ kind: 'build', item: item(3) })
    expect([build.main.label, build.main.href]).toEqual(['Open SHOP-3', '/o/acme/specs/SHOP/items/SHOP-3'])
    const pair = alert({ kind: 'pair', pair: PAIR, joins: false })
    expect(pair.main.href).toBe('/o/acme/specs/SHOP/s/checkout/requirements')
    const joins = alert({ kind: 'pair', pair: PAIR, joins: true })
    await joins.main.onPress!()
    expect(pressed.at(-1)).toBe('join')
    expect(joins.quiet).toMatchObject({ href: '/o/acme/specs/SHOP/s/checkout/requirements' })
    for (const one of [asks, byHand, build, pair, joins]) {
      for (const text of [one.title, one.text, one.main.label]) isWhole(text)
      expect(one.weight).toBeLessThan(40)
    }
  })

  test('the fact counts the items, lists the first ones, and shows a title as it was typed', () => {
    const items = Array.from({ length: 12 }, (_, n) => item(n + 1, n === 0 ? 'done' : 'backlog'))
    items[0] = { ...items[0]!, title: '<b>Kasse</b> 日本語' }
    const fact = workFact(next({ items, counts: { items: 30, done: 1 } }), { orgSlug: 'acme', projectKey: 'SHOP' }, t)
    expect(fact.words).toBe('30 work items, 1 done')
    expect(workFact(next({ items: [item(1)], counts: { items: 1, done: 0 } }), { orgSlug: 'acme', projectKey: 'SHOP' }, t).words).toBe('1 work item, 0 done')
    const html = render(createElement('div', null, fact.details))
    expect(html).toContain('&lt;b&gt;Kasse&lt;/b&gt; 日本語')
    expect(html).toContain('href="/o/acme/specs/SHOP/items/SHOP-1"')
    expect(html).toMatch(/and \d+ more/)
  })
})
