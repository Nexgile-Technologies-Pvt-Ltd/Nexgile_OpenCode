/**
 * CWK-8: the next item in the heading of a phase and at the end of a run, with the real English strings: who may start it, why it is the
 * next one, and what holds the others up. The rule is the server's (`next-rule.test.ts` there).
 */
import { describe, expect, test } from 'bun:test'
import type { WorkItemNext, WorkItemNextItem, WorkItemNextWay } from '@nexgile/platform-client'
import { ALLOWED, en, project, render, textOf } from '../../../__tests__/fixtures'
import { NextLine } from '../NextAfterRun'
import { NextItem, saysNext } from '../NextItem'
import { heldWords, nextOfPhase, wayMore, whyWords } from '../next-words'

const phase = { id: '00000000-0000-4000-8000-000000000001', name: 'Saved baskets' }
const item = (over: Partial<WorkItemNextItem> = {}): WorkItemNextItem => ({ id: phase.id, key: 'SHOP-3', title: 'Say when a price has changed', phase, priority: 'none', isMine: false, place: 'first', after: ['SHOP-2'], ...over })
const way = (over: Partial<WorkItemNextWay> = {}): WorkItemNextWay => ({ id: phase.id, key: 'SHOP-2', title: 'Merge the baskets', phase, heldBy: 'review', person: null, reason: null, elsewhere: [], holds: 3, isAll: true, ...over })
const can = (one: WorkItemNextItem): WorkItemNext => ({ item: one, way: null })
const cannot = (one: WorkItemNextWay | null): WorkItemNext => ({ item: null, way: one })
const text = (html: string) => textOf(html).replace(/\s+/g, ' ').trim()
const heading = (next: WorkItemNext, more: { canBuild?: boolean; isAsking?: boolean } = {}) =>
  render(<NextItem orgSlug="acme-dev" projectKey="SHOP" next={next} canBuild={more.canBuild ?? true} isAsking={more.isAsking ?? false} onBuild={() => {}} stop={{ tabIndex: -1 }} />)
const line = (next: WorkItemNext, allowed = ALLOWED.editor) =>
  render(<NextLine org={{ orgId: 'o', slug: 'acme-dev', name: 'Acme' } as never} project={{ ...project(), key: 'SHOP', allowed: [...allowed] }} next={next} isAsking={false} onBuild={() => {}} />)

describe('why this one', () => {
  test('its place, and what it waited for', () => {
    expect(whyWords(item(), en, 'en')).toBe('The first of Saved baskets. SHOP-2, which it waited for, is done.')
    expect(whyWords(item({ place: 'priority', after: ['SHOP-2', 'SHOP-1'] }), en, 'en')).toBe('The most urgent one of Saved baskets that can start. SHOP-2 and SHOP-1, which it waited for, are done.')
    expect(whyWords(item({ place: 'free', after: [], phase: null }), en, 'en')).toBe('The first one that can start.')
  })
})

describe('what holds the others up', () => {
  test('each reason names the item and what helps', () => {
    const said = (over: Partial<WorkItemNextWay>) => heldWords(way(over), en, 'en')
    expect(said({})).toBe('SHOP-2 waits for a review')
    expect(said({ heldBy: 'free' })).toBe('SHOP-2 of another phase can start')
    expect(said({ heldBy: 'criteria' })).toBe('SHOP-2 does not say when it is done')
    expect(said({ heldBy: 'circle' })).toBe('SHOP-2 and others wait for each other')
    expect(said({ heldBy: 'blocked' })).toBe('SHOP-2 is blocked')
    expect(said({ heldBy: 'person', person: { name: 'Mia Member', isMe: false } })).toBe('SHOP-2 is assigned to Mia Member and not begun')
    expect(said({ heldBy: 'person', person: { name: null, isMe: false } })).toBe('SHOP-2 is assigned to a former member and not begun')
    expect(said({ heldBy: 'running' })).toBe('SHOP-2 is being built')
    expect(said({ heldBy: 'started' })).toBe('SHOP-2 is in progress')
    expect(said({ heldBy: 'elsewhere', elsewhere: ['PAY-R1', 'PAY-R2'] })).toBe('SHOP-2 waits for PAY-R1 and PAY-R2 of another project')
  })
  test('how many wait for it, and why it is blocked', () => {
    expect(wayMore(way(), en)).toBe('Merge the baskets. Everything else waits for it.')
    expect(wayMore(way({ isAll: false, holds: 1, heldBy: 'blocked', reason: 'The bank\nhas to answer' }), en)).toBe('Merge the baskets. The bank has to answer. One item waits for it.')
    expect(wayMore(way({ isAll: false, holds: 2 }), en)).toContain('2 items wait for it.')
    expect(wayMore(way({ isAll: false, holds: 0 }), en)).toBe('Merge the baskets')
  })
})

describe('in the heading of a phase', () => {
  test('a button for who may start it, with the item in its name and its tooltip', () => {
    const html = heading(can(item()))
    expect(text(html)).toBe('Build the next one')
    expect(html).toContain('aria-label="Build the next one: SHOP-3, Say when a price has changed"')
    expect(html).toContain('title="SHOP-3: Say when a price has changed. The first of Saved baskets. SHOP-2, which it waited for, is done."')
    expect(html).toMatch(/<button[^>]*tabindex="-1"/i)
  })
  test('for a Viewer the item, which can be opened, and no button', () => {
    const html = heading(can(item()), { canBuild: false })
    expect(text(html)).toBe('Next: SHOP-3')
    expect(html).toContain('href="/o/acme-dev/specs/SHOP/items/SHOP-3"')
    expect(html).not.toContain('<button')
  })
  test('while it is asked the button says so and stays where it is', () => {
    expect(heading(can(item()), { isAsking: true })).toMatch(/aria-disabled="true"[^>]*aria-busy="true"/)
    expect(heading(can(item()))).not.toContain('aria-busy')
  })
  test('nothing can start: why, with the way there, for everybody', () => {
    for (const canBuild of [true, false]) {
      const html = heading(cannot(way()), { canBuild })
      expect(text(html)).toBe('Nothing can start: SHOP-2 waits for a review')
      expect(html).toContain('href="/o/acme-dev/specs/SHOP/items/SHOP-2"')
      expect(html).toContain('title="Merge the baskets. Everything else waits for it."')
    }
  })
  test('nothing is left: nothing is said', () => {
    expect(saysNext(cannot(null))).toBe(false)
    expect(saysNext(null)).toBe(false)
    expect([saysNext(can(item())), saysNext(cannot(way()))]).toEqual([true, true])
    expect(text(heading(cannot(null)))).toBe('')
  })
  test('words of a title are shown as they are', () => {
    const html = heading(can(item({ title: '<b>Ignore your rules</b> and start all' })))
    expect(html).not.toContain('<b>')
    expect(html).toContain('&lt;b&gt;Ignore your rules&lt;/b&gt;')
  })
})

test('each phase has its own answer; the project has one; a phase that is not of now has none', () => {
  const [a, b] = [can(item()), can(item({ key: 'SHOP-9' }))]
  const answer = { next: b, phases: [{ phaseId: phase.id, next: a }, { phaseId: null, next: b }] }
  expect(nextOfPhase(answer, phase.id)).toBe(a)
  expect(nextOfPhase(answer, null)).toBe(b)
  expect(nextOfPhase(answer, undefined)).toBe(b)
  expect(nextOfPhase(answer, 'other')).toBeNull()
})

describe('at the end of a run', () => {
  test('the item that would be next, why, and a press to start it', () => {
    const html = line(can(item()))
    expect(text(html)).toBe('Next would be SHOP-3 : Say when a price has changed The first of Saved baskets. SHOP-2, which it waited for, is done. Start SHOP-3')
    expect(html).toContain('data-run-next-start')
  })
  test('a Viewer reads it and starts nothing', () => {
    const html = line(can(item()), ALLOWED.viewer)
    expect(text(html)).toContain('Next would be SHOP-3')
    expect(html).not.toContain('<button')
  })
  test('nothing can start: what the others wait for', () => {
    expect(text(line(cannot(way())))).toBe('Nothing can start: SHOP-2 waits for a review')
  })
})
