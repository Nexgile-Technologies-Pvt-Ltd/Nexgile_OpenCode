/** CTL-2: what the page shows of the budgets of groups and of a request, and what Account, Usage shows of asking for more. What pressing does: `apps/web/e2e/group-budgets.e2e.ts`. */
import { describe, expect, test } from 'bun:test'
import type { GroupBudget, OwnAsks as Own, OwnBudgets } from '@nexgile/platform-client'
import { OwnUse } from '../../account/usage/OwnNow'
import { render, textOf } from '../../specs/__tests__/fixtures'
import { GroupTable } from '../GroupsCard'
import { Outcome } from '../RequestsCard'

const DAY_END = new Date(Date.UTC(2099, 0, 2)).toISOString()
const budget = (over: Partial<GroupBudget> = {}): GroupBudget => ({
  id: 'b-1', group: { id: 'g-1', name: 'Mobile', fromDirectory: false }, people: 6, share: 'shared', work: 'all', period: 'month', amountUsd: 600, raisedUsd: 0, warnPercent: 80, usedUsd: 412, holdsFor: 6, warned: 0, ended: 0, monthUsd: 412, state: 'ok',
  owner: { id: 'u-lena', name: 'Lena Lead' }, startedAt: '2099-01-01T00:00:00.000Z', resetsAt: DAY_END, version: 1, updatedAt: '2099-01-01T00:00:00.000Z', ...over,
})
const table = (budgets: GroupBudget[], mayManage = true) => render(<GroupTable budgets={budgets} labelledBy="x" onChange={mayManage ? () => {} : null} onRemove={mayManage ? () => {} : null} />)
/** Without what stands under a name on a phone only. */
const wide = (markup: string) => textOf(markup.replace(/<span class="[^"]*" data-group-narrow="">.*?<\/span><\/span>/g, ''))

describe('the groups', () => {
  test('in the order of the drawing: the group with its people, how it counts, what it used this month, who decides', () => {
    const text = wide(table([budget(), budget({ id: 'b-2', group: { id: 'g-2', name: 'Payments', fromDirectory: true }, people: 9, share: 'each', period: 'day', amountUsd: 40, usedUsd: 96, monthUsd: 911, owner: null, holdsFor: 8, warned: 1, ended: 2 })]))
    expect(text).toContain('Group How it counts Used this month Decides')
    expect(text).toContain('Mobile 6 6 people Shared, 600 a month 412 Lena Lead')
    // how many of them are warned and at their end stands in words, not in a colour alone
    expect(text).toContain('Payments 9 9 people 40 a day for each 911 Day: 96 of 320 1 warned, 2 at the end Who manages budgets')
  })
  test('what was given on top is named; a state is a word; whoever may only read has no buttons', () => {
    const markup = table([budget({ raisedUsd: 20, usedUsd: 620, monthUsd: 620, state: 'ended' })], false)
    expect(markup).toContain('data-group-state="ended"')
    expect(wide(markup)).toContain('Shared, 600 a month with 20 on top for now 620 used up')
    expect(markup).not.toContain('<button')
    expect(table([budget()]).match(/aria-label="[^"]*Mobile[^"]*"/g)).toHaveLength(2)
  })
  test('a name is shown as it was typed: markup, umlauts, an emoji, letters from right to left', () => {
    const name = '<b>Ünï</b> 😀 مرحبا ' + 'x'.repeat(150)
    const markup = table([budget({ group: { id: 'g', name, fromDirectory: false } })])
    expect(markup).not.toContain('<b>')
    expect(textOf(markup)).toContain('Ünï')
    expect(markup).toContain('x'.repeat(150))
  })
  test('what became of a request is a word', () => {
    const of = (over: object) => textOf(render(<Outcome ask={{ state: 'waiting', grantedUsd: null, amountUsd: 20, isOver: false, ...over }} />))
    expect([of({}), of({ state: 'granted', grantedUsd: 10 }), of({ state: 'refused' })]).toEqual(['Waits', '10 of 20', 'No'])
  })
})

describe('a person’s own page', () => {
  const own: OwnBudgets = {
    budgets: [
      { id: 'b-each', scope: 'each_person', group: { id: 'g-1', name: 'Mobile' }, work: 'all', period: 'day', amountUsd: 40, usedUsd: 40, state: 'ended', resetsAt: DAY_END },
      { id: 'b-1', scope: 'group', group: { id: 'g-1', name: 'Mobile' }, work: 'all', period: 'month', amountUsd: 600, usedUsd: 412, state: 'ok', resetsAt: DAY_END },
    ],
    today: { usedUsd: 40, byWork: [{ work: 'chat', usedUsd: 40 }] }, month: { usedUsd: 120, byWork: [{ work: 'chat', usedUsd: 120 }] }, timeZone: 'UTC',
  }
  const about = { group: null, work: 'all' as const, period: 'day' as const, lastDay: '2099-01-01', resetsAt: DAY_END, decides: ['Lena Lead'], canAsk: true, atOnceUsd: null, waiting: null }
  const asks = (over: Partial<Own> = {}): Own => ({ budgets: [{ ...about, scope: 'person', budgetId: 'b-each', amountUsd: 40, state: 'ended' }], asks: [], today: '2099-01-01', timeZone: 'UTC', ...over })
  const page = (of: Own | null) => render(<OwnUse own={own} places={[]} asks={of} orgId="o-1" orgSlug="acme-dev" onShow={() => {}} onChanged={() => {}} />)

  test('says which budget is that of a group, and whether the group shares it', () => {
    const text = textOf(page(null))
    expect(text).toContain('Mobile')
    expect(page(null).match(/data-own-group="g-1"/g)).toHaveLength(2)
    expect(text).not.toContain('Ask for more')
  })
  test('a button at each budget that somebody can raise; while a request waits it says who decides, and there is no second one', () => {
    expect(page(asks()).match(/data-ask-for-more="person"/g)).toHaveLength(1)
    const waiting = asks({
      budgets: [{ ...asks().budgets[0]!, waiting: 'r-1' }],
      asks: [{ id: 'r-1', user: { id: 'me', name: 'Mia' }, scope: 'person', group: null, work: 'all', period: 'day', amountUsd: 20, untilDay: '2099-01-01', until: DAY_END, reason: 'A <b>release</b>', state: 'waiting', grantedUsd: null, byRule: false, answeredBy: null, answeredAt: null, isOver: false, createdAt: '2099-01-01T08:00:00.000Z' }],
    })
    const markup = page(waiting)
    expect(markup).not.toContain('data-ask-for-more')
    expect(markup).toContain('data-ask-waits')
    expect(textOf(markup)).toContain('Lena Lead')
    expect(markup).toContain('data-ask-back')
    expect(markup).not.toContain('<b>')
  })
  test('where nobody could decide there is no button', () => {
    expect(page(asks({ budgets: [{ ...asks().budgets[0]!, canAsk: false, decides: [] }] }))).not.toContain('data-ask-for-more')
  })
})
