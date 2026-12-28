/**
 * SAG-06 M2's pure parts: the spec sections an update may name and their replacement, the conclusion and counts, what
 * GitHub shows of a verdict (a public repository the counts only; model text inert and masked; the 60,000-character
 * cut), the reasons of a check that could not run, the updates kept per document, and the kind's registration.
 */
import { describe, expect, test } from 'bun:test'
import { ApiError } from '../../http/errors.ts'
import { agentJobKind } from '../../specs/agent-jobs/service.ts'
import { DAILY_COST_LIMIT_KEY } from '../../specs/agent-jobs/limits.ts'
import { driftConclusion, driftCounts } from '../conclusion.ts'
import { chooseSpec, DRIFT_JOB_KIND, keptUpdates, maskVerdict, reasonOfFinishedJob, refusalOf, startDriftAgent } from '../drift-check-kind.ts'
import { OUTPUT_MAX_CHARS } from '../github-writes.ts'
import { reasonOutput } from '../output.ts'
import { driftHeadings, driftSectionRange, replaceDriftSection } from '../sections.ts'
import { codeSpan, COMMENT_MARKER, commentBody, countsLine, verdictOutput, verdictTitle } from '../summary.ts'
import { wantsComment } from '../comment.ts'

const REQ = [
  '# Requirements',
  '',
  '## Requirement 1: Lockout',
  '',
  'Five failures lock.',
  '',
  '```text',
  '## not a heading',
  '```',
  '',
  '#### Acceptance Criteria',
  '',
  '1. WHEN five sign-ins fail THEN the system SHALL lock',
  '',
  '## Requirement 2: Mail',
  '',
  '#### Acceptance Criteria',
  '',
  '1. WHEN it locks THEN the system SHALL mail',
  '',
].join('\n')

describe('the sections a spec update may name', () => {
  test('headings of level 2 or deeper that appear once; a # line in a code fence is no heading', () => {
    expect(driftHeadings(REQ, 'requirements')).toEqual(['Requirement 1: Lockout', 'Requirement 2: Mail'])
  })

  test('a section runs to the next heading of its level or higher', () => {
    expect(driftSectionRange(REQ, 'requirements', 'Requirement 1: Lockout')).toEqual({ from: 1, to: 6 })
    expect(driftSectionRange(REQ, 'requirements', 'Acceptance Criteria')).toBeNull()
    expect(driftSectionRange(REQ, 'requirements', 'Requirements')).toBeNull()
  })

  test('the replacement keeps the rest of the document as it was', () => {
    const out = replaceDriftSection(REQ, 'requirements', 'Requirement 1: Lockout', '## Requirement 1: Lockout\n\nThree failures lock.\n')!
    expect(out).toBe(['# Requirements', '', '## Requirement 1: Lockout', '', 'Three failures lock.', '', '## Requirement 2: Mail', '', '#### Acceptance Criteria', '', '1. WHEN it locks THEN the system SHALL mail', ''].join('\n'))
    // a section without its heading line keeps the old one; the last section; CRLF documents stay CRLF
    expect(replaceDriftSection(REQ, 'requirements', 'Requirement 2: Mail', 'Mail at once.')!.endsWith('## Requirement 2: Mail\n\nMail at once.\n')).toBe(true)
    const crlf = REQ.replace(/\n/g, '\r\n')
    expect(replaceDriftSection(crlf, 'requirements', 'Requirement 2: Mail', 'Mail at once.')!.endsWith('## Requirement 2: Mail\r\n\r\nMail at once.\r\n')).toBe(true)
    expect(replaceDriftSection(REQ, 'requirements', 'Requirement 9', 'x')).toBeNull()
  })

  test('a section written at another heading level stays in its chapter', () => {
    const doc = ['# Design', '', '### Admin 组件', '', '#### Orders（修改）', '', 'Old.', '', '#### Coupons', '', 'Stay.', ''].join('\n')
    const at = (section: string) => replaceDriftSection(doc, 'design', 'Orders（修改）', section)!.split('\n').filter((line) => line.includes('#'))
    const kept = ['# Design', '### Admin 组件', '#### Orders（修改）', '#### Coupons']
    expect(at('### Orders（修改）\n\nNew.')).toEqual(kept)
    expect(at('##### Orders（修改）\n\nNew.')).toEqual(kept)
    // What is under it moves with it, a # line in a code fence does not
    expect(at('## Orders（修改）\n\nNew.\n\n### Close\n\n```sh\n# a comment\n```\n')).toEqual(['# Design', '### Admin 组件', '#### Orders（修改）', '##### Close', '# a comment', '#### Coupons'])
    // Without its own heading the first heading under it is not taken for it
    expect(at('##### Close\n\nNew.')).toEqual(['# Design', '### Admin 组件', '#### Orders（修改）', '##### Close', '#### Coupons'])
  })

  test('per document, an update whose section overlaps one kept before it is dropped', () => {
    const documents = [{ target: 'requirements' as const, documentId: 'd1', kind: 'requirements' as const, base: REQ, headings: driftHeadings(REQ, 'requirements') }]
    const u = (heading: string) => ({ document: 'requirements' as const, heading, reason: '', newSectionMarkdown: `## ${heading}\n` })
    const kept = keptUpdates({ items: [], unexpected: [], differences: [], differencesLeft: 0, specUpdates: [u('Requirement 1: Lockout'), u('Requirement 1: Lockout'), u('Requirement 2: Mail')] }, documents)
    expect(kept.map((k) => k.heading)).toEqual(['Requirement 1: Lockout', 'Requirement 2: Mail'])
    expect(keptUpdates({ items: [], unexpected: [], differences: [], differencesLeft: 0, specUpdates: [{ ...u('Lockout'), document: 'design' }] }, documents)).toEqual([])
  })
})

describe('the conclusion and the counts', () => {
  const v = (verdicts: string[], updates = 0, unexpected = 0) => ({
    items: verdicts.map((verdict, i) => ({ key: `NEX-${i + 1}`, verdict: verdict as 'matches', evidence: '' })),
    specUpdates: Array.from({ length: updates }, () => ({ document: 'requirements' as const, heading: 'h', reason: '', newSectionMarkdown: 'x' })),
    unexpected: Array.from({ length: unexpected }, () => ({ path: 'p', why: '' })),
    differences: [],
    differencesLeft: 0,
  })

  test('success only when every item matches with no update and nothing unexpected; else the setting', () => {
    expect(driftConclusion(v(['matches', 'matches']), 'failure')).toBe('success')
    expect(driftConclusion(v(['matches', 'partial']), 'neutral')).toBe('neutral')
    expect(driftConclusion(v(['matches', 'differs']), 'failure')).toBe('failure')
    expect(driftConclusion(v(['matches'], 1), 'neutral')).toBe('neutral')
    expect(driftConclusion(v(['matches'], 0, 1), 'failure')).toBe('failure')
    expect(driftConclusion(v([]), 'neutral')).toBe('neutral')
  })

  test('counts by verdict', () => {
    expect(driftCounts(v(['matches', 'partial', 'differs', 'not_addressed', 'matches'], 2, 1), 3)).toEqual({ items: 5, matches: 2, partial: 1, differs: 1, notAddressed: 1, specUpdates: 2, unexpected: 1, suggestions: 3 })
  })
})

describe('what GitHub shows of a verdict', () => {
  const counts = { items: 2, matches: 1, partial: 0, differs: 1, notAddressed: 0, specUpdates: 1, unexpected: 1, suggestions: 2 }
  const verdict = {
    items: [
      { key: 'NEX-1', verdict: 'matches' as const, evidence: 'src/a.ts:1 does it' },
      { key: 'NEX-2', verdict: 'differs' as const, evidence: 'see `x` | <img src=x onerror=alert(1)> @octocat #12 [link](https://evil.test) ![i](https://evil.test/i.png)' },
    ],
    unexpected: [{ path: 'src/debug.ts', why: 'A debug endpoint' }],
    specUpdates: [{ document: 'requirements' as const, heading: 'Requirement 1: Lockout', reason: 'Three now', suggestions: 2 }],
  }
  const base = { counts, verdict, detailsUrl: 'https://app.test/d', itemUrl: (k: string) => `https://app.test/i/${k}`, reviewUrl: 'https://app.test/s/lockout?drift=1' }

  test('a private repository: a row per item with its link, verdict and evidence, the unexpected changes, the spec updates by count', () => {
    const out = verdictOutput({ ...base, repositoryPrivate: true })
    expect(out.title).toBe('1 of 2 work items match the spec')
    expect(out.summary).toContain('| [NEX-1](https://app.test/i/NEX-1) | Matches | `src/a.ts:1 does it` |')
    expect(out.summary).toContain('- `src/debug.ts`: `A debug endpoint`')
    expect(out.summary).toContain('**Spec updates:** requirements.md (1 section); 2 suggestions for a person to accept or reject. [Review the suggested spec changes](https://app.test/s/lockout?drift=1)')
    expect(out.summary).not.toContain('Requirement 1')
    expect(out.summary.endsWith('[Details in Nexgile](https://app.test/d)')).toBe(true)
  })

  test("the agent's words are one inert code span: no early backtick, the table's | escaped", () => {
    const row = verdictOutput({ ...base, repositoryPrivate: true }).summary.split('\n').find((l) => l.startsWith('| [NEX-2]'))!
    expect(row).toBe("| [NEX-2](https://app.test/i/NEX-2) | Differs | `see 'x' \\| <img src=x onerror=alert(1)> @octocat #12 [link](https://evil.test) ![i](https://evil.test/i.png)` |")
    expect(codeSpan('a\nb\u0007c')).toBe('`a b c`')
    expect(codeSpan('')).toBe('–')
    expect([...codeSpan('e'.repeat(400))].length).toBe(300 + 2)
  })

  test('a public repository: the title, the counts and the link only', () => {
    const out = verdictOutput({ ...base, repositoryPrivate: false })
    expect(out.summary).toBe(`${countsLine(counts)}\n\n[Details in Nexgile](https://app.test/d)`)
    for (const hidden of ['NEX-', 'src/', 'debug', 'octocat', 'Requirement', 'requirements.md']) expect(`${out.title}${out.summary}`).not.toContain(hidden)
  })

  test('a long list stops before 60,000 characters with "and N more"', () => {
    const many = Array.from({ length: 400 }, (_, i) => ({ key: `NEX-${i + 1}`, verdict: 'partial' as const, evidence: 'e'.repeat(300) }))
    const out = verdictOutput({ ...base, repositoryPrivate: true, counts: { ...counts, items: 400 }, verdict: { ...verdict, items: many } })
    expect(out.summary.length).toBeLessThanOrEqual(OUTPUT_MAX_CHARS)
    expect(out.summary).toMatch(/\| and \d+ more \| \| \|/)
    expect(out.summary).toContain('[Details in Nexgile](https://app.test/d)')
  })

  test('titles, the comment and when it is wanted', () => {
    expect(verdictTitle({ items: 1, matches: 0 })).toBe('0 of 1 work item matches the spec')
    expect(verdictTitle({ items: 3, matches: 2 })).toBe('2 of 3 work items match the spec')
    // every item matches and the check is no success all the same: a host's list of checks shows only the title, so it says why
    expect(verdictTitle({ items: 1, matches: 1, specUpdates: 1, unexpected: 0 })).toBe('1 of 1 work item matches the spec, but 1 spec section would change')
    expect(verdictTitle({ items: 2, matches: 2, specUpdates: 2, unexpected: 1, contractChanges: 1 })).toBe('2 of 2 work items match the spec, but 2 spec sections would change, 1 change is covered by no linked item and 1 breaking difference from an API contract')
    // an item that does not match is reason enough
    expect(verdictTitle({ items: 2, matches: 1, specUpdates: 2, unexpected: 1 })).toBe('1 of 2 work items match the spec')
    // #1118: a difference of an API file that the pull request leaves alone is information only: the check is a success,
    // so its title gives no "but"; one in a file it changes counts, and so does a changed file that is gone
    const contract = (changed: boolean, breaking: number, state: 'compared' | 'file_missing' = 'compared') =>
      ({ documentId: '00000000-0000-7000-8000-000000000001', spec: 'orders', name: 'orders.yaml', path: 'api/orders.yaml', changed, state, breaking, notes: 0, changes: [] })
    const matching = { items: [{ key: 'NEX-1', verdict: 'matches' as const, evidence: 'src/a.ts:1 does it' }], unexpected: [], specUpdates: [], differences: [], differencesLeft: 0 }
    const of = (items: ReturnType<typeof contract>[]) => {
      const contracts = { items, total: items.length }
      const all = { items: 1, matches: 1, partial: 0, differs: 0, notAddressed: 0, specUpdates: 0, unexpected: 0, suggestions: 0, contractChanges: items.reduce((n, c) => n + c.breaking, 0) }
      return { conclusion: driftConclusion(matching, 'neutral', contracts), title: verdictOutput({ repositoryPrivate: true, counts: all, verdict: { ...matching, contracts }, detailsUrl: 'https://app.test/d', itemUrl: (k) => `https://app.test/i/${k}`, reviewUrl: null }).title }
    }
    expect(of([contract(false, 3)])).toEqual({ conclusion: 'success', title: '1 of 1 work item matches the spec' })
    expect(of([contract(false, 3), contract(true, 2)])).toEqual({ conclusion: 'neutral', title: '1 of 1 work item matches the spec, but 2 breaking differences from an API contract' })
    expect(of([contract(true, 0, 'file_missing')])).toEqual({ conclusion: 'neutral', title: '1 of 1 work item matches the spec, but 1 API file of a contract is gone or cannot be read' })
    expect(of([contract(true, 0)])).toEqual({ conclusion: 'success', title: '1 of 1 work item matches the spec' })
    // the report is gone (cleared): the title has the counts alone, as before
    expect(verdictOutput({ repositoryPrivate: true, counts: { items: 1, matches: 1, partial: 0, differs: 0, notAddressed: 0, specUpdates: 0, unexpected: 0, suggestions: 0, contractChanges: 3 }, verdict: null, detailsUrl: 'https://app.test/d', itemUrl: (k) => k, reviewUrl: null }).title).toBe('1 of 1 work item matches the spec, but 3 breaking differences from an API contract')
    expect(commentBody({ title: 't', summary: 's' })).toBe(`${COMMENT_MARKER}\n### Nexgile drift check: t\n\ns`)
    const row = { repositoryPrivate: true, reason: null, counts, status: 'completed' as const, staleFrom: null }
    expect(wantsComment(row, true)).toBe(true)
    expect(wantsComment(row, false)).toBe(false)
    expect(wantsComment({ ...row, repositoryPrivate: false }, true)).toBe(false)
    expect(wantsComment({ ...row, reason: 'could_not_run:timeout', counts: null }, true)).toBe(false)
    expect(wantsComment({ ...row, status: 'stale', staleFrom: 'completed' }, true)).toBe(true)
  })
})

describe('a check that could not run', () => {
  test("a finished job's reason: feature_disabled as it is, else could_not_run with its code", () => {
    expect(reasonOfFinishedJob('refused', 'feature_disabled')).toBe('feature_disabled')
    expect(reasonOfFinishedJob('failed', 'timeout')).toBe('could_not_run:timeout')
    expect(reasonOfFinishedJob('canceled', 'canceled')).toBe('could_not_run:canceled')
    expect(reasonOfFinishedJob('succeeded', undefined)).toBe('could_not_run:no_verdict')
  })

  test('a refused job: the daily limits skip the check with the limit named; anything else is neutral', () => {
    expect(refusalOf(new ApiError('quota_exceeded', 'x', { details: { limitKey: DAILY_COST_LIMIT_KEY } }))).toEqual({ status: 'skipped', conclusion: 'skipped', reason: 'cost_limit' })
    expect(refusalOf(new ApiError('quota_exceeded', 'x', { details: { limitKey: 'specs.agent_jobs.daily' } }))).toEqual({ status: 'skipped', conclusion: 'skipped', reason: 'jobs_limit' })
    expect(refusalOf(new ApiError('feature_disabled'))).toEqual({ status: 'completed', conclusion: 'neutral', reason: 'feature_disabled' })
    expect(refusalOf(new ApiError('forbidden'))).toEqual({ status: 'completed', conclusion: 'neutral', reason: 'could_not_run:forbidden' })
    expect(reasonOutput('cost_limit', 'https://d').title).toBe("Daily cost limit for the organisation's agent jobs reached")
    expect(reasonOutput('jobs_limit', 'https://d').summary).toContain('`jobs_limit`')
    expect(reasonOutput('feature_disabled', 'https://d').summary).toContain('`feature_disabled`')
  })
})

describe('the job', () => {
  test('the spec most items belong to, the first on a tie; none without one', () => {
    expect(chooseSpec([{ specId: 'b' }, { specId: 'a' }, { specId: 'a' }])).toBe('a')
    expect(chooseSpec([{ specId: null }, { specId: 'b' }, { specId: 'a' }])).toBe('b')
    expect(chooseSpec([{ specId: null }])).toBeNull()
  })

  test('every string of a verdict is masked', () => {
    const key = ['AK', 'IA', 'QQQQ', 'TESTKEYEXAMP'].join('')
    const out = maskVerdict({
      items: [{ key: 'NEX-1', verdict: 'differs', evidence: `uses ${key}` }],
      specUpdates: [{ document: 'design', heading: 'h', reason: `r ${key}`, newSectionMarkdown: `## h\n\n${key}\n` }],
      unexpected: [{ path: `p/${key}`, why: `w ${key}` }],
      differences: [],
      differencesLeft: 0,
    })
    expect(JSON.stringify(out)).not.toContain(key)
    expect(out.items[0]!.key).toBe('NEX-1')
  })

  test('the kind is registered once while drift runs, and removed when it stops', () => {
    const stop = startDriftAgent(() => null)
    expect(agentJobKind(DRIFT_JOB_KIND)?.kind).toBe('drift_check')
    expect(() => startDriftAgent(() => null)).toThrow()
    stop()
    expect(agentJobKind(DRIFT_JOB_KIND)).toBeUndefined()
    startDriftAgent(() => null)()
  })
})
