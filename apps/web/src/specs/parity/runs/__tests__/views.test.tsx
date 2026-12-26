/** RPL-6: what the page of the compared runs shows: the count, the kinds of differences for editors and readers, the days, the rules. */
import { describe, expect, test } from 'bun:test'
import { createElement, type ComponentProps } from 'react'
import type { FlagKey, RunGroup } from '@nexgile/platform-client'
import { render, textOf } from '../../../__tests__/fixtures'
import { askForReasonsShown } from '../ask-agent'
import { GroupList, QuietCount, RuleList, RunTable } from '../parts'
import { G, group, rule, run, runs } from './fixtures'

const nothing = () => {}
const EVIL = '<img src=x onerror=alert(1)>'
const list = (groups: RunGroup[], over: Partial<ComponentProps<typeof GroupList>> = {}) =>
  render(createElement(GroupList, { groups, mayEdit: true, busy: false, ticked: new Set<string>(), orgSlug: 'acme', projectKey: 'SHOP', oldKey: 'OLD', onTick: nothing, onDecide: nothing, onRows: nothing, onReopen: nothing, ...over }))

describe('the kinds of differences', () => {
  test('says the field, the values, the numbers and the group, and offers the decision with the name of the kind', () => {
    const html = list([group()])
    const text = textOf(html)
    expect(text).toContain('Shipping cost , old 4.90, new 0.00')
    expect(text).toContain('48 differences, 48 cases, all in group AT')
    expect(text).toContain('First seen on')
    expect(html).toContain('aria-label="Decide: Shipping cost, old 4.90, new 0.00"')
    expect(html).toContain('aria-label="Choose Shipping cost, old 4.90, new 0.00"')
    expect(html).toContain('data-runs-show-rows')
    expect(html).not.toContain('data-runs-reopen')
  })
  test('a reader decides nothing, and still opens the rows', () => {
    const html = list([group(), group({ id: G.tax, state: 'old_wrong' })], { mayEdit: false })
    for (const none of ['type="checkbox"', 'data-runs-decide', 'data-runs-reopen']) expect(html).not.toContain(none)
    expect([...html.matchAll(/data-runs-show-rows/g)]).toHaveLength(2)
    // once its run is deleted there are no rows to show
    expect(list([group({ runId: null })])).not.toContain('data-runs-show-rows')
  })
  test('what the agent suggests is marked as a suggestion, and goes once somebody decided', () => {
    const suggestion = { state: 'expected' as const, reason: `${EVIL} is free now`, itemId: null, at: '2026-12-21T05:00:00.000Z' }
    const html = list([group({ suggestion })])
    expect(textOf(html)).toContain('The agent suggests: Expected.')
    expect(html).not.toContain('<img')
    expect(list([group({ suggestion, state: 'new_wrong' })])).not.toContain('data-runs-suggestion')
  })
  test('a decided kind has its state, its bug and who decided; one that is open again says why', () => {
    const by = { id: G.note, name: 'Eddie Editor' }
    const html = list([group({ state: 'new_wrong', bug: { id: G.note, number: 12, resolved: false }, by, at: '2026-12-21T05:00:00.000Z', note: 'Two\nlines' })])
    expect(textOf(html)).toContain('The new system is wrong')
    expect(html).toContain('href="/o/acme/specs/SHOP/tests/bugs/12"')
    expect(html).toContain('data-runs-reopen')
    expect(html).not.toContain('type="checkbox"')
    expect(textOf(list([group({ again: 'rule_over' })]))).toContain('No expected difference covers all of it any more')
    expect(textOf(list([group({ again: 'bug_resolved' })]))).toContain('The bug is closed, but the difference is still there')
    expect(textOf(list([group({ again: 'rule_stays' })]))).toContain("The old system's rule stays as it is")
    const named = [group({ state: 'old_wrong', point: { id: G.note, number: 4, stays: false }, by, at: '2026-12-21T05:00:00.000Z' })]
    expect(list(named)).toContain('href="/o/acme/specs/OLD/open-points/OP-4"')
    // somebody who cannot read the old project gets the number and no way there
    expect(list(named, { oldKey: null })).not.toContain('open-points')
    expect(textOf(list(named, { oldKey: null }))).toContain('OP-4')
    // somebody looked and does not know: it still waits
    expect(list([group({ state: 'unknown', note: 'Asked the warehouse.', by, at: '2026-12-21T05:00:00.000Z' })])).toContain('data-runs-decide')
  })
})

describe('the count of runs without a new difference', () => {
  const count = (over: Parameters<typeof runs>[0] = {}) => render(createElement(QuietCount, { runs: runs(over), busy: false, onGoal: nothing }))
  test('is a sentence with the goal, and says when it is reached and what still waits', () => {
    expect(textOf(count())).toContain('7 of 10 runs in a row without a new difference')
    expect(count()).not.toContain('data-runs-reached')
    const reached = count({ quiet: { count: 12, since: '2026-12-09' }, openInAll: 2 })
    expect(textOf(reached)).toContain('Reached.')
    expect(textOf(reached)).toContain('2 kinds of differences still wait for a decision.')
    expect(reached).toContain('width:100%')
    expect(textOf(count({ quiet: { count: 1, since: '2026-12-20' }, goal: 1, openInAll: 0 }))).toContain('1 of 1 run in a row')
  })
  test('only an editor changes the goal', () => {
    expect(count()).toContain('data-runs-set-goal')
    expect(count({ mayEdit: false })).not.toContain('data-runs-set-goal')
  })
})

describe('by day', () => {
  const table = (over: Partial<ComponentProps<typeof RunTable>> = {}) => render(createElement(RunTable, { runs: [run()], runsInAll: 1, mayEdit: true, busy: false, onDelete: nothing, onRows: nothing, ...over }))
  test('has the numbers of each run, who sent it, and how often it was replaced', () => {
    const html = table({ runs: [run({ replaced: 2 })] })
    expect(Object.fromEntries([...html.matchAll(/data-runs-of="(\w+)"[^>]*>(.*?)<\/td>/gs)].map((m) => [m[1], textOf(m[2]!).replace(/^[^:]*:\s*/, '')]))).toEqual({ cases: '10,000', equal: '7,010', expected: '2,950', known: '1', fresh: '49', open: '2' })
    expect(textOf(html)).toContain('Eddie Editor')
    expect(textOf(html)).toContain('Replaced 2 times.')
  })
  test('offers the rows only while they are kept, and the deletion only to editors', () => {
    expect(table()).toContain('data-runs-run-rows')
    expect(table({ runs: [run({ kept: false })] })).not.toContain('data-runs-run-rows')
    expect(table({ runs: [run({ rows: 0, expected: 0, known: 0, fresh: 0 })] })).not.toContain('data-runs-run-rows')
    expect(table({ mayEdit: false })).not.toContain('data-runs-delete-run')
  })
  test('begins with two weeks', () => {
    const many = Array.from({ length: 20 }, (_, n) => run({ id: crypto.randomUUID(), day: `2026-12-${String(20 - n).padStart(2, '0')}` }))
    const html = table({ runs: many, runsInAll: 40 })
    expect([...html.matchAll(/data-runs-run="/g)]).toHaveLength(14)
    expect(textOf(html)).toContain('Show 6 earlier runs')
  })
})

describe('the expected differences', () => {
  const rules = (over: Partial<ComponentProps<typeof RuleList>> = {}) => render(createElement(RuleList, { rules: [rule()], day: '2026-12-20', mayEdit: true, busy: false, onChange: nothing, onDelete: nothing, ...over }))
  test('says when it holds, for which groups, why, for what, and how much it covers', () => {
    const text = textOf(rules({ rules: [rule({ groups: ['AT', 'DE'], until: '2027-01-31' })] }))
    for (const words of ['Total : equal when rounded to 1 place, only in group AT or DE', 'Rounded per line now.', 'Covers 2,950 differences of the newest run', 'Holds until', 'Belongs to Invoices', 'Eddie Editor']) expect(text).toContain(words)
  })
  test('one that has ended says so; an item that the person cannot read stays unnamed', () => {
    const html = rules({ rules: [rule({ until: '2026-12-19', item: { id: G.note, name: null } })] })
    expect(html).toContain('data-over')
    expect(textOf(html)).toContain('Ended on')
    expect(textOf(html)).not.toContain('Covers')
    expect(textOf(html)).toContain('Belongs to a feature you cannot read')
    expect(rules({ rules: [rule({ until: '2026-12-20' })] })).not.toContain('data-over')
  })
  test('is text, and only editors change it', () => {
    const html = rules({ rules: [rule({ field: EVIL, reason: EVIL })], mayEdit: false })
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<button')
  })
})

test('the agent is asked only by an editor, for something undecided, with every switch on', () => {
  const on = (off?: FlagKey) => (_org: string, key: FlagKey) => key !== off
  expect(askForReasonsShown('o', runs(), on())).toBe(true)
  expect(askForReasonsShown('o', runs({ mayEdit: false }), on())).toBe(false)
  expect(askForReasonsShown('o', runs({ openInAll: 0 }), on())).toBe(false)
  for (const key of ['specs.agent_chat', 'specs.agent_writes', 'specs.parity_runs'] as const) expect(askForReasonsShown('o', runs(), on(key))).toBe(false)
})
