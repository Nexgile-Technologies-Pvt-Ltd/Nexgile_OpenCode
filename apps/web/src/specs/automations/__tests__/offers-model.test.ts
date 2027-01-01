/** SWI-1: the words on the cards that offer an automation: why now, what it costs, what it starts with and what came of it. */
import { beforeAll, describe, expect, test } from 'bun:test'
import type { AutomationMonthCost, AutomationOffer, AutomationOfferOutcome } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { about, basisWords, causeWords, firstWords, isGoing, lineMonthWords, monthWords, offerProblem, outcomeWords, titleKey, wouldWords } from '../offers-model'

const t = (key: string, values?: Record<string, string | number>): string => i18n.t(key, values)
const NOW = Date.parse('2026-12-30T12:00:00Z')
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()
const cost = (over: Partial<AutomationMonthCost> = {}): AutomationMonthCost => ({ each: 0.1, runs: 40, usd: 4, basis: 'pace', mostUsd: 20, withoutPrice: false, ...over })

beforeAll(async () => {
  setupI18n()
  await i18n.changeLanguage('en')
})

describe('why it is offered now', () => {
  const words = (cause: AutomationOffer['cause']) => causeWords(cause, NOW, 'en', t)
  test('each moment in a sentence of its own', () => {
    expect(words({ kind: 'merge', at: ago(4), repository: 'acme/shop', documents: 3 })).toBe('code was merged in acme/shop 4 minutes ago, and 3 pages name its files.')
    expect(words({ kind: 'merge', at: ago(60 * 24), repository: 'acme/shop', documents: 1 })).toBe('code was merged in acme/shop yesterday, and 1 page names its files.')
    expect(words({ kind: 'merge', at: ago(0.4), repository: 'acme/shop', documents: 1 })).toStartWith('code was merged in acme/shop a moment ago, and')
    expect(words({ kind: 'requirement', at: ago(5), documentId: 'd', title: 'Refunds <b>' })).toBe('“Refunds <b>” was changed 5 minutes ago, after its design was written.')
    expect(words({ kind: 'feedback', at: ago(0), count: 1200 })).toBe('1,200 messages have arrived, and none is sorted yet.')
    expect(words({ kind: 'again', at: ago(60 * 24 * 14) })).toContain('Not now')
    expect(words({ kind: 'connected' })).toBe('a repository is connected.')
  })

  test('how many there are', () => {
    expect([1, 2, 3, 9].map((n) => t(titleKey(n)))).toEqual(['One thing can look after itself from now on', 'Two things can look after themselves from now on', 'Three things can look after themselves from now on', 'Three things can look after themselves from now on'])
  })
})

describe('what it costs', () => {
  test('an amount that nobody knows to the cent', () => {
    expect([0.0004, 0.004, 0.014, 0.146, 0.999, 1.44, 3.96, 12.4, 1234.5].map(about)).toEqual(['$0.01', '$0.01', '$0.01', '$0.15', '$1', '$1.40', '$4', '$12', '$1,235'])
  })

  test('a month; for messages also one of them; nothing when nobody knows', () => {
    expect(monthWords(cost(), 'compare', t)).toBe('about $4 a month')
    expect(monthWords(cost({ each: 0.01, usd: 0.3 }), 'sort', t)).toBe('about $0.01 a message, about $0.30 a month')
    expect(monthWords(cost({ runs: 0, usd: 0 }), 'design', t)).toBe('about $0.10 each time')
    expect(monthWords(cost({ runs: 0, usd: 0 }), 'sort', t)).toBe('about $0.10 a message')
    expect(monthWords(cost({ each: null, usd: null }), 'sort', t)).toBeNull()
  })

  test('from what it is worked out, and where it stops', () => {
    expect(basisWords(cost(), t)).toBe('Counted from the last weeks: 40 times a month. It stops at $20 a month.')
    expect(basisWords(cost({ basis: 'usual', runs: 20 }), t)).toBe('With 20 times a month, as in a usual project. It stops at $20 a month.')
    expect(basisWords(cost({ usd: null, each: null }), t)).toBe('It stops at $20 a month.')
  })

  test('what the press starts with', () => {
    const first = (offer: AutomationOffer['offer'], runs: number, documents: number, usd: number | null) => firstWords({ offer, first: { runs, documents, usd } }, t)
    expect(first('sort', 3, 0, 0.03)).toBe('It starts with the 3 newest messages, about $0.03.')
    expect(first('sort', 1, 0, null)).toBe('It starts with the 1 message that is there.')
    expect(first('design', 1, 0, 0.1)).toBe('It starts with that design, about $0.10.')
    expect(first('compare', 1, 30, 1.6)).toBe('It starts with that merge and a check of 30 pages, about $1.60.')
    expect(first('compare', 1, 0, 0.1)).toBe('It starts with that merge, about $0.10.')
    expect(first('compare', 0, 1, 0.05)).toBe('It starts with a check of 1 page, about $0.05.')
    expect(first('compare', 0, 0, 0)).toBeNull()
  })

  test('beside a line that is off: what it would have done', () => {
    const line = (id: 'sort' | 'design' | 'compare' | 'weekly', runs: number, usd: number | null) => wouldWords({ id, month: { cost: cost(), would: { runs, usd } } }, t)
    expect(line('sort', 14, 0.14)).toBe('Would have sorted 14 messages this month, about $0.14')
    expect(line('design', 1, 0.1)).toBe('Would have looked at a design 1 time this month, about $0.10')
    expect(line('compare', 7, null)).toBe('Would have compared 7 merges this month')
    expect(line('sort', 0, 0)).toBeNull()
    expect(wouldWords({ id: 'sort', month: { cost: cost(), would: null } }, t)).toBeNull()
    expect([wouldWords({ id: 'weekly' }, t), lineMonthWords({ id: 'weekly' }, t)]).toEqual([null, null])
    expect(lineMonthWords({ id: 'compare', month: { cost: cost(), would: null } }, t)).toBe('This would cost about $4 a month')
  })
})

describe('what came of a press', () => {
  const run = (status: string, over: Record<string, unknown> = {}) => ({ runId: `r-${status}`, status, skippedReason: null, errorCode: null, ...over }) as AutomationOfferOutcome['runs'][number]
  const outcome = (...runs: AutomationOfferOutcome['runs']): AutomationOfferOutcome => ({ offer: 'sort', what: 'on', at: ago(1), automationId: 'a', runs })
  test('it goes on, waits, is done, or says why not', () => {
    expect(outcomeWords(outcome(run('succeeded'), run('running')), t)).toMatchObject({ state: 'going', runId: null })
    expect(outcomeWords(outcome(run('waiting')), t)).toMatchObject({ state: 'waiting', runId: 'r-waiting' })
    expect(outcomeWords(outcome(run('succeeded')), t)).toMatchObject({ state: 'done', runId: 'r-succeeded' })
    expect(outcomeWords(outcome(), t)).toMatchObject({ state: 'nothing', runId: null })
    const full = outcomeWords(outcome(run('skipped', { skippedReason: 'org_hourly_limit' })), t)
    expect(full).toMatchObject({ state: 'failed', runId: 'r-skipped' })
    expect(full.text).toContain('Its first work did not succeed: ')
    expect(full.text).not.toContain('org_hourly_limit')
    expect(outcomeWords(outcome(run('succeeded'), run('failed', { errorCode: 'turn_failed' })), t).text).toStartWith('1 of 2 runs did not succeed: ')
    expect([isGoing([outcome(run('queued'))]), isGoing([outcome(run('waiting'))]), isGoing([])]).toEqual([true, false, false])
  })

  test('somebody was first: who, and what they said', () => {
    const first = (answer: string | null, by: string | null) => {
      const p = offerProblem({ code: 'conflict', details: { reason: 'offer_answered', answer, by, at: ago(1) } }, t)
      return t(p.key, p.values)
    }
    expect(first('yes', 'Olivia Owner')).toBe('Olivia Owner has switched it on already.')
    expect(first('not_now', 'Olivia Owner')).toContain('Olivia Owner has said Not now already.')
    expect(first('never', null)).toContain('a former member has said Never here already.')
    expect(first(null, null)).toBe('Somebody has answered this offer already.')
    expect(t(offerProblem({ code: 'conflict', details: { reason: 'nothing_to_try' } }, t).key)).toBe('There is nothing to try it with any more.')
    // what the line needs, in the words of the page Automations
    expect(t(offerProblem({ code: 'conflict', details: { reason: 'needs_ai' } }, t).key)).not.toContain('specs.')
  })
})
