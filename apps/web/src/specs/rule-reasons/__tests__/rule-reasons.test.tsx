/**
 * SOU-5, the page of the reasons: its four numbers, why a ticket fits in words, how far the comparison is and what it may cost, what came of a
 * decision, how a refused one is said, and the line at a rule in the list of its feature.
 */
import { describe, expect, test } from 'bun:test'
import {
  PlatformApiError, RULE_REASON_PAUSES, RULE_WISH_KINDS, RULE_WISH_OUTCOMES,
  type RuleReasonPair, type RuleReasonRow, type RuleReasons, type RuleReasonsDecided, type RuleWish,
} from '@nexgile/platform-client'
import { en, i18n, render, textOf } from '../../__tests__/fixtures'
import {
  bestPairs, budgetOffered, comparedThings, countOf, inHundreds, isAtWork, KIND_KEYS, NUMBERS, OUTCOME_KEYS, partsOf, PAUSE_KEYS, ruleReasonProblem, sameLines, sameTime, sameWords, saidOf, shortRule, SHOW_KEYS,
  SHOWS, sinceWords, stateWords, toneOf, wishLine,
} from '../model'
import { FitBar, WishName } from '../parts'
import { RuleReason } from '../RuleReason'

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const t = i18n.getFixedT('en')
const wish = (more: Partial<RuleWish> = {}): RuleWish => ({
  id: id(1), kind: 'ticket', name: 'SHP-77', title: 'Money back took nine days by hand', outcome: 'done', on: '2023-06-02', done: '2023-06-14', url: 'https://jira.test/browse/SHP-77', file: null, repository: null, gone: false, ...more,
})
const pair = (more: Partial<RuleReasonPair> = {}): RuleReasonPair => ({
  wish: wish(), fit: 94, words: ['cancel', 'paid'], files: ['cancel-order.ts'], lines: true, days: 2, quote: 'Refuse it once it is paid.', outdated: false, decision: null, decidedBy: null, decidedAt: null, ...more,
})
const row = (more: Partial<RuleReasonRow> = {}): RuleReasonRow => ({
  ruleId: id(10), documentId: id(20), feature: 'Orders', slug: 'orders', ref: 'REQ-ORD-014', anchor: 'req-ord-014', text: 'A paid order cannot be cancelled', state: 'reason', best: pair(), others: 1, dropped: null, ...more,
})
const check = (more: Partial<NonNullable<RuleReasons['check']>> = {}): NonNullable<RuleReasons['check']> => ({
  state: 'done', pause: null, error: null, budgetUsd: 2, spentUsd: 0.01, follows: false, startedAt: '2026-12-30T10:00:00.000Z', startedBy: null, endedAt: null, notRead: [], lines: null, ...more,
})
const rules = (more: Partial<RuleReasons['rules']> = {}): RuleReasons['rules'] => ({ all: 640, kept: 11, reason: 400, maybe: 118, none: 111, waiting: 0, ...more })
const wishes = (more: Partial<RuleReasons['wishes']> = {}): RuleReasons['wishes'] => ({ tickets: 212, requests: 96, changes: 1_204, fitNone: 37, ...more })

describe('the four numbers', () => {
  test('a reason that a person kept is one that fits; tickets that fit no rule are not rules', () => {
    const counts = { rules: rules(), wishes: wishes() }
    expect(NUMBERS.map(({ show }) => countOf(show, counts))).toEqual([411, 118, 111, 37])
    expect(countOf('waiting', { rules: rules({ waiting: 5 }), wishes: wishes() })).toBe(5)
  })

  test('each has words of its own, for one and for many, and so has each list', () => {
    const said = NUMBERS.flatMap(({ key }) => [t(key, { count: 1 }), t(key, { count: 2 })])
    expect(said.every((words) => !words.startsWith('specs.'))).toBe(true)
    expect(new Set(NUMBERS.map(({ key }) => t(key, { count: 2 }))).size).toBe(4)
    for (const show of SHOWS) if (show !== '') expect(t(SHOW_KEYS[show])).not.toStartWith('specs.')
  })

  test('the colour changes at 80, where a reason counts as one that fits', () => {
    expect([100, 80, 79, 50, 0].map(toneOf)).toEqual(['good', 'good', 'maybe', 'maybe', 'maybe'])
  })

  test('what was compared: tickets and change requests, and merged work; nothing is not named', () => {
    expect(comparedThings(wishes({ changes: 0 }), t, 'en')).toBe('212 tickets and 96 change requests')
    expect(comparedThings(wishes(), t, 'en')).toBe('212 tickets, 96 change requests, and 1,204 pieces of merged work')
    expect(comparedThings(wishes({ tickets: 1, requests: 0, changes: 0 }), t, 'en')).toBe('1 ticket')
    expect(comparedThings(wishes({ tickets: 0, requests: 0, changes: 0 }), t, 'en')).toBe('')
  })
})

describe('what is said of a ticket', () => {
  test('its name and its title once each, and the kinds and ends that people know', () => {
    expect(wishLine(wish())).toBe('SHP-77 Money back took nine days by hand')
    expect([wishLine(wish({ title: '' })), wishLine(wish({ title: 'SHP-77' }))]).toEqual(['SHP-77', 'SHP-77'])
    for (const kind of RULE_WISH_KINDS) expect(t(KIND_KEYS[kind])).not.toStartWith('specs.')
    for (const outcome of RULE_WISH_OUTCOMES) expect(OUTCOME_KEYS[outcome] === null).toBe(outcome === 'done')
  })

  test('since the month in which it was done, or else asked for; a day of the calendar is the same in every time zone', () => {
    expect(sinceWords(wish(), 'en')).toBe('June 2023')
    expect(sinceWords(wish({ done: null, on: '2024-01-01' }), 'en')).toBe('January 2024')
    expect(sinceWords(wish({ done: '2023-12-31' }), 'en')).toBe('December 2023')
    expect([sinceWords(wish({ on: null, done: null }), 'en'), sinceWords(null, 'en'), sinceWords(undefined, 'en')]).toEqual(['', '', ''])
  })

  test('why it fits: the words, the lines and the time, and that nothing is known where nothing is', () => {
    expect(sameWords(pair(), t)).toBe('“cancel”, “paid”')
    expect(sameWords(pair({ words: [] }), t)).toBe(en('specs.ruleReasons.why.noWords'))
    expect(sameLines(pair(), t, 'en')).toBe('its work wrote lines of the rule in cancel-order.ts')
    expect(sameLines(pair({ lines: false }), t, 'en')).toBe('its work changed cancel-order.ts, but not the lines of the rule')
    expect(sameLines(pair({ wish: wish({ kind: 'change' }) }), t, 'en')).toBe('it wrote lines of the rule in cancel-order.ts')
    expect(sameLines(pair({ files: ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts'] }), t, 'en')).toBe('its work wrote lines of the rule in a.ts, b.ts, c.ts, and 2 more files')
    expect(sameLines(pair({ files: [], lines: false }), t, 'en')).toBe(en('specs.ruleReasons.why.noLines'))
    // the names of the files are hidden from who may not open the repository
    expect(sameLines(pair({ files: [] }), t, 'en')).toBe('its work wrote lines of the rule')
    expect([2, 1, 0, -1, -1_200, null].map((days) => sameTime(pair({ days }), t, 'en'))).toEqual([
      'done 2 days before the rule was there', 'done 1 day before the rule was there', 'done on the day on which the rule came', 'done 1 day after the rule was there', 'done 1,200 days after the rule was there', 'not known',
    ])
  })

  test('of a rule: what fits, what a person refused, and what nobody did stand apart; one that a person kept fits, whatever became of it', () => {
    const [good, kept, refused, dropped] = [pair(), pair({ decision: 'kept', wish: wish({ outcome: 'dropped' }) }), pair({ decision: 'refused' }), pair({ wish: wish({ outcome: 'dropped' }) })]
    expect(partsOf({ pairs: [good, kept, refused, dropped] })).toEqual({ fitting: [good, kept], refused: [refused], dropped: [dropped] })
  })

  test('a rule without an id is named by its beginning, cut between letters and not inside of one', () => {
    expect(shortRule(row())).toBe('REQ-ORD-014')
    expect(shortRule(row({ ref: null }))).toBe('A paid order cannot be cancelled')
    expect(shortRule(row({ ref: null, text: '\u{1F50E}'.repeat(80) }))).toBe(`${'\u{1F50E}'.repeat(60)}…`)
  })
})

describe('how far it is', () => {
  const said = (c: ReturnType<typeof check> | null, waiting = 0) => {
    const words = stateWords({ check: c, rules: rules({ waiting }) }, 'en')
    return words && t(words.key, words.values)
  }
  test('while it is at work, why it stands still, and nothing once all is compared', () => {
    expect([said(null), said(check())]).toEqual([null, null])
    expect(said(check({ state: 'reading' }))).toBe('The tickets, the change requests and the history of the code are being read.')
    expect(said(check({ state: 'reading', lines: { done: 60, all: 1_139 } }))).toEndWith(': 60 of 1,139 requirements so far.')
    expect(said(check({ state: 'running' }), 40)).toBe('600 of 640 requirements are compared. You can go on working meanwhile.')
    expect(said(check(), 1)).toBe('1 requirement is new or changed and is not compared yet.')
    expect(said(check({ state: 'stopped' }), 1_200)).toBe('The comparison was stopped. 1,200 requirements are not compared yet.')
    expect(said(check({ state: 'paused', pause: 'budget', budgetUsd: 1.5 }), 3)).toContain('1.50')
    for (const pause of RULE_REASON_PAUSES) expect(t(PAUSE_KEYS[pause])).not.toStartWith('specs.')
    expect((['reading', 'running', 'paused', 'stopped', 'done'] as const).filter((state) => isAtWork({ state }))).toEqual(['reading', 'running'])
    expect(isAtWork(null)).toBe(false)
  })

  test('the amount that is offered: what was allowed, more when more is expected, and never more than the most', () => {
    const offered = (budgetUsd: number | null, highUsd: number | null) => budgetOffered({ check: budgetUsd === null ? null : check({ budgetUsd }), estimate: highUsd === null ? null : { lowUsd: 0, highUsd, measured: false } })
    expect(offered(null, null)).toBe(offered(null, 0.01))
    expect(offered(5, 0.4)).toBe(5)
    expect(offered(1, 6.21)).toBe(6.3)
    expect(offered(1, 1e9)).toBeLessThan(1e9)
  })
})

describe('what people say of it', () => {
  const answer = (more: Partial<RuleReasonsDecided> = {}): RuleReasonsDecided => ({ decided: 1, sources: 1, withoutSource: [], rules: [{ ruleId: id(10), state: 'kept', pairs: [] }], ...more }) as unknown as RuleReasonsDecided

  test('for many at once each rule has its best reason, with what was seen of it, and a hundred go in one request', () => {
    const rows = [row(), row({ ruleId: id(11), best: null }), row({ ruleId: id(12), best: pair({ decision: 'kept' }) })]
    expect(bestPairs(rows)).toEqual([{ ruleId: id(10), wishId: id(1), seen: null }, { ruleId: id(12), wishId: id(1), seen: 'kept' }])
    const many = Array.from({ length: 201 }, (_, n) => ({ ruleId: id(n), wishId: id(1), seen: null }))
    expect(inHundreds(many).map((some) => some.length)).toEqual([100, 100, 1])
    expect(inHundreds(many).flat()).toEqual(many)
    expect(inHundreds([])).toEqual([])
  })

  test('what came of it: how many, and why some have no source; each rule counts once', () => {
    expect(saidOf('keep', [answer()], t, 'en')).toBe('The reason of 1 requirement is kept.')
    expect(saidOf('refuse', [answer(), answer({ rules: [{ ruleId: id(11) }, { ruleId: id(10) }] as never })], t, 'en')).toBe('They do not fit 2 requirements, and nobody is asked again.')
    const without = [{ ruleId: id(10), reason: 'document_locked' }, { ruleId: id(11), reason: 'document_locked' }, { ruleId: id(12), reason: 'no_words' }] as never
    const said = saidOf('keep', [answer({ withoutSource: without })], t, 'en')
    expect(said).toContain('The documents of 2 of them are approved')
    expect(said).toContain('For 1 of them the words of the ticket were not found')
  })

  test('a refusal says who was faster and what they said, and that the page shows it now', () => {
    const problem = (reason: string, more: object = {}) => ruleReasonProblem(new PlatformApiError({ status: 409, code: 'conflict', message: 'x', details: { reason, ...more } }))
    const said = (p: ReturnType<typeof problem>) => t(p.key, p.values)
    expect(said(problem('decided_meanwhile', { by: 'Mia Member', decision: 'refused' }))).toBe('Mia Member said a moment ago that this reason does not fit. The page shows it now.')
    expect(said(problem('decided_meanwhile', { by: 'Mia Member', decision: 'kept' }))).toBe('Mia Member kept this reason a moment ago. The page shows it now.')
    // taken back, and by somebody whose name is not known any more
    expect(said(problem('decided_meanwhile', { by: 'Mia Member', decision: null }))).toBe(en('specs.ruleReasons.refused.decided'))
    expect(said(problem('decided_meanwhile', { by: null, decision: 'kept' }))).toBe(en('specs.ruleReasons.refused.decided'))
    expect([problem('decided_meanwhile').stale, problem('no_rules').stale, problem('nothing_to_compare').stale]).toEqual([true, undefined, undefined])
    expect(ruleReasonProblem(new PlatformApiError({ status: 404, code: 'not_found', message: 'x' }))).toMatchObject({ key: 'specs.ruleReasons.refused.gone', stale: true })
    expect(ruleReasonProblem(new PlatformApiError({ status: 0, code: 'network', message: 'x' })).key).toBe('specs.project.errors.offline')
  })
})

describe('as a person sees it', () => {
  const at = { orgSlug: 'acme-dev', projectKey: 'SHOP' }
  test('the bar is for the eye, and its number is said in words', () => {
    const bar = render(<FitBar fit={94} />)
    expect(bar).toContain('data-tone="good"')
    expect(bar).toContain('94 of 100')
    const none = render(<FitBar fit={null} />)
    expect(textOf(none).trim()).toBe('')
    expect(none).not.toContain('data-tone')
  })

  test('a ticket leads to where it stands, a file to Knowledge; an address that is none of the web is no link', () => {
    expect(render(<WishName wish={wish()} {...at} linked />)).toContain('href="https://jira.test/browse/SHP-77"')
    expect(render(<WishName wish={wish()} {...at} />)).not.toContain('href=')
    for (const url of ['javascript:alert(1)', 'data:text/html,x', '//evil.test']) expect(render(<WishName wish={wish({ url })} {...at} linked />)).not.toContain('href=')
    const file = render(<WishName wish={wish({ kind: 'request', url: null, file: { id: id(30), name: 'Requests.docx' } })} {...at} linked />)
    expect(file).toContain(`/o/acme-dev/specs/SHOP/knowledge`)
    expect(file).toContain(id(30))
  })

  test('the line at a rule: who asked for it and how well that fits; a person who kept it counts more than the number', () => {
    const line = (of: RuleReasonRow | undefined) => render(<RuleReason row={of} {...at} />)
    const reason = line(row())
    expect(textOf(reason).replace(/\s+/g, ' ')).toContain('Asked for by SHP-77 Money back took nine days by hand')
    expect(reason).toContain('data-reason-number="94"')
    expect(reason).toContain(`/o/acme-dev/specs/SHOP/requirements/reasons?sheet=rule-reason`)
    expect(reason).toContain('aria-label="Why SHP-77 fits REQ-ORD-014"')
    expect(textOf(line(row({ state: 'maybe', best: pair({ fit: 63 }) })))).toContain('May have been asked for by')
    const kept = line(row({ state: 'kept', best: pair({ decision: 'kept' }) }))
    expect(textOf(kept)).toContain('kept by a person')
    expect(kept).not.toContain('data-reason-number')
    // nothing is known of it: no line, and no empty place
    expect([line(undefined), line(row({ state: 'none', best: null }))]).toEqual(['', ''])
  })
})
