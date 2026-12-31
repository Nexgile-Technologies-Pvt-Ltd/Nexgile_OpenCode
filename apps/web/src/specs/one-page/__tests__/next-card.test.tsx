import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { FeatureNext, type FeatureDesign } from '@nexgile/platform-client'
import { en as t, render } from '../../__tests__/fixtures'
import type { SpecsProblem } from '../../specs-errors'
import { nextCard, nextCardKey, type NextCard, type NextRights } from '../next-card'
import { alertOf, workFact } from '../useFeatureNext'

const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const ALL: NextRights = { edits: true, seesAll: true, makesItems: true, agentDrafts: true }
const item = (n: number, status: FeatureNext['items'][number]['status'] = 'backlog') => ({ id: id(100 + n), key: `SHOP-${n}`, title: `Part ${n}`, status, statusName: null })
const next = (over: Partial<FeatureNext> = {}): FeatureNext => FeatureNext.parse({ documentId: id(1), isDraft: true, work: 'not_built', requirements: 3, items: [], counts: { items: 0, done: 0 }, toBuild: null, pair: null, ...over })
const DESIGN = { documentId: id(50), name: 'checkout-design', title: 'Checkout design', changedAt: '2026-12-02T10:00:00.000Z' }
const design = (state: FeatureDesign['state'], suggestions = 0) => ({ state, design: state === 'none' ? null : DESIGN, suggestions })
const PAIR = { specId: id(9), slug: 'checkout', title: 'Checkout' }

describe('which card stands on the page of a feature', () => {
  test('requirements and no work item: the agent makes them, with the design first where nobody wrote one', () => {
    for (const state of ['none', 'empty'] as const) expect(nextCard(next(), design(state), ALL)).toEqual({ kind: 'items', asks: true, designFirst: true, hasDesign: false })
    expect(nextCard(next(), design('up_to_date'), ALL)).toEqual({ kind: 'items', asks: true, designFirst: false, hasDesign: true })
    expect(nextCard(next(), null, ALL)).toEqual({ kind: 'items', asks: true, designFirst: false, hasDesign: false })
  })
  test('while the design is written, or its suggestions wait, that comes before the work items', () => {
    expect(nextCard(next(), design('running'), ALL)).toEqual({ kind: 'design', state: 'running', design: DESIGN, suggestions: 0, beforeItems: true })
    expect(nextCard(next(), design('suggested', 3), ALL)).toEqual({ kind: 'design', state: 'suggested', design: DESIGN, suggestions: 3, beforeItems: true })
    for (const state of ['running', 'suggested'] as const) {
      expect(nextCard(next(), design(state, 1), { ...ALL, makesItems: false })).toBeNull()
      // a server that names no page for it: nothing leads anywhere, and no work items are offered beside it
      expect(nextCard(next(), { state, design: null, suggestions: 0 }, ALL)).toBeNull()
    }
  })
  test('where there are items already, whoever had the design brought up to date reads that the agent began, and nobody else', () => {
    const planned = next({ work: 'doing', items: [item(3)], counts: { items: 1, done: 0 }, toBuild: 'SHOP-3' })
    expect(nextCard(planned, design('running'), { ...ALL, askedDesign: true })).toMatchObject({ kind: 'design', state: 'running', beforeItems: false })
    expect(nextCard(planned, design('running'), ALL)).toMatchObject({ kind: 'build' })
    for (const state of ['suggested', 'behind', 'up_to_date'] as const) expect(nextCard(planned, design(state, 1), { ...ALL, askedDesign: true })).toMatchObject({ kind: 'build' })
    expect(nextCard(next({ isDraft: false, work: 'built' }), design('running'), { ...ALL, askedDesign: true })).toMatchObject({ kind: 'design', beforeItems: false })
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
    const keys = [build(1), build(2), items, { kind: 'pair', pair: PAIR, joins: true } as const, ...(['running', 'suggested'] as const).map((state): NextCard => ({ kind: 'design', state, design: DESIGN, suggestions: 1, beforeItems: true }))].map((card) => nextCardKey(id(1), card))
    expect(new Set(keys).size).toBe(6)
    expect(nextCardKey(id(1), { ...items, hasDesign: true })).toBe(nextCardKey(id(1), items))
    expect(nextCardKey(id(2), items)).not.toBe(nextCardKey(id(1), items))
  })
})

describe('what it says', () => {
  const pressed: string[] = []
  const press = (name: string) => () => void pressed.push(name)
  const alert = (card: NextCard, { problem = null, stops = true }: { problem?: SpecsProblem | null; stops?: boolean } = {}) => alertOf(card, { orgSlug: 'acme', projectKey: 'SHOP' }, { ask: async () => press('ask')(), write: press('write'), writeDesign: async () => press('design')(), stopDesign: stops ? async () => press('stop')() : null, close: press('close'), join: async () => press('join')() }, t, problem)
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

  test('the agent writes the design: where to read along, and for whoever asked for it the way to stop it', async () => {
    const card = (state: 'running' | 'suggested', suggestions = 0, beforeItems = true): NextCard => ({ kind: 'design', state, design: DESIGN, suggestions, beforeItems })
    const running = alert(card('running'))
    expect([running.title, running.main.label, running.main.href]).toEqual(['The agent works on the design', 'Open the design', '/o/acme/specs/SHOP/design/checkout-design'])
    expect(running.text).toContain('the work items come after that')
    expect(alert(card('running', 0, false)).text).not.toContain('work items')
    expect(running.quiet).toMatchObject({ label: 'Stop', says: 'Stop the work on the design' })
    if (running.quiet && 'onPress' in running.quiet) await running.quiet.onPress!()
    expect(pressed.at(-1)).toBe('stop')
    expect(alert(card('running'), { stops: false }).quiet).toBeUndefined()
    const waits = alert(card('suggested', 1))
    expect([waits.title, waits.text, waits.main.href]).toEqual(['The design waits for you', '1 suggestion of the agent waits in it. Read it first, then make the work items.', running.main.href])
    expect(alert(card('suggested', 1200)).text).toStartWith('1,200 suggestions of the agent wait in it.')
    for (const one of [running, waits]) for (const text of [one.title, one.text, one.main.label]) isWhole(text)
  })
  test('why the agent did not begin stands on the card that was pressed', () => {
    const items: NextCard = { kind: 'items', asks: true, designFirst: true, hasDesign: false }
    expect(alert(items, { problem: { key: 'specs.featureDesigns.refused.nothingToWriteFrom' } }).problem).toContain('There is nothing to write it from yet')
    expect(alert(items, { problem: { key: 'specs.featureDesigns.refused.upToDate', silent: true } })).not.toHaveProperty('problem')
    expect(alert(items)).not.toHaveProperty('problem')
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
