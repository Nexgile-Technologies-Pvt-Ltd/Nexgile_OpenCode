/** CTL-1: what the pages show of the budgets: Settings > Usage and plan for owners and admins, Account > Usage for everybody. */
import { describe, expect, test } from 'bun:test'
import type { Budget, BudgetList, OwnBudgets } from '@nexgile/platform-client'
import { OwnUse } from '../../account/UsageTab'
import { render, textOf } from '../../specs/__tests__/fixtures'
import { BudgetsView } from '../BudgetsCard'

const DAY_END = new Date(Date.UTC(2099, 0, 2)).toISOString()
const each: Budget = {
  id: 'b-each', scope: 'each_person', user: null, work: 'all', period: 'day', amountUsd: 25, warnPercent: 80, usedUsd: 19.4, forecastUsd: null, state: 'ok',
  people: { active: 9, warned: 0, ended: 0 }, startedAt: '2099-01-01T00:00:00.000Z', resetsAt: DAY_END, version: 1, updatedAt: '2099-01-01T00:00:00.000Z',
}
const month: Budget = { ...each, id: 'b-month', scope: 'organization', period: 'month', amountUsd: 2000, usedUsd: 1412, forecastUsd: 1960, people: null }
const automations: Budget = { ...month, id: 'b-auto', work: 'automation', amountUsd: 300, usedUsd: 266, forecastUsd: null, state: 'warned' }
const mia: Budget = { ...each, id: 'b-mia', scope: 'person', user: { id: 'u-mia', name: 'Mia Member' }, amountUsd: 60, usedUsd: 22.1, people: null }
const list = (of: Partial<BudgetList> = {}): BudgetList => ({
  budgets: [month, each, automations],
  exceptions: 1,
  month: { usedUsd: 1412, forecastUsd: 1960, startedAt: '2099-01-01T00:00:00.000Z', resetsAt: DAY_END, byWork: [{ work: 'chat', usedUsd: 812 }, { work: 'automation', usedUsd: 266 }, { work: 'scan', usedUsd: 0 }] },
  near: [],
  withoutPrice: [],
  unreportedUsd: 0,
  timeZone: 'Europe/Berlin',
  ...of,
})
type Way = (() => void) | null
const people = { search: '', onSearch() {}, isLoading: false, failed: null as Way, more: null as Way, isLoadingMore: false }
const view = (of: { list?: BudgetList; exceptions?: Budget[]; people?: Partial<typeof people>; mayManage?: boolean } = {}) => {
  const press = of.mayManage === false ? null : () => {}
  return render(<BudgetsView list={of.list ?? list()} exceptions={of.exceptions ?? [mia]} people={{ ...people, ...of.people }} onChange={press} onRemove={press} onAddMonth={press} />)
}

/** Without what stands under a name on a phone only. */
const wide = (markup: string) => markup.replace(/<span[^>]*data-budget-narrow="">[^<]*(<span class="block">[^<]*<\/span>)?<\/span>/g, '')

describe('Settings > Usage and plan', () => {
  test("the organisation's month, then each person, the exceptions and the kinds of work, in the order of the drawing", () => {
    const text = textOf(view())
    expect(text).toContain('The organisation, this month Change 1,412 of 2,000 US dollars · forecast 1,960 Warning at 80 %')
    expect(text).toContain('Chats 812 Automations 266')
    expect(text).not.toContain('Scans')
    expect(text).toContain('Budget for Amount Used At the end')
    const rows = [...wide(view()).matchAll(/<tr[^>]*data-budget="([^"]+)".*?<\/tr>/gs)].map(([row, id]) => [id, textOf(row!)])
    expect(rows.map(([id]) => id)).toEqual(['b-each', 'b-mia', 'b-auto'])
    expect(rows[0]![1]).toStartWith('Each person 25 a day most 19.40 Stops new on')
    expect(rows[1]![1]).toStartWith('Mia Member Exception 60 a day 22.10 Stops')
    expect(rows[2]![1]).toStartWith('Automations 300 a month 266 warned Stops')
  })

  test('what a person reads at the end is what the chat says, for the amount that each person has', () => {
    const text = textOf(view())
    expect(text).toContain('What a person reads at the end Your 25 US dollars for today are used. The step was finished, and nothing is lost.')
    expect(textOf(view({ list: list({ budgets: [month] }), exceptions: [] }))).toContain("The organisation's budget for this month is used.")
    expect(textOf(view({ list: list({ budgets: [], exceptions: 0 }), exceptions: [] }))).not.toContain('What a person reads at the end')
  })

  test('nothing there yet: what was used is shown all the same, and the page says what to do first', () => {
    const empty = list({ budgets: [], exceptions: 0 })
    const text = textOf(view({ list: empty, exceptions: [] }))
    expect(text).toContain('1,412 US dollars used, no budget · forecast 1,960')
    expect(text).toContain('Set a budget')
    expect(text).toContain('Add one for each person')
    const toRead = textOf(view({ list: empty, exceptions: [], mayManage: false }))
    expect(toRead).not.toContain('Set a budget')
    expect(toRead).toContain('No other budget yet.')
  })

  test('whoever may only read has no button; whoever may change has two for each line, each with the name of its budget', () => {
    expect(view({ mayManage: false })).not.toContain('<button')
    expect(view()).toContain('aria-label="Change the budget: Mia Member"')
    expect(view()).toContain('aria-label="Remove the budget: Mia Member"')
  })

  test('who comes near, how many of each person are there, and an exception without a limit', () => {
    const near = [{ user: { id: 'u-1', name: 'Eddie Editor' }, budgetId: 'b-each', work: 'all' as const, period: 'day' as const, amountUsd: 25, usedUsd: 25.1, state: 'ended' as const, resetsAt: DAY_END }]
    const markup = view({ list: list({ near, budgets: [month, { ...each, people: { active: 9, warned: 2, ended: 1 } }] }), exceptions: [{ ...mia, amountUsd: null }] })
    const text = textOf(wide(markup))
    expect(text).toContain('Who comes near Eddie Editor used up 25.10 of 25 a day · new on')
    expect(text).toContain('most 19.40 2 warned, 1 at the end')
    expect(text).toContain('Mia Member Exception No limit 22.10 Never stops')
    // on a phone the amount stands under the name
    expect(textOf(markup)).toContain('Mia Member Exception No limit No limit 22.10')
    expect(textOf(view())).toContain('Nobody is near the end of their budget.')
  })

  test('models without a price and use that nobody reported are named', () => {
    const text = textOf(view({ list: list({ withoutPrice: ['own-large'], unreportedUsd: 1.2 }) }))
    expect(text).toContain('own-large has no price, so its use counts as nothing.')
    expect(text).toContain('1.20 US dollars are from work that was asked for and never reported')
    expect(view()).not.toContain('data-budgets-unreported')
  })

  test('many exceptions: a search, how many are shown, and the way to more', () => {
    const more = () => {}
    const markup = view({ list: list({ exceptions: 1000 }), people: { more } })
    expect(markup).toContain('type="search"')
    expect(textOf(markup)).toContain('1 of 1,000 exceptions')
    expect(view()).not.toContain('type="search"')
    const nobody = view({ exceptions: [], people: { search: 'zz' } })
    expect(textOf(nobody)).toContain('Nobody with this name has an exception.')
    expect(textOf(view({ people: { failed: more } }))).toContain('The people with an exception could not be read.')
  })

  test('a name is shown as it was typed: markup, umlauts, letters from right to left', () => {
    const named = (name: string) => view({ exceptions: [{ ...mia, user: { id: 'u-x', name } }] })
    expect(named('<b>Jörg</b> 🚀')).toContain('&lt;b&gt;Jörg&lt;/b&gt; 🚀')
    expect(textOf(named('مريم'))).toContain('مريم')
    expect(named('n'.repeat(200))).toContain(`title="${'n'.repeat(200)}"`)
  })
})

describe('Account > Usage', () => {
  const own = (of: Partial<OwnBudgets> = {}): OwnBudgets => ({
    budgets: [{ id: 'b-each', scope: 'each_person', work: 'all', period: 'day', amountUsd: 25, usedUsd: 19.4, state: 'ok', resetsAt: DAY_END }],
    today: { usedUsd: 19.4, byWork: [{ work: 'transcription', usedUsd: 0.4 }, { work: 'chat', usedUsd: 19 }] },
    month: { usedUsd: 120.5, byWork: [{ work: 'chat', usedUsd: 120.5 }] },
    timeZone: 'UTC',
    ...of,
  })
  const text = (of?: Partial<OwnBudgets>) => textOf(render(<OwnUse own={own(of)} />))

  test('how much of what is used, what is left and when it is new; then what it went to, the most expensive first', () => {
    expect(text()).toContain('Everything together Day 19.40 of 25 US dollars, 5.60 left, new on')
    expect(text()).toContain('Today 19.40 Chats 19 Dictation 0.40')
    expect(text()).toContain('This month 120.50 Chats 120.50')
  })

  test('without a budget there is no limit, and what was used is told', () => {
    expect(text({ budgets: [] })).toContain('There is no limit for you.')
    expect(text({ budgets: [{ id: 'b', scope: 'person', work: 'all', period: 'day', amountUsd: null, usedUsd: 3, state: 'ok', resetsAt: DAY_END }] })).toContain('There is no limit for you.')
    expect(text({ budgets: [], today: { usedUsd: 0, byWork: [] } })).toContain('Today 0 Nothing yet.')
  })

  test("of the organisation's budget a person learns only that it is used up", () => {
    const org = (state: 'ok' | 'ended') => ({ id: 'o', scope: 'organization' as const, work: 'automation' as const, period: 'month' as const, amountUsd: null, usedUsd: null, state, resetsAt: DAY_END })
    expect(text({ budgets: [org('ok')] })).not.toContain('organisation')
    expect(text({ budgets: [org('ended')] })).toContain("The organisation's budget for this month is used. It is the budget for automations; other work goes on. Nothing that costs starts until then: new on")
  })
})
