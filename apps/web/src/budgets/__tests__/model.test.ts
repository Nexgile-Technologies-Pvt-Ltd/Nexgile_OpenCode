/** CTL-1: the words of a budget, the form that makes and changes one, and what a refused start says. */
import { describe, expect, test } from 'bun:test'
import { BUDGET_PERIODS, SPEND_WORKS, type Budget } from '@nexgile/platform-client'
import { en, i18n } from '../../specs/__tests__/fixtures'
import { settingsProblem } from '../../settings/settings-errors'
import { agentProblem } from '../../specs/agent/model'
import { chatProblem } from '../../specs/agent/chat/model'
import { createProblem } from '../../specs/items/cloud-run-model'
import { specsProblem } from '../../specs/specs-errors'
import { assistantProblem } from '../../studio/assistant/words'
import {
  amountFault, amountOf, amountText, amountWords, budgetProblem, budgetProblems, budgetRows, createBody, formOf, forWords, monthOf, newBudgetForm, PERIOD_KEYS, reloadedForm, renewWords, sameBudget, updateBody, usd, usedPercent, WORK_KEYS, type BudgetForm,
} from '../model'
import { budgetWords } from '../refusal'

const say = (key: string, values?: Record<string, unknown>) => en(key, values)
const MIA = '00000000-0000-4000-8000-000000000011'

let next = 0
const budget = (of: Partial<Budget> = {}): Budget => ({
  id: `00000000-0000-4000-8000-${(++next).toString(16).padStart(12, '0')}`,
  scope: 'each_person',
  user: null,
  work: 'all',
  period: 'day',
  amountUsd: 25,
  warnPercent: 80,
  usedUsd: 19.4,
  forecastUsd: null,
  state: 'ok',
  people: { active: 3, warned: 0, ended: 0 },
  startedAt: '2026-12-31T00:00:00.000Z',
  resetsAt: '2027-01-01T00:00:00.000Z',
  version: 4,
  updatedAt: '2026-12-31T08:00:00.000Z',
  ...of,
})
const mia = (of: Partial<Budget> = {}) => budget({ scope: 'person', user: { id: MIA, name: 'Mia Member' }, amountUsd: 60, usedUsd: 22.1, people: null, ...of })
const refused = (details: Record<string, unknown>, code = 'conflict', status = 409) => ({ code, status, details })

describe('the words', () => {
  test('every kind of work and every period has its own', () => {
    for (const work of SPEND_WORKS) expect(i18n.exists(WORK_KEYS[work])).toBe(true)
    expect(new Set(SPEND_WORKS.map((work) => en(WORK_KEYS[work]))).size).toBe(SPEND_WORKS.length)
    for (const period of BUDGET_PERIODS) for (const key of [PERIOD_KEYS[period].name, PERIOD_KEYS[period].amount]) expect(i18n.exists(key)).toBe(true)
  })

  test('what a budget is for', () => {
    expect(forWords(budget(), say)).toBe('Each person')
    expect(forWords(budget({ work: 'chat' }), say)).toBe('Each person: Chats')
    expect(forWords(budget({ scope: 'organization' }), say)).toBe('The organisation')
    expect(forWords(budget({ scope: 'organization', work: 'automation' }), say)).toBe('Automations')
    expect(forWords(mia(), say)).toBe('Mia Member')
    expect(forWords(mia({ work: 'transcription' }), say)).toBe('Mia Member: Dictation')
    expect(forWords(mia({ user: { id: MIA, name: ' ' } }), say)).toBe('A person without a name')
  })

  test('amounts: without a sign, whole ones without cents, and less than a cent is not nothing', () => {
    expect([0, 0.004, 0.005, 0.05, 19.4, 25, 999.99, 1412.3].map((n) => usd(n, 'en', say))).toEqual(['0', 'under 0.01', '0.01', '0.05', '19.40', '25', '999.99', '1,412'])
    expect(amountWords(budget(), 'en', say)).toBe('25 a day')
    expect(amountWords(budget({ amountUsd: 12.5, period: 'week' }), 'en', say)).toBe('12.50 a week')
    expect(amountWords(budget({ amountUsd: 2000, period: 'month' }), 'de', say)).toBe('2.000 a month')
    expect(amountWords(mia({ amountUsd: null }), 'en', say)).toBe('No limit')
  })

  test('when there is a new one, in the time zone of the organisation, also on the day when the clocks change', () => {
    const at = (resetsAt: string, zone: string, now: string) => renewWords(resetsAt, zone, 'en-GB', say, Date.parse(now))
    expect(at('2027-01-01T00:00:00Z', 'UTC', '2026-12-31T10:00:00Z')).toBe('new tomorrow at 0:00')
    expect(at('2027-02-01T00:00:00Z', 'UTC', '2027-01-12T10:00:00Z')).toBe('new on 1 February at 0:00')
    // 25 October 2026 has 25 hours in Berlin
    expect(at('2026-10-25T23:00:00Z', 'Europe/Berlin', '2026-10-24T22:30:00Z')).toBe('new tomorrow at 0:00')
    expect(at('2026-12-31T18:30:00Z', 'Asia/Kolkata', '2026-12-31T18:29:00Z')).toBe('new tomorrow at 0:00')
  })

  test('how much is used, in percent: never above 100, all of an amount of nothing, and nothing where there is no limit', () => {
    expect([usedPercent(19.4, 25), usedPercent(24.99, 25), usedPercent(30, 25), usedPercent(0, 0), usedPercent(5, null)]).toEqual([77, 99, 100, 100, 0])
  })
})

describe('the list', () => {
  const month = budget({ scope: 'organization', period: 'month', amountUsd: 2000, people: null })
  const week = budget({ scope: 'organization', period: 'week', amountUsd: 600, people: null })
  const automations = budget({ scope: 'organization', work: 'automation', period: 'month', people: null })
  const each = budget()

  test("the organisation's month stands above it; then each person, the exceptions, and what is for the organisation", () => {
    const list = { budgets: [month, week, automations, each] }
    expect(monthOf(list)).toBe(month)
    const exception = mia()
    expect(budgetRows(list, [exception])).toEqual([each, exception, week, automations])
    expect(monthOf({ budgets: [week, automations] })).toBeNull()
  })
})

describe('the form', () => {
  const form = (of: Partial<BudgetForm> = {}) => newBudgetForm({ amount: '25', ...of })

  test('an amount: whole cents with a point or a comma; what could be read in two ways is asked for again', () => {
    expect(['25', ' 12.50 ', '0', '0.05', '２５', '12,50', '0,05', '12,5', '1,400.50', '1.400,50', '1 400', '12.5000'].map(amountOf)).toEqual([25, 12.5, 0, 0.05, 25, 12.5, 0.05, 12.5, 1400.5, 1400.5, 1400, 12.5])
    expect(['', '-1', '1,400', '12.505', '1e3', 'abc', '.5', '25 dollars'].map(amountOf)).toEqual([null, null, null, null, null, null, null, null])
    expect(['1.400', '1,234', '12,3456', '-1,5', '1,5,0'].map(amountOf)).toEqual([null, null, null, null, null])
  })

  test('why an amount is none: what can be read in two ways is named in both, and a part of a cent is no way to read it', () => {
    const fault = (typed: string) => amountFault(typed, 'web.budgets.form.amountWrong')
    expect(fault(' 1.500 ')).toEqual({ key: 'common.number.twoWays', values: { typed: '1.500', large: '1500', small: '1.5' } })
    expect(fault('1,234')).toEqual({ key: 'common.number.twoWaysWhole', values: { typed: '1,234', large: '1234' } })
    expect(['abc', '-5', '12.3456', ''].map((typed) => fault(typed).key)).toEqual(Array(4).fill('web.budgets.form.amountWrong'))
    expect(budgetProblems(form({ amount: '1,400' }), 'en').amount?.key).toBe('common.number.twoWays')
    for (const values of [fault('1.500').values!, fault('1,234').values!]) for (const one of [values.large, values.small]) if (one) expect(amountOf(one)).not.toBeNull()
  })

  test('an amount that is saved stands in the field so that it is read as the same one', () => {
    expect([null, 0, 25, 12.5, 1400, 1234.56].map(amountText)).toEqual(['', '0', '25', '12.5', '1400', '1234.56'])
    for (const usd of [0, 0.01, 12.5, 1400, 10_000_000]) expect(amountOf(amountText(usd))).toBe(usd)
  })

  test('says what is missing or wrong, in the field that it is about', () => {
    expect(budgetProblems(form(), 'en')).toEqual({})
    expect(budgetProblems(form({ amount: '' }), 'en').amount?.key).toBe('web.budgets.form.amountMissing')
    expect(budgetProblems(form({ amount: 'much' }), 'en').amount?.key).toBe('web.budgets.form.amountWrong')
    expect(budgetProblems(form({ amount: '10000001' }), 'en').amount).toEqual({ key: 'web.budgets.form.amountTooHigh', values: { max: '10,000,000' } })
    expect(budgetProblems(form({ scope: 'person' }), 'en').person?.key).toBe('web.budgets.form.personMissing')
    for (const warn of ['', '0', '101', '80.5', 'late']) expect(budgetProblems(form({ warn }), 'en').warn?.key).toBe('web.budgets.form.warnWrong')
    expect(budgetProblems(form({ warn: '80 %' }), 'en')).toEqual({})
    // no limit needs no amount, but only for one person
    expect(budgetProblems(form({ scope: 'person', person: { userId: MIA, name: 'Mia' }, isFree: true, amount: '' }), 'en')).toEqual({})
    expect(budgetProblems(form({ isFree: true, amount: '' }), 'en').amount?.key).toBe('web.budgets.form.amountMissing')
  })

  test('what is sent for a new one', () => {
    expect(createBody(form())).toEqual({ scope: 'each_person', work: 'all', period: 'day', amountUsd: 25, warnPercent: 80 })
    const person = { userId: MIA, name: 'Mia' }
    expect(createBody(form({ scope: 'person', person, isFree: true, work: 'chat', period: 'month', warn: '50' }))).toEqual({ scope: 'person', userId: MIA, work: 'chat', period: 'month', amountUsd: null, warnPercent: 50 })
    // somebody was chosen, and then it became a budget for everybody
    expect(createBody(form({ person }))).not.toHaveProperty('userId')
  })

  test('a change sends only what changed, with the version that was read, and nothing when nothing did', () => {
    const was = budget()
    expect(updateBody(formOf(was), was)).toBeNull()
    expect(updateBody({ ...formOf(was), amount: '25.00' }, was)).toBeNull()
    expect(updateBody({ ...formOf(was), amount: '30' }, was)).toEqual({ expectedVersion: 4, amountUsd: 30 })
    expect(updateBody({ ...formOf(was), period: 'month', warn: '90' }, was)).toEqual({ expectedVersion: 4, period: 'month', warnPercent: 90 })
    const free = mia({ amountUsd: null })
    expect(formOf(free)).toMatchObject({ isFree: true, amount: '' })
    expect(updateBody({ ...formOf(free), isFree: false, amount: '60' }, free)).toEqual({ expectedVersion: 4, amountUsd: 60 })
    expect(updateBody({ ...formOf(mia()), isFree: true }, mia())).toMatchObject({ amountUsd: null })
  })

  test('somebody else saved meanwhile: theirs, with what this person typed on top', () => {
    const before = budget()
    const now = budget({ ...before, amountUsd: 40, warnPercent: 50, version: 5 })
    expect(reloadedForm({ ...formOf(before), warn: '90' }, before, now)).toMatchObject({ amount: '40', warn: '90', period: 'day' })
    expect(reloadedForm({ ...formOf(before), amount: '30' }, before, now)).toMatchObject({ amount: '30', warn: '50' })
    expect(updateBody(reloadedForm({ ...formOf(before), amount: '30' }, before, now), now)).toEqual({ expectedVersion: 5, amountUsd: 30 })
  })

  test('there is one budget for the same people, work and period', () => {
    const [each, exception] = [budget(), mia()]
    expect(sameBudget(form(), [each, exception])).toBe(each)
    expect(sameBudget(form({ period: 'month' }), [each, exception])).toBeUndefined()
    expect(sameBudget(form({ work: 'chat' }), [each, exception])).toBeUndefined()
    expect(sameBudget(form({ scope: 'person', person: { userId: MIA, name: 'Mia' } }), [each, exception])).toBe(exception)
    expect(sameBudget(form({ scope: 'person' }), [each, exception])).toBeUndefined()
  })
})

describe('what is refused', () => {
  test('a change: somebody else was first, there is one already, it is gone, the switch is off, the person left', () => {
    expect(budgetProblem(refused({ reason: 'version_conflict', currentVersion: 5 }))).toMatchObject({ key: 'web.budgets.form.changedElsewhere', isConflict: true })
    expect(budgetProblem(refused({ reason: 'budget_exists', budgetId: 'b-1' }))).toMatchObject({ key: 'web.budgets.form.exists', exists: 'b-1' })
    expect(budgetProblem(refused({}, 'not_found', 404)).key).toBe('web.budgets.form.gone')
    expect(budgetProblem(refused({}, 'feature_disabled', 403)).key).toBe('web.budgets.switchedOff')
    expect(budgetProblem({ code: 'validation_failed', status: 400, details: [{ path: 'body.userId', message: 'is nobody of this organisation' }] }).key).toBe('web.budgets.form.personGone')
  })

  const end = { limitKey: 'budget', scope: 'person', work: 'all', period: 'day', amountUsd: 25, resetsAt: '2027-01-01T00:00:00.000Z', timeZone: 'UTC' }
  const ended = (of: Record<string, unknown> = {}) => refused({ ...end, ...of }, 'quota_exceeded', 402)
  const words = (of?: Record<string, unknown>) => { const w = budgetWords(ended(of))!; return en(w.key, w.values) }

  test('a start at the end of a budget says whose it is and until when', () => {
    expect(words()).toMatch(/^Your budget of 25 US dollars is used\. Nothing that costs starts before January 1 at 12:00\sAM, or until your budget is raised\.$/)
    expect(words({ work: 'chat', amountUsd: 12.5 })).toContain('Your budget of 12.50 US dollars for this kind of work is used.')
    expect(words({ scope: 'organization', amountUsd: null })).toContain("The organisation’s budget is used.")
    expect(words({ scope: 'organization', amountUsd: null, work: 'automation' })).toContain('The organisation’s budget for this kind of work is used.')
    // the day in the time zone of the budget
    expect(words({ resetsAt: '2026-12-31T18:30:00.000Z', timeZone: 'Asia/Kolkata' })).toContain('January 1')
  })

  test('other limits keep their own words', () => {
    expect(budgetWords(refused({ limitKey: 'members.max', limit: 5 }, 'quota_exceeded', 402))).toBeNull()
    expect(budgetWords(refused({ ...end }))).toBeNull()
    expect(budgetWords(refused({ limitKey: 'budget' }, 'quota_exceeded', 402))).toBeNull()
    expect(budgetWords(new Error('x'))).toBeNull()
  })

  test('each page that starts something with a model says it: settings, Specs and its chat, a run in the cloud, the assistant of Studio', () => {
    for (const problem of [settingsProblem, specsProblem, agentProblem, chatProblem, createProblem, assistantProblem]) {
      expect(problem(ended())).toMatchObject({ key: 'web.budgets.ended.person', values: { amount: '25' } })
    }
  })
})
