/** RUL-7: the page **What changed?** (component tests; the presses are tried in `specs-what-changed.e2e.ts`). */
import { describe, expect, test } from 'bun:test'
import { AGENT_JOB_ERRORS, FeatureRecheck, FeatureRecheckItem, RECHECK_REASONS, type LatestFeatureRecheck, type RecheckFinding } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { minutesAgo, REFUSED_PROJECT, refusals, renderRefused } from '../../agent/__tests__/refused'
import { codeWords, groupOf, groupsOf, isAtWork, isQuiet, maySettle, recheckProblem } from '../model'
import { WhatChangedView } from '../WhatChangedPage'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const T0 = '2026-12-20T10:00:00.000Z'
const commit = { repository: 'acme/shop', from: 'a'.repeat(40), to: 'b'.repeat(40) }
let made = 0
const item = (over: Partial<FeatureRecheckItem> = {}): FeatureRecheckItem =>
  FeatureRecheckItem.parse({
    feature: { id: id(++made), name: `feature-${made}`, title: 'Refunds' },
    verdict: 'unchanged',
    reason: null,
    files: { moved: 0, changed: 0, gone: 0 },
    evidence: { found: 1, lost: 0 },
    commits: [commit],
    state: null,
    error: null,
    jobId: null,
    findings: [],
    right: 0,
    rightWaiting: 0,
    unsaid: { rules: 0, named: [] },
    settled: false,
    costUsd: 0,
    ...over,
  })
const changed = (over: Partial<FeatureRecheckItem> = {}) => item({ verdict: 'changed', state: 'waiting', jobId: over.state === undefined ? null : id(60), files: { moved: 0, changed: 2, gone: 0 }, ...over })
const recheck = (over: Partial<FeatureRecheck> = {}): FeatureRecheck =>
  FeatureRecheck.parse({ id: id(1_000), state: 'ready', error: null, createdBy: { id: id(1), name: 'Eddie Editor' }, startedBy: null, createdAt: T0, lookedAt: T0, endedAt: null, items: [], estimate: null, spentUsd: 0, allowed: [], ...over })
const nothing = () => {}
const view = (over: Partial<LatestFeatureRecheck> = {}) => {
  const data: LatestFeatureRecheck = { recheck: null, enabled: true, mayLook: true, ...over }
  return render(<WhatChangedView projectId="p" data={data} place={{ orgSlug: 'acme-dev', projectKey: 'NEX' }} mayLook={data.mayLook} busy={false} onLook={nothing} onStart={nothing} onStop={nothing} onSettle={nothing} onTakeLines={nothing} />)
}
const finding = (over: Partial<RecheckFinding> = {}): RecheckFinding => ({ verdict: 'changed', ref: 'REQ-REF-001', before: 'Above 500 euros.', after: 'Above 300 euros.', why: 'The limit is 300.', suggestion: { id: id(50), status: 'pending' }, asked: [], ...over })
const estimate = { features: 2, files: 5, lowUsd: 0.2, highUsd: 1, whole: { features: 40, files: 900, lowUsd: 8, highUsd: 40 } }

describe('before and while somebody looks', () => {
  test('nobody has looked: who may edit is offered it, who reads is told who can', () => {
    expect(view()).toContain('data-recheck-look')
    const reader = view({ mayLook: false })
    expect(textOf(reader)).toContain(en('specs.whatChanged.noneReader'))
    expect(reader).not.toContain('<button')
  })
  test('while the code is compared only stopping is offered', () => {
    const html = view({ recheck: recheck({ state: 'looking', lookedAt: null, allowed: ['stop'] }) })
    expect(textOf(html)).toContain(en('specs.whatChanged.run.looking'))
    expect([html.includes('data-recheck-stop'), html.includes('data-recheck-look')]).toEqual([true, false])
  })
  test('one that failed says why, one that was stopped that it was', () => {
    expect(textOf(view({ recheck: recheck({ state: 'failed', error: 'host_unavailable', lookedAt: null, endedAt: T0 }) }))).toContain(`${en('specs.whatChanged.run.failed')} ${en('specs.whatChanged.reason.hostSilent')}`)
    expect(textOf(view({ recheck: recheck({ state: 'stopped', lookedAt: null }) }))).toContain(en('specs.whatChanged.run.lookStopped'))
  })
})

describe('after a reading was stopped', () => {
  test('the features the agent had begun are finished: the page says so, and asks on until they are', () => {
    const begun = recheck({ state: 'stopped', items: [changed({ state: 'reading' }), changed({ state: 'reading' }), changed({ state: 'done' })], estimate, allowed: ['start'] })
    expect(isAtWork(begun)).toBe(true)
    expect(textOf(view({ recheck: begun }))).toContain('The agent finishes the 2 features it had begun.')
    const ended = recheck({ state: 'stopped', items: [changed({ state: 'done' }), changed()], estimate, allowed: ['start'] })
    expect(isAtWork(ended)).toBe(false)
    expect(view({ recheck: ended })).not.toContain('data-recheck-finishing')
    expect([isAtWork(null), isAtWork(recheck({ state: 'looking' })), isAtWork(recheck({ state: 'reading' })), isAtWork(recheck({ state: 'done' }))]).toEqual([false, true, true, false])
  })
})

describe('what was found', () => {
  test('nothing changed: that it cost nothing, and nothing to start', () => {
    const quiet = recheck({ state: 'done', endedAt: T0, items: [item({ settled: true }), item({ verdict: 'moved', settled: true, files: { moved: 3, changed: 0, gone: 0 } })] })
    const html = view({ recheck: quiet })
    expect(textOf(html)).toContain('nothing to read, and this cost nothing.')
    // QAL-2: it compared code with code, so it does not say that the rules are right, and leads to where they are not
    expect(textOf(html)).not.toContain('does what the rules say')
    expect(textOf(html)).toContain('not with the rules')
    expect(html).toMatch(/href="[^"]*\/differences"/)
    expect(html).not.toContain('data-recheck-start')
    expect(html).not.toContain('data-recheck-estimate')
    // a repository that was not compared, or code that is gone, is not quiet
    expect(isQuiet(quiet)).toBe(true)
    for (const more of [item({ verdict: 'gone' }), item({ verdict: 'unknown', reason: 'host_unavailable', commits: [] })]) expect(isQuiet({ ...quiet, items: [...quiet.items, more] })).toBe(false)
    expect(isQuiet({ state: 'done', items: [item({ verdict: 'unknown', reason: 'no_code', commits: [] })] })).toBe(false)
  })
  test('what the agent would read, and what it costs beside everything', () => {
    const html = view({ recheck: recheck({ items: [changed(), changed()], estimate, allowed: ['start'] }) })
    const text = textOf(html)
    for (const words of ['Eddie Editor looked on Dec 20, 2026.', '2 features may do something else now', 'no longer right: 5 changed files, each counted once for every feature', 'This costs about $0.20 to $1.00.', 'all 40 features again would cost about $8.00 to $40.00.', 'Let the agent read them', 'May do something else now (2)']) expect(text).toContain(words)
    expect(text).toContain('acme/shop from aaaaaaa to bbbbbbb')
    expect(text).not.toContain('not with the rules')
  })
  test('the groups: what needs a person first and open, the rest closed; a commit that is gone needs one', () => {
    const items = [item(), item({ verdict: 'moved' }), item({ verdict: 'gone', files: { moved: 0, changed: 0, gone: 1 } }), item({ verdict: 'unknown', reason: 'first_look' }), item({ verdict: 'unknown', reason: 'commit_gone' }), item({ verdict: 'unknown', reason: 'no_code', commits: [] }), changed()]
    expect(groupsOf(items).map((g) => g.group)).toEqual(['changed', 'left', 'gone', 'moved', 'first', 'same', 'none'])
    expect(groupOf(items[4]!)).toBe('left')
    const html = view({ recheck: recheck({ items }) })
    expect([...html.matchAll(/<(section|details)[^>]*data-recheck-group="(\w+)"/g)].map((m) => `${m[1]} ${m[2]}`)).toEqual(['section changed', 'section left', 'section gone', 'details moved', 'details first', 'details same', 'details none'])
  })
})

describe('one feature', () => {
  test('its findings: the words, why, the suggestion, and who is asked', () => {
    const findings = [
      finding({ asked: [{ id: id(7), name: 'Anna Adams' }, { id: id(8), name: 'Ben Bauer' }] }),
      finding({ verdict: 'gone', ref: null, after: null, suggestion: { id: id(51), status: 'accepted' } }),
      finding({ verdict: 'new', before: null, suggestion: null, why: '' }),
    ]
    const html = view({ recheck: recheck({ state: 'done', endedAt: T0, spentUsd: 0.25, items: [changed({ state: 'done', findings, right: 3, settled: true })] }) })
    const text = textOf(html)
    for (const words of ['Changed · REQ-REF-001', 'Until now: Above 500 euros.', 'Now: Above 300 euros.', 'Why: The limit is 300.', 'Anna Adams and Ben Bauer confirmed the old words and are asked which are right.', en('specs.whatChanged.suggestion.accepted'), en('specs.whatChanged.suggestion.none'), '3 rules are still right.', 'Cost so far: $0.25', en('specs.whatChanged.settled')]) expect(text).toContain(words)
    expect(html.match(/data-recheck-suggestion="(\w+)"/g)).toEqual(['data-recheck-suggestion="pending"', 'data-recheck-suggestion="accepted"', 'data-recheck-suggestion="none"'])
    // the one that waits is opened at its own place: a document can have many
    expect(html).toMatch(/data-recheck-suggestion="pending"><a[^>]*href="[^"]*\?suggestion=[0-9a-f-]{36}"/)
    // the words that differ are marked in both
    expect([...html.matchAll(/<mark[^>]*>([^<]*)<\/mark>/g)].map((m) => m[1])).toEqual(['500', '300'])
    // settled: nothing is left to say
    expect(html).not.toContain('data-recheck-settle="')
  })
  test('a rule that people decided to be right has no suggestion, and leads to that decision', () => {
    const html = view({ recheck: recheck({ state: 'done', endedAt: T0, items: [changed({ state: 'done', findings: [finding({ suggestion: null, decided: 3 })] })] }) })
    expect(textOf(html)).toContain(`${en('specs.whatChanged.suggestion.decided')} Open difference 3`)
    expect(textOf(html)).not.toContain(en('specs.whatChanged.suggestion.none'))
    expect(html).toMatch(/data-recheck-suggestion="decided">[^<]*<a[^>]*href="[^"]*\/differences\/3"/)
  })
  test('what the people who were asked have answered; nobody is asked any more once it is decided', () => {
    const person = (n: number, name: string, said?: RecheckFinding['asked'][number]['said']) => ({ id: id(n), name, ...(said ? { said } : {}) })
    const words = (over: Partial<RecheckFinding>) => textOf(view({ recheck: recheck({ state: 'done', endedAt: T0, items: [changed({ state: 'done', findings: [finding(over)] })] }) }))
    const some = words({ asked: [person(1, 'Anna', 'new'), person(2, 'Ben', 'old'), person(3, 'Cleo', 'other'), person(4, 'Dan', 'unknown'), person(5, 'Eva')] })
    for (const line of ['Anna says that the new words are right.', 'Ben says that the old words are right.', 'Cleo says that neither is right.', 'Dan confirmed the old words and does not know', 'Eva confirmed the old words and is asked which are right.']) expect(some).toContain(line)
    expect(words({ verdict: 'gone', after: null, asked: [person(1, 'Anna', 'new')] })).toContain('Anna says that this rule is gone.')
    const decided = words({ suggestion: { id: id(51), status: 'rejected' }, asked: [person(1, 'Anna', 'old'), person(5, 'Eva')] })
    expect(decided).toContain('Anna says that the old words are right.')
    expect(decided).not.toContain('is asked which')
  })
  test('what the agent could not judge is named, and a person can say that it is right', () => {
    const html = view({ recheck: recheck({ state: 'done', endedAt: T0, items: [changed({ state: 'done', unsaid: { rules: 60, named: [{ ref: 'REQ-REF-002', text: 'Free for 14 days.' }] }, error: 'cut', rightWaiting: 2, right: 2 })] }) })
    const text = textOf(html)
    for (const words of ['whether 60 rules are still right', 'REQ-REF-002 Free for 14 days.', 'and 59 more', en('specs.whatChanged.cut'), '2 rules are still right. 2 places in the code have other lines now.', 'Name the new lines of 2 places']) expect(text).toContain(words)
    expect(html).toContain('data-recheck-settle')
    // who only reads has no button
    expect(view({ mayLook: false, recheck: recheck({ items: [changed()] }) })).not.toContain('<button')
    // a file that the repository hides from the agent is another reason than too much code
    const hidden = textOf(view({ recheck: recheck({ state: 'done', endedAt: T0, items: [changed({ state: 'done', error: 'hidden' })] }) }))
    expect([hidden.includes(en('specs.whatChanged.hidden')), hidden.includes(en('specs.whatChanged.cut'))]).toEqual([true, false])
  })
  test('a repository that was left out, and a job that failed, say why', () => {
    const text = textOf(view({ recheck: recheck({ items: [changed({ reason: 'access_refused' }), changed({ state: 'failed', error: 'timeout' })] }) }))
    expect(text).toContain(`${en('specs.whatChanged.leftOut')} ${en('specs.whatChanged.reason.accessRefused')}`)
    expect(text).toContain(en(AGENT_JOB_ERRORS.timeout))
  })
  test('what a person said to be right is not counted as read by the agent', () => {
    // the job of a feature that the agent read is deleted after a while, so its id says nothing
    const items = [changed({ state: 'done', jobId: null, settled: true }), changed({ state: 'done', jobId: null, settled: true, right: 5 }), changed({ state: 'reading' })]
    const html = view({ recheck: recheck({ state: 'reading', items }) })
    expect(textOf(html)).toContain(en('specs.whatChanged.run.reading_other', { done: '1', number: '2' }))
    expect(textOf(html).split(en('specs.whatChanged.state.byPerson'))).toHaveLength(2)
    // nobody started the agent, and nothing is left for it
    expect(textOf(view({ recheck: recheck({ state: 'done', endedAt: T0, items: [items[0]!] }) }))).toContain(en('specs.whatChanged.run.nothingToRead'))
  })
  test('nothing can be said of what is being read, was not compared, or is settled', () => {
    expect([changed(), item({ verdict: 'gone' }), changed({ state: 'reading' }), item({ verdict: 'unknown', reason: 'no_code', commits: [] }), item({ settled: true })].map(maySettle)).toEqual([true, true, false, false, false])
  })
})

describe('codes in words', () => {
  test('each reason has words; a job with its own cost limit is not the day\'s', () => {
    for (const reason of RECHECK_REASONS) expect(en(codeWords(reason).key, codeWords(reason).values)).not.toContain('{{')
    expect(codeWords('cost_limit').key).toBe('specs.whatChanged.error.costLimit')
    expect(codeWords('cost_limit', true).key).toBe(AGENT_JOB_ERRORS.cost_limit)
    expect(codeWords('something_new')).toEqual({ key: 'specs.whatChanged.error.other', values: { code: 'something_new' } })
  })
  test('refusals: somebody was first, and no AI connection', () => {
    const refusal = (code: string, status: number, details: Record<string, unknown> = {}) => Object.assign(new Error('x'), { name: 'PlatformError', code, status, details })
    expect(recheckProblem(refusal('conflict', 409, { reason: 'recheck_active' }))).toMatchObject({ key: 'specs.whatChanged.refused.active', stale: true })
    expect(recheckProblem(refusal('conflict', 409, { reason: 'recheck_state' }))).toMatchObject({ key: 'specs.whatChanged.refused.state', stale: true })
    expect(recheckProblem(refusal('agent_not_ready', 409)).key).toStartWith('specs.agent.errors.')
  })
})

describe('the AI provider refuses', () => {
  const shown = (items: FeatureRecheckItem[]) => {
    const data: LatestFeatureRecheck = { recheck: recheck({ state: 'done', createdAt: minutesAgo(3), lookedAt: minutesAgo(3), items }), enabled: true, mayLook: true }
    return renderRefused(<WhatChangedView projectId={REFUSED_PROJECT} data={data} place={{ orgSlug: 'acme-dev', projectKey: 'NEX' }} mayLook busy={false} onLook={nothing} onStart={nothing} onStop={nothing} onSettle={nothing} onTakeLines={nothing} />)
  }
  test('once for all the features that the agent could not read', async () => {
    const failed = (n: number, error: string) => changed({ feature: { ...item().feature, id: id(900 + n) }, state: 'failed', error })
    expect(refusals(await shown([failed(1, 'turn_failed'), failed(2, 'turn_failed')]))).toBe(1)
    expect(refusals(await shown([failed(1, 'cost_limit')]))).toBe(0)
  })
})
