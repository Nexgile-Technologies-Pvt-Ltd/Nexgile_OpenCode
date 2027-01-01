/**
 * SAG-08's two agent checks in the web app: what the Analyze tab and the Check against code panel show (the model,
 * rendered with `react-dom/server` and the real English strings), and the check's store with a scripted client and
 * timers run by hand.
 *
 * - The Analyze tab: who sees the button, the findings grouped as the desktop groups them, each place a keyboard button,
 *   "Show suggestion" for a rewrite that became one and "No fix proposed" for one that did not, the polite status line
 *   (test plan A1, A2, A16).
 * - The proposals: Accept for an open done proposal, disabled with its reason when stale, never for a partly done one;
 *   nothing for a viewer; evidence shown as text (A5, A9, C7).
 * - The store: the spec's newest check with its report and proposals, a press sends one create, the job is read until
 *   final and then its proposals, decisions replace the proposals they name and tell the page, a stale answer shows
 *   its sentence and the server's state, and an answer for another spec is dropped.
 */
import { describe, expect, test } from 'bun:test'
import type { AgentJob, AnalyzeReport, CheckReport, WorkItemStatusProposal } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { findingWords } from '@nexgile/spec-editor/finding-words'
import { AnalyzePanelView, analyzeStatusLine, type AnalyzePanelViewProps } from '../AnalyzePanel'
import { CheckPanelView, checkStatusLine, type CheckPanelViewProps } from '../CheckPanel'
import { createCheckStore } from '../check-store'
import {
  acceptableCount,
  acceptState,
  analyzeActionShown,
  analyzePanelVisible,
  analyzeSummary,
  checkProblem,
  checkSummary,
  findingGroups,
  findingLine,
  wordsSince,
  rejectShown,
  shortCommit,
} from '../checks-model'
import { createAgentJobStore, POLL_MS } from '../store'

const ORG = '01a2273d-97a2-7000-9e62-0000000000f1'
const PROJECT = '01a2273d-97a2-7000-9e62-0000000000a1'
const SPEC = '01a2273d-97a2-7000-9e62-0000000000c1'
const OTHER_SPEC = '01a2273d-97a2-7000-9e62-0000000000c2'
const DOC = '01a2273d-97a2-7000-9e62-0000000000d1'
const COMMIT = '0123456789abcdef0123456789abcdef01234567'
const SUGGESTION = '01a2273d-97a2-7000-9e62-0000000000b1'

const job = (n: number, o: Partial<AgentJob> = {}): AgentJob => ({
  id: `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`,
  projectId: PROJECT,
  specId: SPEC,
  documentId: null,
  kind: 'check_against_code',
  target: null,
  source: 'person',
  requestedBy: 'u1',
  requestedByName: 'Ann Owner',
  automationId: null,
  status: 'queued',
  instruction: null,
  hasSelection: false,
  model: null,
  inputTokens: null,
  outputTokens: null,
  costUsd: null,
  maxCostUsd: 1,
  suggestionCount: 0,
  guessCount: 0,
  skippedCount: 0,
  errorCode: null,
  errorDetail: null,
  createdAt: `2026-12-03T10:00:${String(n).padStart(2, '0')}.000Z`,
  startedAt: null,
  finishedAt: null,
  ...o,
})

const analyzeReport = (o: Partial<AnalyzeReport> = {}): AnalyzeReport => ({
  kind: 'analyze_requirements',
  deterministic: {
    requirementCount: 2,
    criterionCount: 3,
    earsCount: 2,
    counts: { ambiguity: 1, ears: 1, structure: 0, inconsistency: 0, 'missing-edge-case': 1 },
    findings: [
      { id: 'F1', category: 'ears', severity: 'error', criterionId: '1.1', requirementId: '1', line: 8, message: 'Criterion 1.1 uses "should" instead of SHALL.' },
      { id: 'F2', category: 'missing-edge-case', severity: 'warning', requirementId: '1', line: 2, message: 'No criterion covers a failure.', suggestion: 'IF the save fails THEN THE system SHALL keep the text' },
      { id: 'F3', category: 'ambiguity', severity: 'warning', criterionId: '1.1', line: 8, message: 'Criterion 1.1 uses the vague term "fast".' },
    ],
  },
  counts: { deterministic: 3 },
  ...o,
})

const withAgent = analyzeReport({
  agent: {
    findings: [
      { category: 'ambiguity', severity: 'warning', criterionId: '1.1', message: 'Which requests count?', rewrite: 'WHEN 30 minutes pass THEN THE system SHALL end the session.', suggestionId: SUGGESTION },
      { category: 'ambiguity', severity: 'warning', criterionId: '2.1', message: 'Vague warning.', rewriteDropped: 'not_ears' },
      { category: 'inconsistency', severity: 'info', requirementId: '2', message: '<b>Two limits</b> disagree.' },
    ],
  },
  counts: { deterministic: 3, agent: 3, rewrites: 2, fixed: 1, noFix: 2 },
})

const proposal = (n: number, o: Partial<WorkItemStatusProposal> = {}): WorkItemStatusProposal => ({
  id: `01a2273d-97a2-7000-9e62-${String(100 + n).padStart(12, '0')}`,
  jobId: job(1).id,
  workItemId: `01a2273d-97a2-7000-9e62-${String(200 + n).padStart(12, '0')}`,
  workItemKey: `NEX-${n}`,
  workItemTitle: `Item ${n}`,
  workItemStatus: 'ready',
  itemVersion: 2,
  proposedStatus: 'done',
  verdict: 'done',
  evidence: `Evidence ${n}`,
  baseCommit: COMMIT,
  state: 'open',
  decidedBy: null,
  decidedByName: null,
  decidedAt: null,
  createdAt: '2026-12-03T10:01:00.000Z',
  ...o,
})

const checkReport = (o: Partial<CheckReport> = {}): CheckReport => ({ kind: 'check_against_code', items: ['NEX-1', 'NEX-2', 'NEX-3'], itemIds: [], counts: { items: 3 }, ...o })

const noop = () => {}

// ── the model ───────────────────────────────────────────────────────────────

describe('when Analyze requirements shows', () => {
  const ctx = (o: { kind?: string; specId?: string | null; allowed?: string[] } = {}) => ({ kind: (o.kind ?? 'requirements') as 'requirements', specId: o.specId === undefined ? SPEC : o.specId, allowed: o.allowed ?? ['document.read', 'document.suggest'] })
  test("on a spec's requirements and bugfix documents; the button to people who may suggest", () => {
    expect(analyzePanelVisible(ctx())).toBe(true)
    expect(analyzePanelVisible(ctx({ kind: 'bugfix' }))).toBe(true)
    expect(analyzePanelVisible(ctx({ kind: 'design' }))).toBe(false)
    expect(analyzePanelVisible(ctx({ kind: 'steering', specId: null }))).toBe(false)
    expect(analyzeActionShown(ctx())).toBe(true)
    expect(analyzeActionShown(ctx({ allowed: ['document.read'] }))).toBe(false)
    expect(analyzeActionShown(ctx({ kind: 'tasks' }))).toBe(false)
  })
})

describe('the findings', () => {
  test('grouped as the desktop groups them (inconsistencies, ambiguities, missing edge cases, structure, EARS), checks before the agent', () => {
    const groups = findingGroups(withAgent)
    expect(groups.map((g) => g.group)).toEqual(['inconsistency', 'ambiguity', 'missing-edge-case', 'ears'])
    expect(groups[1]!.findings.map((f) => [f.key, f.from])).toEqual([
      ['d-F3', 'check'],
      ['a-0', 'agent'],
      ['a-1', 'agent'],
    ])
    expect(groups[1]!.findings[1]).toMatchObject({ suggestionId: SUGGESTION, noFix: false })
    expect(groups[1]!.findings[2]).toMatchObject({ noFix: true })
    expect(groups[1]!.findings[2]!.suggestionId).toBeUndefined()
  })

  test('the summary: what was read and how many each pass found', () => {
    expect(analyzeSummary(analyzeReport())).toEqual({ requirements: 2, criteria: 3, checks: 3, agent: null, fixed: 0, truncated: 0 })
    expect(analyzeSummary(withAgent)).toEqual({ requirements: 2, criteria: 3, checks: 3, agent: 3, fixed: 1, truncated: 0 })
  })

  test("a finding's place: its criterion, else its requirement, else its line, in the document as it is now", () => {
    const md = '# Requirements Document: X\n\n### Requirement 1: Fast\n\n#### Acceptance Criteria\n\n1. WHEN a person saves THEN THE system SHALL store it.\n2. WHEN a person leaves THEN THE system SHALL keep it.\n'
    expect(findingLine({ criterionId: '1.2' }, md)).toBe(7)
    expect(findingLine({ requirementId: '1' }, md)).toBe(2)
    // an edit since the analysis: the criterion's line now, not the line the server read
    expect(findingLine({ criterionId: '1.1', line: 40 }, md)).toBe(6)
    expect(findingLine({ line: 3 }, md)).toBe(3)
    expect(findingLine({ line: 400 }, md)).toBeNull()
    expect(findingLine({ criterionId: '9.9' }, md)).toBeNull()
    expect(findingLine({}, md)).toBeNull()
  })

  test('the words that a finding is about: the same, others, or no longer there; a line is followed to where its words stand', () => {
    const md = '# Requirements Document: X\n\n## Introduction\n\nSaving is slow.\n\n### Requirement 1: Fast\n\n#### Acceptance Criteria\n\n1. WHEN a person saves THEN THE system SHALL store it.\n2. WHEN a person leaves THEN THE system SHALL keep it.\n'
    const read = findingWords(md)
    const about = (place: { criterionId?: string; requirementId?: string; line?: number }) => ({ ...place, words: read.keyOf(place)! })
    const since = (place: { criterionId?: string; requirementId?: string; line?: number }, now: string) => wordsSince(about(place), findingWords(now))
    const [first, second, requirement, line] = [{ criterionId: '1.1' }, { criterionId: '1.2' }, { requirementId: '1' }, { line: 4 }]
    for (const place of [first, second, requirement, line]) expect(since(place, md)).toBeNull()
    const other = md.replace('SHALL store it', 'SHALL store it within a second')
    expect([first, second, requirement, line].map((p) => since(p, other))).toEqual(['changed', null, 'changed', null])
    const shorter = md.replace(/\n2\. WHEN[^\n]*/, '').replace('Saving is slow.', 'Saving is fast.')
    expect([first, second, requirement, line].map((p) => since(p, shorter))).toEqual([null, 'gone', 'changed', 'gone'])
    // the line stands further down by now: not changed, and the link goes there
    const below = md.replace('## Introduction\n', '## Introduction\n\nRead this first.\n')
    expect(since(line, below)).toBeNull()
    expect(findingLine(about(line), below)).toBe(6)
    expect(findingLine(about(line), shorter)).toBeNull()
    // nobody can tell: a report from before the key was kept, and a document that is not read yet
    expect(wordsSince({ criterionId: '1.1' }, findingWords(other))).toBeNull()
    expect(wordsSince(about(first), null)).toBeNull()
  })
})

describe('the proposals', () => {
  test('Accept for an open done proposal; disabled when stale; hidden for partly done, decided, or a viewer', () => {
    expect(acceptState(proposal(1), true)).toBe('enabled')
    expect(acceptState(proposal(1, { state: 'stale' }), true)).toBe('disabled')
    expect(acceptState(proposal(1, { verdict: 'partial' }), true)).toBe('hidden')
    expect(acceptState(proposal(1, { state: 'accepted' }), true)).toBe('hidden')
    expect(acceptState(proposal(1, { state: 'rejected' }), true)).toBe('hidden')
    expect(acceptState(proposal(1), false)).toBe('hidden')
    expect(rejectShown(proposal(1, { verdict: 'partial' }), true)).toBe(true)
    expect(rejectShown(proposal(1, { state: 'stale' }), true)).toBe(false)
    expect(rejectShown(proposal(1), false)).toBe(false)
    expect(acceptableCount([proposal(1), proposal(2, { verdict: 'partial' }), proposal(3, { state: 'stale' }), proposal(4)])).toBe(2)
  })

  test('the numbers of a check, the short commit, and the sentences of refusals', () => {
    expect(checkSummary(checkReport())).toEqual({ items: 3, done: null, partial: null, notDone: null })
    expect(checkSummary(checkReport({ verdict: { done: ['NEX-1'], partial: [] }, counts: { items: 3, done: 1, partial: 0, notDone: 2 } }))).toEqual({ items: 3, done: 1, partial: 0, notDone: 2 })
    expect(shortCommit(COMMIT)).toBe('0123456789ab')
    const refusal = (code: string, status: number) => Object.assign(new Error(code), { code, status })
    expect(checkProblem(refusal('no_repository', 409)).key).toBe('specs.agent.check.errors.noRepository')
    expect(checkProblem(refusal('too_many_items', 422)).key).toBe('specs.agent.check.errors.tooManyItems')
    expect(checkProblem(refusal('stale', 409)).key).toBe('specs.agent.check.errors.stale')
    expect(checkProblem(refusal('invalid_target', 422)).key).toBe('specs.agent.check.errors.noOpenItems')
    expect(checkProblem(refusal('feature_disabled', 403)).key).toBe('specs.agent.errors.featureDisabled')
    expect(checkProblem(refusal('forbidden', 403)).key).toBe('specs.agent.errors.forbidden')
    for (const p of [refusal('no_repository', 409), refusal('stale', 409)]) expect(en(checkProblem(p).key)).not.toBe(checkProblem(p).key)
  })
})

// ── the Analyze tab ─────────────────────────────────────────────────────────

function analyzeProps(o: Partial<AnalyzePanelViewProps> = {}): AnalyzePanelViewProps {
  return { job: null, canStart: true, busy: false, problem: null, onStart: noop, onGo: noop, onShowSuggestion: noop, ...o }
}

describe('the Analyze tab', () => {
  const t = (key: string, values?: Record<string, unknown>) => en(key, values)

  test('A1: right after the press, the checks\' findings with the agent at work; the status line is polite', () => {
    const html = render(<AnalyzePanelView {...analyzeProps({ job: job(2, { kind: 'analyze_requirements', documentId: DOC, target: 'requirements', result: analyzeReport() }) })} />)
    expect(html).toContain('role="status" aria-live="polite"')
    const text = textOf(html)
    expect(text).toContain(analyzeStatusLine(job(2, { kind: 'analyze_requirements' }), t))
    expect(text).toContain(en('specs.agent.analyze.summary', { requirements: 2, criteria: 3 }))
    for (const g of ['specs.agent.analyze.group.ears', 'specs.agent.analyze.group.ambiguity', 'specs.agent.analyze.group.missingEdgeCase']) expect(text).toContain(en(g))
    expect(text).toContain('IF the save fails THEN THE system SHALL keep the text')
    // the button waits while the job runs
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-analyze-start=""/)
  })

  test('A2: a rewrite that became a suggestion has Show suggestion; the others say No fix proposed; each place is a keyboard button', () => {
    const html = render(<AnalyzePanelView {...analyzeProps({ job: job(3, { kind: 'analyze_requirements', status: 'succeeded', result: withAgent }) })} />)
    expect(html).toContain(`data-finding-suggestion="${SUGGESTION}"`)
    expect(html.match(/data-finding-no-fix=""/g)).toHaveLength(2)
    const goes = html.match(/<button type="button"[^>]*data-finding-go=""[^>]*>[^<]*</g) ?? []
    expect(goes.length).toBe(6)
    expect(textOf(html)).toContain(en('specs.agent.analyze.goCriterion', { id: '1.1' }))
    expect(textOf(html)).toContain(en('specs.agent.analyze.done', { checks: 3, agent: 3, fixed: 1 }))
    // the agent's words are text, never markup
    expect(html).not.toContain('<b>Two limits</b>')
    expect(textOf(html)).toContain('<b>Two limits</b> disagree.')
  })

  test('findings about words that were changed since say so, with how many there are; one whose words are gone has no link to go to', () => {
    const md = '# Requirements Document: X\n\n### Requirement 1: Fast\n\n#### Acceptance Criteria\n\n1. WHEN a person saves THEN THE system SHALL store it.\n2. WHEN a person leaves THEN THE system SHALL keep it.\n'
    const words = findingWords(md)
    const report = analyzeReport()
    const finding = (id: string, criterionId: string) => ({ ...report.deterministic.findings[0]!, id, requirementId: '1', criterionId, message: `About ${criterionId}.`, words: words.keyOf({ criterionId })! })
    const result = { ...report, deterministic: { ...report.deterministic, findings: [finding('F1', '1.1'), finding('F2', '1.2')] } }
    const shown = (now: string | null) => render(<AnalyzePanelView {...analyzeProps({ job: job(3, { kind: 'analyze_requirements', status: 'succeeded', result }), now: now === null ? null : findingWords(now) })} />)
    for (const now of [null, md]) expect(shown(now)).not.toMatch(/data-finding-since|data-analyze-old/)
    const one = shown(md.replace('SHALL store it', 'SHALL store it within a second'))
    expect(one.match(/data-finding-since="[a-z]+"/g)).toEqual(['data-finding-since="changed"'])
    expect(textOf(one)).toContain(en('specs.agent.analyze.wordsChanged'))
    expect(textOf(one)).toContain(en('specs.agent.analyze.old', { count: 1, number: '1' }))
    expect(one.match(/data-finding-go=""/g)).toHaveLength(2)
    const both = shown(md.replace('SHALL store it', 'SHALL store it within a second').replace(/\n2\. WHEN[^\n]*/, ''))
    expect(both.match(/data-finding-since="[a-z]+"/g)).toEqual(['data-finding-since="changed"', 'data-finding-since="gone"'])
    expect(textOf(both)).toContain(en('specs.agent.analyze.wordsGone'))
    expect(textOf(both)).toContain(en('specs.agent.analyze.old', { count: 2, number: '2' }))
    expect(both.match(/data-finding-go=""/g)).toHaveLength(1)
  })

  test("the agent's pass failing keeps the checks' findings; no button for people who may not suggest; none yet", () => {
    const failed = job(4, { kind: 'analyze_requirements', status: 'failed', errorCode: 'no_verdict', result: analyzeReport() })
    const text = textOf(render(<AnalyzePanelView {...analyzeProps({ job: failed, canStart: false })} />))
    expect(text).toContain(en('specs.agent.analyze.agentFailed', { reason: en('specs.agent.errors.noVerdict') }))
    expect(text).toContain('Criterion 1.1 uses "should" instead of SHALL.')
    expect(render(<AnalyzePanelView {...analyzeProps({ job: failed, canStart: false })} />)).not.toContain('data-analyze-start')
    expect(textOf(render(<AnalyzePanelView {...analyzeProps()} />))).toContain(en('specs.agent.analyze.none'))
  })
})

// ── the Check against code panel ────────────────────────────────────────────

function checkProps(o: Partial<CheckPanelViewProps> = {}): CheckPanelViewProps {
  return {
    orgSlug: 'acme',
    projectKey: 'NEX',
    specs: [{ id: SPEC, name: 'Session timeout' }],
    specId: SPEC,
    job: null,
    proposals: [],
    canDecide: true,
    busy: false,
    deciding: null,
    problem: null,
    acceptedAll: null,
    onSpec: noop,
    onStart: noop,
    onAccept: noop,
    onReject: noop,
    onAcceptAll: noop,
    onClose: noop,
    ...o,
  }
}

describe('the Check against code panel', () => {
  const t = (key: string, values?: Record<string, unknown>) => en(key, values)
  const done = job(5, { status: 'succeeded', baseCommit: COMMIT, result: checkReport({ verdict: { done: ['NEX-1', 'NEX-2'], partial: ['NEX-3'] }, counts: { items: 3, done: 2, partial: 1, notDone: 0 } }) })

  test('A3: per item the verdict, its evidence and the commit; Accept and Reject; Accept all done counts the open done ones', () => {
    const proposals = [proposal(1), proposal(2), proposal(3, { verdict: 'partial' })]
    const html = render(<CheckPanelView {...checkProps({ job: done, proposals })} />)
    const text = textOf(html)
    expect(html).toContain('role="status" aria-live="polite"')
    expect(text).toContain(checkStatusLine(done, t))
    expect(text).toContain(en('specs.agent.check.commit', { commit: '0123456789ab' }))
    expect(text).toContain('Evidence 2')
    expect(html.match(/data-proposal-accept="enabled"/g)).toHaveLength(2)
    expect(html.match(/data-proposal-reject=""/g)).toHaveLength(3)
    expect(html).toContain('data-check-accept-all="2"')
    expect(html).toContain('href="/o/acme/specs/NEX/items/NEX-1"')
  })

  test('a check that knows its repository names it beside the commit, also when it found nothing', () => {
    const none = job(6, { status: 'succeeded', baseCommit: COMMIT, result: checkReport({ repository: 'acme/ticket <b>', verdict: { done: [], partial: [] }, counts: { items: 4, done: 0, partial: 0, notDone: 4 } }) })
    const html = render(<CheckPanelView {...checkProps({ job: none, proposals: [] })} />)
    expect(textOf(html)).toContain('Read the code of acme/ticket <b> at commit 0123456789ab.')
    expect(html).not.toContain('<b>')
  })

  test("A5: a stale proposal's Accept is disabled and names why; C7: evidence with markup is text", () => {
    const html = render(<CheckPanelView {...checkProps({ job: done, proposals: [proposal(1, { state: 'stale', evidence: '<img src=x onerror=alert(1)> reads the timeout' })] })} />)
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-describedby="[^"]+-stale"[^>]*data-proposal-accept="disabled"/)
    expect(textOf(html)).toContain(en('specs.agent.check.staleReason'))
    expect(html).not.toContain('<img')
    expect(textOf(html)).toContain('<img src=x onerror=alert(1)> reads the timeout')
    expect(html).not.toContain('data-check-accept-all')
  })

  test('A9: a viewer sees the results without Check, Accept or Reject', () => {
    const html = render(<CheckPanelView {...checkProps({ job: done, proposals: [proposal(1), proposal(2, { verdict: 'partial' })], canDecide: false })} />)
    expect(textOf(html)).toContain('Evidence 1')
    for (const attr of ['data-check-start', 'data-proposal-accept', 'data-proposal-reject', 'data-check-accept-all']) expect(html).not.toContain(attr)
  })

  test('the status line: none yet, running, failed with its reason; the start button waits while one runs', () => {
    expect(checkStatusLine(null, t)).toBe(en('specs.agent.check.none'))
    expect(checkStatusLine(job(6, { status: 'running' }), t)).toBe(en('specs.agent.check.statusLine', { status: en('specs.agent.status.running') }))
    const one = checkStatusLine({ ...done, result: { ...(done.result as CheckReport), counts: { items: 1, done: 0, partial: 0, notDone: 1 } } } as AgentJob, t)
    expect(one).toContain('Checked 1 work item: 0 done, 0 partly done, 1 not done.')
    expect(checkStatusLine(job(6, { status: 'failed', errorCode: 'checkout_failed' }), t)).toBe(en('specs.agent.check.failed', { reason: en('specs.agent.errors.checkoutFailed') }))
    expect(render(<CheckPanelView {...checkProps({ job: job(6, { status: 'running' }) })} />)).toMatch(/<button[^>]*disabled=""[^>]*data-check-start=""/)
  })
})

// ── the stores ──────────────────────────────────────────────────────────────

interface Call {
  id: string
  input: Record<string, unknown>
  opts?: { idempotencyKey?: string }
}

function scripted(answers: Record<string, Array<unknown | (() => unknown)>>) {
  const calls: Call[] = []
  const client = {
    async call(id: string, input: Record<string, unknown>, opts?: { idempotencyKey?: string }) {
      calls.push({ id, input, ...(opts ? { opts } : {}) })
      const next = answers[id]?.shift()
      if (next === undefined) throw Object.assign(new Error(`no answer scripted for ${id}`), { code: 'internal', status: 500 })
      return typeof next === 'function' ? (next as () => unknown)() : next
    },
  }
  return { client: client as never, calls }
}

function clock() {
  const timers: Array<{ fn: () => void; ms: number; id: number }> = []
  let ids = 0
  return {
    timers,
    setTimer: (fn: () => void, ms: number) => {
      const id = ++ids
      timers.push({ fn, ms, id })
      return id
    },
    clearTimer: (id: unknown) => {
      const at = timers.findIndex((x) => x.id === id)
      if (at >= 0) timers.splice(at, 1)
    },
    async tick() {
      const next = timers.shift()
      if (!next) throw new Error('no timer')
      next.fn()
      await flush()
      return next.ms
    },
  }
}

const flush = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve()
}

const refused = (code: string, status: number) => () => {
  throw Object.assign(new Error(code), { code, status })
}

function checkStoreWith(answers: Record<string, Array<unknown | (() => unknown)>>) {
  const s = scripted(answers)
  const c = clock()
  let decided = 0
  const store = createCheckStore({ client: s.client, orgId: ORG, projectId: PROJECT, onDecided: () => decided++, setTimer: c.setTimer, clearTimer: c.clearTimer, newKey: () => 'key-1' })
  return { store, calls: s.calls, clock: c, decided: () => decided }
}

describe('the check store', () => {
  test("select: the spec's newest check, whatever else ran since, read whole, then its proposals", async () => {
    const { store, calls } = checkStoreWith({
      'specs.agentJobs.list': [{ jobs: [job(8, { status: 'succeeded' })], next: null }],
      'specs.agentJobs.get': [{ job: done() }],
      'specs.statusProposals.list': [{ proposals: [proposal(1)] }],
    })
    function done() {
      return job(8, { status: 'succeeded', baseCommit: COMMIT, result: checkReport() })
    }
    await store.select(SPEC)
    expect(calls.map((c) => c.id)).toEqual(['specs.agentJobs.list', 'specs.agentJobs.get', 'specs.statusProposals.list'])
    expect(calls[0]!.input).toEqual({ params: { orgId: ORG, projectId: PROJECT }, query: { specId: SPEC, kind: 'check_against_code', limit: 1 } })
    expect(calls[1]!.input).toEqual({ params: { orgId: ORG, jobId: job(8).id } })
    expect(store.snapshot()).toMatchObject({ specId: SPEC, proposals: [proposal(1)] })
    expect(store.snapshot().job?.id).toBe(job(8).id)
  })

  test('a press sends one create with its key; the job is read every 2 s until final, then its proposals', async () => {
    const { store, calls, clock } = checkStoreWith({
      'specs.agentJobs.list': [{ jobs: [], next: null }],
      'specs.agentJobs.create': [{ job: job(10) }],
      'specs.agentJobs.get': [{ job: job(10, { status: 'running' }) }, { job: job(10, { status: 'succeeded', baseCommit: COMMIT, result: checkReport() }) }],
      'specs.statusProposals.list': [{ proposals: [proposal(1), proposal(2)] }],
    })
    await store.select(SPEC)
    expect(store.snapshot().job).toBeNull()
    expect(await store.start()).toBe(true)
    expect(calls.at(-1)).toEqual({ id: 'specs.agentJobs.create', input: { params: { orgId: ORG, projectId: PROJECT }, body: { kind: 'check_against_code', specId: SPEC } }, opts: { idempotencyKey: 'key-1' } })
    expect(await clock.tick()).toBe(POLL_MS)
    expect(store.snapshot().job?.status).toBe('running')
    await clock.tick()
    expect(store.snapshot().job?.status).toBe('succeeded')
    expect(store.snapshot().proposals).toHaveLength(2)
    expect(clock.timers).toHaveLength(0)
  })

  test("a refused start shows its sentence (409 no_repository)", async () => {
    const { store } = checkStoreWith({ 'specs.agentJobs.list': [{ jobs: [], next: null }], 'specs.agentJobs.create': [refused('no_repository', 409)] })
    await store.select(SPEC)
    expect(await store.start()).toBe(false)
    expect(store.snapshot().problem?.key).toBe('specs.agent.check.errors.noRepository')
  })

  test('accept replaces the proposal and tells the page; a stale answer shows its sentence and the state the server has', async () => {
    const { store, decided } = checkStoreWith({
      'specs.agentJobs.list': [{ jobs: [job(11, { status: 'succeeded' })], next: null }],
      'specs.agentJobs.get': [{ job: job(11, { status: 'succeeded', result: checkReport() }) }],
      'specs.statusProposals.list': [{ proposals: [proposal(1), proposal(2)] }, { proposals: [proposal(1, { state: 'accepted' }), proposal(2, { state: 'stale' })] }],
      'specs.statusProposals.accept': [{ proposal: proposal(1, { state: 'accepted', decidedByName: 'Ann Owner' }) }, refused('stale', 409)],
    })
    await store.select(SPEC)
    await store.accept(proposal(1).id)
    expect(store.snapshot().proposals.map((p) => p.state)).toEqual(['accepted', 'open'])
    expect(decided()).toBe(1)
    await store.accept(proposal(2).id)
    await flush()
    expect(store.snapshot().problem?.key).toBe('specs.agent.check.errors.stale')
    expect(store.snapshot().proposals.map((p) => p.state)).toEqual(['accepted', 'stale'])
    expect(decided()).toBe(1)
  })

  test('accept all done: the proposals it answers and how many moved', async () => {
    const { store, calls } = checkStoreWith({
      'specs.agentJobs.list': [{ jobs: [job(12, { status: 'succeeded' })], next: null }],
      'specs.agentJobs.get': [{ job: job(12, { status: 'succeeded', result: checkReport() }) }],
      'specs.statusProposals.list': [{ proposals: [proposal(1), proposal(2, { verdict: 'partial' })] }],
      'specs.statusProposals.acceptAll': [{ accepted: 1, proposals: [proposal(1, { state: 'accepted' }), proposal(2, { verdict: 'partial' })] }],
    })
    await store.select(SPEC)
    await store.acceptAll()
    expect(calls.at(-1)).toEqual({ id: 'specs.statusProposals.acceptAll', input: { params: { orgId: ORG, jobId: job(12).id } } })
    expect(store.snapshot()).toMatchObject({ acceptedAll: 1, deciding: null })
    expect(store.snapshot().proposals.map((p) => p.state)).toEqual(['accepted', 'open'])
  })

  test('an answer for a spec no longer chosen is dropped', async () => {
    let answer!: (v: unknown) => void
    const pending = new Promise((resolve) => (answer = resolve))
    const { store } = checkStoreWith({ 'specs.agentJobs.list': [() => pending, { jobs: [], next: null }] })
    const first = store.select(SPEC)
    await store.select(OTHER_SPEC)
    answer({ jobs: [job(13, { status: 'running' })], next: null })
    await first
    expect(store.snapshot()).toMatchObject({ specId: OTHER_SPEC, job: null })
  })
})

describe("the Analyze tab's store", () => {
  test("load: the document's newest analysis, whatever else ran since, read whole for its report", async () => {
    const s = scripted({
      'specs.agentJobs.list': [{ jobs: [job(19, { kind: 'analyze_requirements', documentId: DOC, status: 'succeeded' })], next: null }],
      'specs.agentJobs.get': [{ job: job(19, { kind: 'analyze_requirements', documentId: DOC, status: 'succeeded', result: withAgent }) }],
    })
    const store = createAgentJobStore({ client: s.client, orgId: ORG, projectId: PROJECT, documentId: DOC, kinds: ['analyze_requirements'], setTimer: () => 0, clearTimer: () => {} })
    await store.load()
    expect(s.calls[0]!.input).toEqual({ params: { orgId: ORG, projectId: PROJECT }, query: { documentId: DOC, kind: 'analyze_requirements', limit: 1 } })
    expect(store.snapshot().job?.id).toBe(job(19).id)
    expect(store.snapshot().job?.result).toEqual(withAgent)
  })
})
