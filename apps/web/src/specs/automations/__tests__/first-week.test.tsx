/**
 * SWI-1, "The first week together": which automations stand with a tick where a run is approved, that none is ticked by itself, what each and
 * all of them cost in a month, and that one that cannot be switched on is said and stops nobody else.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type AutomationLine, type AutomationOfferId } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { FirstWeek, firstWeekOf, FirstWeekSaid, switchOnFirstWeek, type FirstWeekLine } from '../FirstWeek'

const line = (id: AutomationLine['id'], over: Partial<AutomationLine> = {}, usd: number | null = 4) =>
  ({
    id,
    on: false,
    missing: null,
    adminsOnly: id === 'build',
    plan: { maxCostUsdPerRun: 0.5, maxRunsPerDay: 50, monthUsd: 20, firstCheck: id === 'compare' ? { documents: 30, estimatedCostUsd: 1.5 } : null },
    ...(id === 'sort' || id === 'design' || id === 'compare' ? { month: { cost: { each: 0.1, runs: 40, usd, basis: 'usual', mostUsd: 20, withoutPrice: false }, would: { runs: 0, usd: 0 } } } : {}),
    ...over,
  }) as AutomationLine
const ALL = (['sort', 'decide', 'build', 'compare', 'design', 'weekly'] as const).map((id) => line(id))
const may = { canManage: true, canSetRisky: false }
const three = firstWeekOf({ lines: ALL, ...may })
const show = (lines: readonly FirstWeekLine[], chosen: AutomationOfferId[] = []) => render(<FirstWeek lines={lines} chosen={new Set(chosen)} onChoose={() => undefined} />)

describe('what stands there', () => {
  test('the three that are offered, and only for who may, while they are off and nothing is missing', () => {
    expect(three.map((l) => l.id)).toEqual(['compare', 'design', 'sort'])
    expect(firstWeekOf({ lines: ALL, canManage: false, canSetRisky: false })).toEqual([])
    const some = ALL.map((l) => (l.id === 'sort' ? { ...l, on: true } : l.id === 'design' ? { ...l, missing: 'ai' as const } : l))
    expect(firstWeekOf({ lines: some, ...may }).map((l) => l.id)).toEqual(['compare'])
    expect(firstWeekOf({ lines: ALL.map((l) => ({ ...l, adminsOnly: true })), ...may })).toEqual([])
    // with the switch specs.full_depth off the server names no month
    expect(firstWeekOf({ lines: ALL.map(({ month: _, ...l }) => l), ...may })).toEqual([])
    expect(show([])).toBe('')
  })

  test('none is ticked by itself, and each says what it does, what a month costs and what it starts with', () => {
    const html = show(three)
    expect(html.match(/type="checkbox"/g)).toHaveLength(3)
    expect(html).not.toMatch(/ checked/)
    const text = textOf(html)
    for (const words of [en('specs.automations.lines.compare.name'), en('specs.automations.offers.design.what'), 'This would cost about $4 a month.', 'It starts with a check of 30 pages, about $1.50.', 'It costs extra']) expect(text).toContain(words)
    expect(text).not.toContain('Together')
    expect(textOf(show(firstWeekOf({ lines: [line('sort', {}, null)], ...may })))).toContain(en('specs.automations.offers.cost.unknown'))
  })

  test('two ticks and more have a sum, unless nobody knows one of them', () => {
    expect(textOf(show(three, ['sort']))).not.toContain('Together')
    expect(textOf(show(three, ['sort', 'design', 'compare']))).toContain('Together about $12 a month, beside this run.')
    expect(textOf(show(firstWeekOf({ lines: [line('sort', {}, null), line('design')], ...may }), ['sort', 'design']))).not.toContain('Together')
  })
})

describe('after the run has started', () => {
  test('each ticked one is switched on; one that does not go is said and stops nobody', async () => {
    const called: unknown[] = []
    const client = {
      call: (route: string, input: { params: { lineId: string }; body: unknown }) => {
        called.push([route, input.params, input.body])
        return input.params.lineId === 'design' ? Promise.reject(new PlatformApiError({ status: 409, code: 'conflict', message: 'x', details: { reason: 'needs_ai' } })) : Promise.resolve({})
      },
    } as unknown as SpecsClient
    const answers = await switchOnFirstWeek(client, { orgId: 'o', projectId: 'p' }, new Set(['sort', 'design', 'compare']))
    expect(called).toEqual((['compare', 'design', 'sort'] as const).map((lineId) => ['specs.automations.switchLine', { orgId: 'o', projectId: 'p', lineId }, { on: true }]))
    expect(answers.map((a) => [a.line, a.problem === null])).toEqual([['compare', true], ['design', false], ['sort', true]])
    const text = textOf(render(<FirstWeekSaid answers={answers} orgSlug="acme-dev" projectKey="SHOP" />))
    expect(text).toContain(`“${en('specs.automations.lines.compare.name')}” and “${en('specs.automations.lines.sort.name')}” are switched on, too.`)
    expect(text).toContain(`The run has started, but “${en('specs.automations.lines.design.name')}” could not be switched on: `)
    expect(render(<FirstWeekSaid answers={[]} orgSlug="acme-dev" projectKey="SHOP" />)).toBe('')
  })
})
