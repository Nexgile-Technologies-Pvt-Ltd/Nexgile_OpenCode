/**
 * DBR-3.2 in the Rules tab: which rule has **Why?**, what opens under it (a reason with its words and its place, none
 * written, no history, one at work, one that failed, one of an earlier wording), what may be pressed, and what a refused
 * press says. Rendered with `react-dom/server` and the real English strings; the presses and the looks in between are in
 * the browser test (apps/web/e2e/specs/specs-rule-why.e2e.ts).
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { PlatformApiError, RULE_WHY_NOT_READ, RULE_WHY_TEXT_KINDS, RuleWhy, type FeatureRuleCertainty, type FeatureRuleView, type PlatformErrorCode } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { RulesList } from '../RulesPanel'
import { hasWhy, sourceWords, WhyAnswer, WhyButton, whyProblem, type WhyControls, type WhyState } from '../RuleWhy'

const noop = () => {}
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const date = (iso: string) => iso.slice(0, 10)
const certainty = (pieces: number): FeatureRuleCertainty => ({ state: 'read', reason: null, confirmation: null, evidence: { pieces, unchecked: 0, changed: 0, earlierWording: 0 } })
const RULE: FeatureRuleView = { id: id(1), ref: 'REQ-PAY-001', text: 'An invoice is due after 37 days.', section: 'requirements', heading: 'Requirements', state: 'live', inText: true, certainty: certainty(1), liveSince: null, liveSpec: null, changes: [], retired: null, decision: null, tests: null }

const COMMIT = '4f2a91c03d1e'.padEnd(40, '0')
type Answer = NonNullable<RuleWhy['answer']>
const reason = (o: Partial<Answer> = {}): Answer => ({
  outcome: 'reason',
  reason: 'The law gives public buyers a week more.',
  source: { kind: 'pull_request', name: '#45', title: 'Pay within 37 days', url: 'https://github.test/acme/shop/pull/45', quote: 'Public buyers have 30 days by law, and a week for the post.' },
  change: { commit: COMMIT, date: '2024-03-02T09:30:00.000Z', url: `https://github.test/acme/shop/commit/${COMMIT}`, how: 'changed', repository: 'acme/shop', file: 'src/terms.ts', lineFrom: 2, lineTo: 2, pullRequest: { name: '#45', title: 'Pay within 37 days', url: 'https://github.test/acme/shop/pull/45' } },
  tickets: [{ key: 'PAY-12', title: 'Terms for public buyers', url: 'https://acme.atlassian.test/browse/PAY-12' }, { key: 'OLD-7', title: null, url: null }],
  changes: 2,
  notRead: [],
  ...o,
})
const why = (o: Partial<RuleWhy> = {}): RuleWhy => RuleWhy.parse({ ruleId: RULE.id, state: 'answered', askedAt: '2026-12-23T08:00:00.000Z', jobId: id(9), errorCode: null, answer: reason(), outdated: false, canAsk: false, canKeep: false, kept: false, ...o })
const controls = (state: Partial<WhyState>): WhyControls => ({ state: { open: true, busy: null, why: null, problem: null, ...state }, press: noop, ask: noop, keep: noop })
const answer = (state: Partial<WhyState>) => render(createElement(WhyAnswer, { rule: RULE, controls: controls(state), date, panelId: 'why-1' }))

describe('Why? beside a rule', () => {
  test('a rule of the text that rests on lines of code has the button; without them, or out of the text, it has none', () => {
    expect([hasWhy(RULE), hasWhy({ ...RULE, certainty: certainty(0) }), hasWhy({ ...RULE, certainty: null }), hasWhy({ ...RULE, inText: false })]).toEqual([true, false, false, false])
  })

  test('in the list of rules: only while it is on, named for a screen reader, and closed', () => {
    const list = { documentId: id(100), items: [RULE, { ...RULE, id: id(2), ref: 'REQ-PAY-002', certainty: certainty(0) }], counts: { live: 2, changing: 0, retired: 0 }, certainty: null }
    const html = (on: boolean) =>
      render(createElement(RulesList, { state: { status: 'ready', value: list }, filter: 'all', selectedRule: null, locale: 'en', hrefOf: () => null, onFilter: noop, onShow: noop, onRetry: noop, why: on ? { client: { call: noop as never }, ctx: { orgId: id(3), projectId: id(4), documentId: id(100), allowed: [] } } : null }))
    expect(html(true).match(/data-rule-why="closed"/g)).toHaveLength(1)
    expect(html(true)).toContain('aria-label="Why is this rule as it is? REQ-PAY-001 An invoice is due after 37 days."')
    expect(html(true)).toContain('aria-expanded="false"')
    expect(html(true)).not.toContain('data-why=')
    expect(html(false)).not.toContain('data-rule-why')
  })

  test('the button names what it opened', () => {
    const html = render(createElement(WhyButton, { rule: RULE, controls: controls({}), panelId: 'why-1' }))
    expect(html).toContain('aria-expanded="true"')
    expect(html).toContain('aria-controls="why-1"')
    expect(answer({ open: false })).toBe('')
    expect(answer({ why: why() })).toMatch(/id="why-1" role="region" aria-label="Why this rule is as it is: REQ-PAY-001 An invoice is due after 37 days\."/)
  })
})

describe('what it costs', () => {
  test('is said at the button before it is pressed, and not any more once it is open', () => {
    const button = (open: boolean, price?: { lowUsd: number; highUsd: number }) => /title="([^"]*)"/.exec(render(createElement(WhyButton, { rule: RULE, controls: controls({ open }), panelId: 'why-1', price })))?.[1]
    expect(button(false, { lowUsd: 0.0004, highUsd: 0.0021 })).toBe('An agent looks for the reason in the commits, pull requests and tickets. This costs less than $0.01.')
    expect(button(false, { lowUsd: 0.002, highUsd: 0.029 })).toEndWith('This costs about $0.01 to $0.03.')
    expect([button(true, { lowUsd: 0.002, highUsd: 0.029 }), button(false)]).toEqual([undefined, undefined])
  })
})

describe('the answer', () => {
  test('a reason: why, its words, where they stand, the commit and the tickets; what has an address is a link', () => {
    const html = answer({ why: why({ canKeep: true }) })
    const text = textOf(html)
    for (const words of ['The law gives public buyers a week more.', 'Public buyers have 30 days by law, and a week for the post.', 'Pull request #45', ': Pay within 37 days', 'Changed on 2024-03-02 in commit', '4f2a91c03d1e', 'Tickets it names', 'PAY-12', 'Terms for public buyers', 'OLD-7', 'Asked on 2026-12-23', 'Keep as source']) expect(text).toContain(words)
    expect([...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1])).toEqual(['https://github.test/acme/shop/pull/45', `https://github.test/acme/shop/commit/${COMMIT}`, 'https://acme.atlassian.test/browse/PAY-12'])
    expect(html.match(/rel="noopener noreferrer nofollow"/g)).toHaveLength(3)
    expect(html).toContain('<p role="status" class="sr-only" data-why-said="">The answer is there.</p>')
    expect(text).not.toContain('No reason')
    expect(html).not.toContain('data-why-again')
    // its pull request is named once, and by itself when the reason stands elsewhere
    expect(html).not.toContain('data-why-pull-request')
    expect(answer({ why: why({ answer: reason({ source: { kind: 'commit', name: 'commit 4f2a91c03d1e', title: null, url: null, quote: 'x' } }) }) })).toContain('data-why-pull-request')
  })

  test('where each kind of text stands, in words; a merge request is one of GitLab, and Azure DevOps has pull requests', () => {
    const source = { name: 'x', title: null, url: null, quote: 'q' }
    expect(RULE_WHY_TEXT_KINDS.map((kind) => en(sourceWords({ ...source, kind }).key, sourceWords({ ...source, kind }).values))).toEqual(['The text of x', 'Pull request x', 'A comment on x', 'Ticket x', 'A comment in the code, x'])
    const gitlab = sourceWords({ ...source, kind: 'pull_request', name: '!12' })
    expect(en(gitlab.key, gitlab.values)).toBe('Merge request !12')
    const change = { ...reason().change!, how: 'added' as const, url: null, pullRequest: { name: '!12', title: '', url: null } }
    const text = textOf(answer({ why: why({ answer: reason({ change }) }) }))
    expect(text).toContain('Added on 2024-03-02 in commit')
    expect(text).toContain('Merge request !12')
    const url = 'https://dev.azure.com/contoso/Fabrikam%20Fiber/_git/Web%20Shop/pullrequest/12'
    const azure = sourceWords({ ...source, kind: 'pull_request', name: '!12', url })
    expect(en(azure.key, azure.values)).toBe('Pull request !12')
    const named = textOf(answer({ why: why({ answer: reason({ change: { ...change, pullRequest: { name: '!12', title: '', url } } }) }) }))
    expect(named).toContain('Pull request !12')
    expect(named).not.toContain('Merge request')
  })

  test('nobody wrote why: the date and the commit, and that there is no reason; nothing to keep', () => {
    const html = answer({ why: why({ answer: reason({ outcome: 'no_reason', reason: null, source: null, tickets: [] }) }) })
    expect(textOf(html)).toContain('The history of its code gives no reason.')
    expect(textOf(html)).toContain('Changed on 2024-03-02 in commit')
    for (const part of ['data-why-reason', 'data-why-quote', 'data-why-ticket', 'data-why-keep']) expect(html).not.toContain(part)
  })

  test('no history: that, what could not be read, and asking again', () => {
    const html = answer({ why: why({ canAsk: true, answer: reason({ outcome: 'not_found', reason: null, source: null, change: null, tickets: [], changes: 0, notRead: [...RULE_WHY_NOT_READ] }) }) })
    for (const words of ['No reason found: the history of its code could not be read.', 'Not all changes of this code could be read.', 'Some pull requests could not be read.', 'Some tickets could not be read.', 'Ask again']) expect(textOf(html)).toContain(words)
  })

  test('at work: it says so once, and is busy for a screen reader', () => {
    for (const state of [{ busy: 'reading' as const }, { why: why({ state: 'asking', answer: null }) }]) {
      const html = answer(state)
      expect(html).toContain('aria-busy="true"')
      expect(html).toContain('data-why="asking"')
      expect(html.match(/aria-hidden="true">The agent reads the changes/g)).toHaveLength(1)
      expect(html).not.toContain('<button')
    }
  })

  test('nobody asked and this person may not; a job that failed; an earlier wording; kept already', () => {
    expect(textOf(answer({ why: why({ state: 'none', answer: null, askedAt: null, jobId: null }) }))).toContain('Nobody asked yet.')
    const failed = answer({ why: why({ state: 'failed', answer: null, errorCode: 'turn_failed', canAsk: true }) })
    expect(failed).toContain('data-why="failed"')
    expect(textOf(failed)).toContain('Ask again')
    // an error code of a newer server still says something
    expect(textOf(answer({ why: why({ state: 'failed', answer: null, errorCode: 'something_new' }) })).length).toBeGreaterThan(10)
    expect(textOf(answer({ why: why({ outdated: true, canAsk: true }) }))).toContain('The rule or its code changed since this answer.')
    const kept = answer({ why: why({ kept: true }) })
    expect(textOf(kept)).toContain('This reason is a source of the rule.')
    expect(kept).not.toContain('data-why-keep')
  })

  test('while it is kept the button stays and says so', () => {
    expect(answer({ busy: 'keeping', why: why({ canKeep: true }) })).toMatch(/aria-disabled="true"[^>]*data-why-keep/)
  })

  test('markup and scripts in what people wrote are words, and no address but a web address is a link', () => {
    const html = answer({ why: why({ answer: reason({ reason: '<img src=x onerror=alert(1)>', source: { ...reason().source!, title: '<b>bold</b>', url: 'javascript:alert(1)', quote: '<script>alert(1)</script> 🎉' }, tickets: [{ key: 'X-1', title: '"><i>', url: 'data:text/html,x' }] }) }) })
    for (const bad of ['<img', '<b>', '<script', 'javascript:', 'data:text', '<i>']) expect(html).not.toContain(bad)
    expect(textOf(html)).toContain('🎉')
  })
})

describe('a press that was refused', () => {
  const refused = (code: PlatformErrorCode, details?: Record<string, unknown>) => new PlatformApiError({ status: 409, code, message: 'x', ...(details ? { details } : {}) } as ConstructorParameters<typeof PlatformApiError>[0])
  const words = (error: unknown) => {
    const { key, values } = whyProblem(error)
    return en(key, values)
  }

  test('says why, and what to do', () => {
    expect(words(refused('conflict', { reason: 'repository_not_read' }))).toContain('You cannot open the repository of this rule at its Git host')
    expect(words(refused('conflict', { reason: 'no_code_evidence' }))).toBe('No line of code in a connected repository is named for this rule.')
    expect(words(refused('conflict', { reason: 'answered_again' }))).toContain('asked about again')
    expect(words(refused('conflict', { reason: 'outdated' }))).toBe('The rule or its code changed since this answer.')
    expect(words(refused('feature_disabled', { flag: 'specs.rule_why' }))).toBe('Asking why is turned off right now.')
    for (const error of [refused('rate_limited'), refused('conflict', { reason: 'toString' }), new Error('offline')]) expect(words(error)).toMatch(/^[A-Z].+\.$/)
    expect(textOf(answer({ problem: whyProblem(refused('feature_disabled')) }))).toContain('Asking why is turned off right now.')
  })
})

describe('what the document names for the rule', () => {
  const named: NonNullable<RuleWhy['named']> = [
    { kind: 'knowledge', name: 'Weekly, 28 December.md', quote: 'From now on a reminder goes out after 21 days.', at: '2026-12-28T09:00:00.000Z', fileId: id(20) },
    { kind: 'statement', name: null, quote: 'The board wants it so.', at: '2026-12-27T09:00:00.000Z', fileId: null },
  ]
  test('nobody asked: the meeting with its words, and the history of the code is asked by a press of its own', () => {
    const html = answer({ why: why({ state: 'none', askedAt: null, jobId: null, answer: null, canAsk: true, named }) })
    expect(textOf(html).replace(/\s+/g, ' ')).toContain('The document says where it comes from: From now on a reminder goes out after 21 days. Weekly, 28 December.md , named on 2026-12-28 The board wants it so. named on 2026-12-27')
    expect(html).toContain('data-why-named=""')
    expect(html).toContain('aria-label="Ask the history of its code: REQ-PAY-001 An invoice is due after 37 days."')
    expect(html).toContain('data-why-said="">The answer is there.</p>')
    expect(html).not.toContain('data-why-not-asked')
    // whoever may not ask reads them too
    const reader = answer({ why: why({ state: 'none', askedAt: null, jobId: null, answer: null, named }) })
    expect([reader.includes('data-why-named'), reader.includes('data-why-again'), reader.includes('data-why-not-asked')]).toEqual([true, false, false])
  })

  test('it stands before what the history of the code says, also when that gives no reason', () => {
    const text = textOf(answer({ why: why({ answer: reason({ outcome: 'no_reason', reason: null, source: null }), canAsk: true, named }) }))
    expect(text.indexOf('From now on')).toBeGreaterThan(-1)
    expect(text.indexOf('From now on')).toBeLessThan(text.indexOf('The history of its code gives no reason.'))
    expect(text).toContain('Ask again')
  })
})
