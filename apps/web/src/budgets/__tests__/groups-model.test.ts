/** CTL-2: the words, forms and refusals of budgets of groups, of asking for more, and of the report. */
import { describe, expect, test } from 'bun:test'
import { BUDGET_AMOUNT_MAX_USD, BUDGET_PERIODS, BUDGET_REPORT_BY, PlatformApiError, type GroupBudget } from '@nexgile/platform-client'
import { i18n } from '../../specs/__tests__/fixtures'
import {
  amountProblem, askBody, askedWords, askProblem, askProblems, budgetOfEnd, groupCreateBody, groupFormOf, groupProblem, groupProblems, groupUpdateBody, howWords, lessOf, lineName, newAskForm, newGroupForm, outcomeWords, reloadedGroupForm,
  reportMonths, untilWords, wholeOf, whoseWords, type OwnAskBudget,
} from '../groups-model'

const say = (key: string, values?: Record<string, string | number>) => i18n.t(key, values) as string
/** Without the marks that keep the direction of a name apart. */
const plain = (text: string) => text.replace(/[\u2066-\u2069]/g, '')
const G = '01a00000-0000-7000-8000-000000000001'
const budget = (over: Partial<GroupBudget> = {}): GroupBudget => ({
  id: 'b-1', group: { id: G, name: 'Mobile', fromDirectory: false }, people: 6, share: 'shared', work: 'all', period: 'month', amountUsd: 600, raisedUsd: 0, warnPercent: 80, usedUsd: 480, holdsFor: 6, warned: 0, ended: 0, monthUsd: 480, state: 'warned',
  owner: { id: 'u-lena', name: 'Lena Lead' }, startedAt: '2026-12-01T00:00:00.000Z', resetsAt: '2027-01-01T00:00:00.000Z', version: 3, updatedAt: '2026-12-01T00:00:00.000Z', ...over,
})
const own = (over: Partial<OwnAskBudget> = {}): OwnAskBudget => ({ scope: 'person', group: null, work: 'all', period: 'day', budgetId: 'b-2', amountUsd: 25, state: 'ended', lastDay: '2026-12-31', resetsAt: '2027-01-01T00:00:00.000Z', decides: ['Adam Admin'], canAsk: true, atOnceUsd: null, waiting: null, ...over })
const refused = (code: string, details?: unknown, status = 409) => new PlatformApiError({ status, code: code as never, message: 'no', details })

describe('the words', () => {
  test('how a budget counts, for each period, and what its bar is measured against', () => {
    expect(BUDGET_PERIODS.map((period) => howWords(budget({ period }), 'en', say))).toEqual(['Shared, 600 a day', 'Shared, 600 a week', 'Shared, 600 a month'])
    expect(BUDGET_PERIODS.map((period) => howWords(budget({ share: 'each', amountUsd: 40, period }), 'en', say))).toEqual(['40 a day for each', '40 a week for each', '40 a month for each'])
    expect(wholeOf(budget({ raisedUsd: 20 }))).toBe(620)
    expect(wholeOf(budget({ share: 'each', amountUsd: 40, people: 6, holdsFor: 4 }))).toBe(160)
  })
  test('whose budget a request is about, for whoever decides and for whoever asked', () => {
    expect([{ scope: 'person' as const, group: null }, { scope: 'group' as const, group: { id: G, name: 'Mobile' } }, { scope: 'organization' as const, group: null }].map((a) => plain(whoseWords(a, say)))).toEqual(['their own budget', 'what Mobile shares', "the organisation's budget"])
    for (const scope of ['person', 'group', 'organization'] as const) for (const period of BUDGET_PERIODS) {
      const words = plain(askedWords(own({ scope, period, group: scope === 'group' ? { id: G, name: 'Mobile' } : null }), say))
      expect(words).not.toContain('web.budgets')
      expect(words.includes('Mobile')).toBe(scope === 'group')
    }
    expect(plain(askedWords(own({ work: 'cloud_run' }), say))).toContain(say('web.budgets.work.cloud_run'))
  })
  test('until when: tonight, or the day, where the budgets are', () => {
    const now = Date.parse('2026-12-30T23:30:00Z')
    // it is the 31st in Berlin already
    expect(untilWords('2026-12-31', 'Europe/Berlin', now, 'en', say)).toBe('until tonight')
    expect(untilWords('2026-12-31', 'UTC', now, 'en', say)).toBe('until Dec 31, 2026')
  })
  test('what became of a request', () => {
    const of = (over: object) => outcomeWords({ state: 'waiting', grantedUsd: null, amountUsd: 20, isOver: false, ...over }, 'en', say).words
    expect([of({}), of({ isOver: true }), of({ state: 'granted', grantedUsd: 20 }), of({ state: 'granted', grantedUsd: 10 }), of({ state: 'refused' }), of({ state: 'withdrawn' })]).toEqual(['Waits', 'Nobody answered', 'Yes, 20', '10 of 20', 'No', 'Taken back'])
  })
  test('the smaller amount that a button offers', () => {
    expect([20, 15, 3, 2, 1, 0.05, 0.02, 0.01].map(lessOf)).toEqual([10, 7, 1, 1, 0.5, 0.02, 0.01, null])
  })
  test('the lines of the report', () => {
    const name = (line: object, by: (typeof BUDGET_REPORT_BY)[number]) => lineName({ kind: 'named', name: null, isGone: false, ...line } as never, by, say)
    for (const by of BUDGET_REPORT_BY) expect([by, name({ kind: 'none' }, by).name]).toEqual([by, expect.not.stringContaining('web.') as never])
    expect(name({ name: 'cloud_run' }, 'work')).toEqual({ name: say('web.budgets.work.cloud_run'), isTyped: false })
    // a repository, and a person, whose name is that of a kind of work or of something every object has
    expect(name({ name: 'chat' }, 'person')).toEqual({ name: 'chat', isTyped: true })
    expect(name({ name: 'constructor' }, 'work')).toEqual({ name: 'constructor', isTyped: true })
    expect(name({ isGone: true }, 'person').name).not.toBe(name({ isGone: true }, 'group').name)
    expect([name({ kind: 'running' }, 'model').name, name({ kind: 'not_reported' }, 'model').name].join()).not.toContain('web.')
  })
  test('the months to choose from begin with the one that goes on, where the budgets are', () => {
    const months = reportMonths(Date.parse('2026-12-31T23:30:00Z'), 'Europe/Berlin', 'en', 14)
    expect([months.length, months[0]!.month, months[1]!.month, months.at(-1)!.month]).toEqual([14, '2027-01', '2026-12', '2025-12'])
    expect(reportMonths(Date.parse('2026-12-31T23:30:00Z'), 'UTC', 'en')[0]).toMatchObject({ month: '2026-12', name: 'December 2026' })
  })
})

describe('the form of a group', () => {
  const group = { id: G, name: 'Mobile', fromDirectory: false }
  test('what is missing or wrong stands at its field; what is sent for a new one', () => {
    expect(Object.keys(groupProblems(newGroupForm(), 'en')).sort()).toEqual(['amount', 'group'])
    expect(groupProblems({ ...newGroupForm(), group, amount: '0' }, 'en')).toEqual({})
    for (const warn of ['', '0', '101', 'x']) expect(Object.keys(groupProblems({ ...newGroupForm(), group, amount: '5', warn }, 'en'))).toEqual(['warn'])
    expect(amountProblem(String(BUDGET_AMOUNT_MAX_USD + 1), 'en')?.key).toBe('web.budgets.form.amountTooHigh')
    expect([amountProblem('0', 'en', true)?.key, amountProblem('', 'en', true)?.key, amountProblem('', 'en')?.key]).toEqual(['web.budgets.form.amountWrong', 'web.budgets.form.amountWrong', 'web.budgets.form.amountMissing'])
    expect([amountProblem('40,50', 'en'), amountProblem('1,500', 'en')?.key]).toEqual([null, 'common.number.twoWays'])
    expect(groupCreateBody({ ...newGroupForm(), group, share: 'each', amount: ' 40,50 ', period: 'day' }).amountUsd).toBe(40.5)
    expect(groupCreateBody({ ...newGroupForm(), group, share: 'each', amount: ' 40.50 ', period: 'day', owner: { userId: 'u', name: 'L' } })).toEqual({ groupId: G, share: 'each', work: 'all', period: 'day', amountUsd: 40.5, warnPercent: 80, ownerId: 'u' })
  })
  test('a change sends what changed, and nothing when nothing did; after somebody else saved it is theirs with this on top', () => {
    const was = budget()
    const form = groupFormOf(was)
    expect(groupUpdateBody(form, was)).toBeNull()
    expect(groupUpdateBody({ ...form, amount: '700', owner: null }, was)).toEqual({ expectedVersion: 3, amountUsd: 700, ownerId: null })
    const now = budget({ version: 4, amountUsd: 650, warnPercent: 90, owner: null })
    const again = reloadedGroupForm({ ...form, amount: '700' }, was, now)
    expect([again.amount, again.warn, again.owner]).toEqual(['700', '90', null])
    expect(groupUpdateBody(again, now)).toEqual({ expectedVersion: 4, amountUsd: 700 })
  })
  test('a refusal says what to do: the group is gone, the person left', () => {
    expect(groupProblem(refused('validation_failed', [{ path: 'body.groupId', message: 'x' }], 400)).key).toBe('web.budgets.groups.form.groupGone')
    expect(groupProblem(refused('validation_failed', [{ path: 'body.ownerId', message: 'x' }], 400)).key).toBe('web.budgets.form.personGone')
    expect(say(groupProblem(refused('limit_reached', { limit: 'group_budgets', max: 2_000 })).key, groupProblem(refused('limit_reached')).values)).toBe('There are 2,000 budgets for groups, and no more fit. Remove one that nobody needs.')
    for (const reason of ['version_conflict', 'budget_exists']) expect(say(groupProblem(refused('conflict', { reason })).key)).not.toContain('web.')
  })
})

describe('asking', () => {
  test('the form begins with what the rule gives, else with 20, until tonight; a day after the end of the budget is wrong', () => {
    expect(newAskForm(own(), '2026-12-31')).toEqual({ amount: '20', until: '2026-12-31', reason: '' })
    expect(newAskForm(own({ atOnceUsd: 7.5 }), '2026-12-31').amount).toBe('7.5')
    const form = newAskForm(own(), '2026-12-30')
    const problems = (over: object) => Object.keys(askProblems({ ...form, ...over }, { lastDay: '2026-12-31' }, '2026-12-30', 'en'))
    expect([problems({}), problems({ amount: '0' }), problems({ until: '2027-01-01' }), problems({ until: '2026-12-29' }), problems({ until: '' })]).toEqual([[], ['amount'], ['until'], ['until'], ['until']])
  })
  test('what is sent names the group of what is shared, and of nothing else', () => {
    const form = { amount: '20', until: '2026-12-31', reason: '  The release\nis tonight ' }
    expect(askBody(form, own())).toEqual({ scope: 'person', work: 'all', period: 'day', amountUsd: 20, untilDay: '2026-12-31', reason: 'The release\nis tonight' })
    expect(askBody(form, own({ scope: 'group', group: { id: G, name: 'Mobile' }, work: 'chat', period: 'month' }))).toMatchObject({ scope: 'group', groupId: G, work: 'chat', period: 'month' })
    // what each of a group has is the person's own
    expect(askBody(form, own({ group: { id: G, name: 'Mobile' } }))).not.toHaveProperty('groupId')
  })
  test('each refusal has its words, and the second one who decides reads what was said', () => {
    const request = { id: 'r-1' }
    for (const reason of ['no_such_budget', 'asked_already', 'nobody_decides', 'answered_already', 'over']) expect(say(askProblem(refused('conflict', { reason, request })).key)).not.toContain('web.')
    expect(askProblem(refused('conflict', { reason: 'answered_already', request })).answered).toMatchObject(request)
    expect(askProblem(refused('forbidden', { reason: 'own_request' }, 403)).key).toBe('web.budgets.asks.problem.own')
    expect(askProblem(refused('feature_disabled', undefined, 403)).key).toBe('web.budgets.switchedOff')
    expect(askProblem(refused('not_found', undefined, 404)).key).toBe('web.budgets.asks.problem.gone')
    expect(say(askProblem(new TypeError('fetch failed')).key)).not.toContain('web.')
  })
  test('which budget the end in a chat is about, also when an older workspace calls that of a group the own one', () => {
    const [mine, group] = [own(), own({ scope: 'group', group: { id: G, name: 'Mobile' }, budgetId: 'b-3' })]
    const end = { scope: 'group', work: 'all', period: 'day' }
    expect(budgetOfEnd({ budgets: [mine, group] }, end)).toBe(group)
    expect(budgetOfEnd({ budgets: [mine, group] }, { ...end, scope: 'person' })).toBe(mine)
    expect(budgetOfEnd({ budgets: [{ ...mine, state: 'ok' }, group] }, { ...end, scope: 'person' })).toBe(group)
    const fine = { ...mine, state: 'ok' as const }
    expect(budgetOfEnd({ budgets: [fine, { ...group, state: 'ok' }] }, { ...end, scope: 'person' })).toBe(fine)
    expect(budgetOfEnd({ budgets: [mine] }, { ...end, period: 'month' })).toBeNull()
    expect(budgetOfEnd({ budgets: [mine] }, end)).toBeNull()
  })
})
