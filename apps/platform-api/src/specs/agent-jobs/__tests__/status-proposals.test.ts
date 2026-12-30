/**
 * SAG-08's pure parts: what a decision does to a status proposal in each state, the note an accept adds, the state a
 * person sees, the evidence as stored, the report's size cap, the deterministic report, and how the agent's rewrites
 * become block suggestions (test plan B3, A2, A13, C4).
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { analyzeRequirements, type AnalyzeJobFinding, type RequirementsAnalysis } from '@nexgile/spec-model'
import { findingWords } from '@nexgile/spec-editor/finding-words'
import type { WorkItemRow } from '../../work-items/records.ts'
import { DETERMINISTIC_FINDINGS_MAX, deterministicReport, rewritesToSuggestions } from '../kinds/analyze.ts'
import { checkItemOf, proposalEvidence } from '../kinds/check.ts'
import { fitReport, jsonbTextBytes, REPORT_MAX_BYTES, reportBytes } from '../kinds/report.ts'
import { acceptNote, decisionStep, shownState } from '../status-proposals.ts'

const FIXTURES = join(import.meta.dir, '../../../../../../packages/spec-model/src/__tests__/fixtures')
const DRAFT_MD = readFileSync(join(FIXTURES, 'requirements-draft.md'), 'utf8')
/** A fake AWS access key id, built at run time so no key-shaped literal is in the file. */
const AWS_KEY = ['AK', 'IA', 'QQQQ', 'TESTKEYEXAMP'].join('')

describe('decisionStep', () => {
  const p = (state: 'open' | 'accepted' | 'rejected' | 'stale', verdict: 'done' | 'partial' = 'done') => ({ state, verdict, itemVersion: 3, workItemVersion: 3 })

  test('accept: open done applies; accepted is unchanged (a second accept is a no-op); rejected and stale are stale; partial is refused', () => {
    expect(decisionStep('accept', p('open'))).toBe('apply')
    expect(decisionStep('accept', p('accepted'))).toBe('unchanged')
    expect(decisionStep('accept', p('rejected'))).toBe('stale')
    expect(decisionStep('accept', p('stale'))).toBe('stale')
    expect(decisionStep('accept', p('open', 'partial'))).toBe('partial')
    // a decided partial one is stale (never accepted), not partial
    expect(decisionStep('accept', p('rejected', 'partial'))).toBe('stale')
  })

  test('reject: open applies (done or partial); rejected is unchanged; accepted and stale are stale', () => {
    expect(decisionStep('reject', p('open'))).toBe('apply')
    expect(decisionStep('reject', p('open', 'partial'))).toBe('apply')
    expect(decisionStep('reject', p('rejected'))).toBe('unchanged')
    expect(decisionStep('reject', p('accepted'))).toBe('stale')
    expect(decisionStep('reject', p('stale'))).toBe('stale')
  })

  test("an open proposal whose item changed since still 'applies': SPC-10's version check makes it stale in the transaction", () => {
    expect(decisionStep('accept', { state: 'open', verdict: 'done', itemVersion: 3, workItemVersion: 4 })).toBe('apply')
  })
})

describe('shownState', () => {
  test('open with the version of the job shows open; with another version, stale; decided ones as stored', () => {
    expect(shownState({ state: 'open', itemVersion: 2, workItemVersion: 2 })).toBe('open')
    expect(shownState({ state: 'open', itemVersion: 2, workItemVersion: 5 })).toBe('stale')
    expect(shownState({ state: 'accepted', itemVersion: 2, workItemVersion: 3 })).toBe('accepted')
    expect(shownState({ state: 'rejected', itemVersion: 2, workItemVersion: 9 })).toBe('rejected')
    expect(shownState({ state: 'stale', itemVersion: 2, workItemVersion: 2 })).toBe('stale')
  })
})

describe('acceptNote', () => {
  const job = '01a2273d-97a2-7000-9e62-918f72541c99'
  const commit = 'a'.repeat(40)
  test('names the job and the commit, then the evidence', () => {
    expect(acceptNote({ jobId: job, baseCommit: commit, evidence: 'sessionTimeout() ends idle sessions.' })).toBe(
      `Marked Done after agent check ${job} at ${commit}: sessionTimeout() ends idle sessions.`,
    )
  })
  test('without evidence (none, or left out after SPC-10 refused it), the head alone', () => {
    expect(acceptNote({ jobId: job, baseCommit: commit, evidence: null })).toBe(`Marked Done after agent check ${job} at ${commit}.`)
    expect(acceptNote({ jobId: job, baseCommit: commit, evidence: 'kept out' }, false)).toBe(`Marked Done after agent check ${job} at ${commit}.`)
  })
})

describe('proposalEvidence (A13)', () => {
  test('none, empty or blank: null', () => {
    expect(proposalEvidence(undefined)).toBeNull()
    expect(proposalEvidence('')).toBeNull()
    expect(proposalEvidence(' \n\t ')).toBeNull()
  })

  test('a fake AWS key is masked before it is stored', () => {
    const out = proposalEvidence(`The client reads ${AWS_KEY} from src/config.ts and calls sessionTimeout().`)!
    expect(out).not.toContain(AWS_KEY)
    expect(out).toContain('sessionTimeout()')
  })

  test('one paragraph: line breaks, tabs and control characters become one space', () => {
    expect(proposalEvidence('First line.\r\n\r\n\tSecond\u0000line.\u0007')).toBe('First line. Second line.')
  })

  test('2,000 characters are cut to 500, the last one an ellipsis; 500 stay whole', () => {
    const long = proposalEvidence('x'.repeat(2000))!
    expect([...long]).toHaveLength(500)
    expect(long.endsWith('…')).toBe(true)
    expect(proposalEvidence('y'.repeat(500))).toBe('y'.repeat(500))
  })

  test('cut by characters, never in the middle of one (emoji and RTL text)', () => {
    const text = `${'😀'.repeat(499)}שלום עולם`
    const out = proposalEvidence(text)!
    expect([...out]).toHaveLength(500)
    expect(out).toBe(`${'😀'.repeat(499)}…`)
    expect(out).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/)
    // HTML is kept as text (the web shows it as text)
    expect(proposalEvidence('<img src=x onerror=alert(1)> renders as text')).toBe('<img src=x onerror=alert(1)> renders as text')
  })
})

describe('checkItemOf', () => {
  test('the key, title, purpose lines and acceptance lines of an item', () => {
    const row = { number: 7, projectKey: 'NEX', title: 'End idle sessions', purpose: 'Sessions end.\n\n  After 30 min.  \n', acceptance: ['WHEN idle THEN end'] } as unknown as WorkItemRow
    const item = checkItemOf(row)
    expect(item).toEqual({ id: expect.stringMatching(/-7$/), title: 'End idle sessions', details: ['Sessions end.', 'After 30 min.'], acceptance: ['WHEN idle THEN end'], files: [] })
  })
})

describe('fitReport (C4)', () => {
  const finding = (i: number) => ({ id: `F${i}`, category: 'ambiguity', severity: 'warning', message: `Finding ${i} ${'m'.repeat(300)}` })

  test('a report under the cap is the same object', () => {
    const r = { kind: 'analyze_requirements', deterministic: { findings: [finding(1)] }, counts: { deterministic: 1 } }
    expect(fitReport(r)).toBe(r)
  })

  test('a report over 250 KB loses the last findings of its longest list until it fits; the counts stay whole', () => {
    const det = Array.from({ length: 1000 }, (_, i) => finding(i))
    const agent = Array.from({ length: 200 }, (_, i) => finding(i))
    const r = { kind: 'analyze_requirements', deterministic: { findings: det }, agent: { findings: agent }, counts: { deterministic: 1000, agent: 200 } }
    expect(reportBytes(r)).toBeGreaterThan(REPORT_MAX_BYTES)
    const out = fitReport(r) as { deterministic: { findings: Array<{ id: string }> }; agent: { findings: unknown[] }; counts: unknown; truncated: number }
    expect(reportBytes(out)).toBeLessThanOrEqual(REPORT_MAX_BYTES)
    expect(out.counts).toEqual({ deterministic: 1000, agent: 200 })
    const kept = out.deterministic.findings.length + out.agent.findings.length
    expect(out.truncated).toBe(1200 - kept)
    expect(out.truncated).toBeGreaterThan(0)
    // the first findings are the ones kept
    expect(out.deterministic.findings[0]!.id).toBe('F0')
    // the input is not changed
    expect(r.deterministic.findings).toHaveLength(1000)
  })

  test("the size is jsonb's printed text, as the column's check measures it: \", \" between items and \": \" after keys", () => {
    // what PostgreSQL 16 prints for these values (select '<json>'::jsonb::text)
    expect(jsonbTextBytes({ a: [1, 2], b: { c: 'x' } })).toBe('{"a": [1, 2], "b": {"c": "x"}}'.length)
    expect(jsonbTextBytes({})).toBe(2)
    expect(jsonbTextBytes([])).toBe(2)
    expect(jsonbTextBytes({ a: undefined, b: null, c: 'é' })).toBe(Buffer.byteLength('{"b": null, "c": "é"}', 'utf8'))
    expect(jsonbTextBytes(['a\n"q"', true, 1.5])).toBe('["a\\n\\"q\\"", true, 1.5]'.length)
  })

  test("a report JSON.stringify puts under the cap but jsonb prints over it is cut too (1,000 findings of 160 requirements: 249 KB, stored 263 KB)", () => {
    const reqs = Array.from({ length: 160 }, (_, i) => `### Requirement ${i + 1}: Thing ${i + 1}\n\n**User Story:** As a user, I want thing ${i + 1}, so that it works.\n\n#### Acceptance Criteria\n\n${Array.from({ length: 6 }, (_, k) => `${k + 1}. The system should maybe handle item ${i}-${k} quickly and appropriately etc.`).join('\n')}\n`).join('\n')
    const report = deterministicReport(analyzeRequirements(`# Requirements Document\n\n## Introduction\n\nMany things.\n\n## Requirements\n\n${reqs}`), '') as { deterministic: { findings: Array<{ message: string }> } }
    // to just under the cap, however long the sentences of the checks are
    const size = () => Buffer.byteLength(JSON.stringify(report), 'utf8')
    report.deterministic.findings[0]!.message += 'x'.repeat(REPORT_MAX_BYTES - 100 - size())
    expect(size()).toBeLessThan(REPORT_MAX_BYTES)
    expect(reportBytes(report)).toBeGreaterThan(262_144)
    const out = fitReport(report) as { deterministic: { findings: unknown[] }; counts: { deterministic: number }; truncated: number }
    expect(reportBytes(out)).toBeLessThanOrEqual(REPORT_MAX_BYTES)
    expect(out.truncated).toBeGreaterThan(0)
    expect(out.deterministic.findings.length + out.truncated).toBe(DETERMINISTIC_FINDINGS_MAX)
    expect(out.counts.deterministic).toBeGreaterThan(DETERMINISTIC_FINDINGS_MAX)
  })

  test('a report too large with no findings to cut is returned with truncated 0 (the column check refuses it)', () => {
    const r = { kind: 'x', blob: 'z'.repeat(REPORT_MAX_BYTES + 10) }
    expect(fitReport(r)).toMatchObject({ truncated: 0 })
  })
})

describe('deterministicReport (A1)', () => {
  test("the numbers and findings of analyzeRequirements, as the panel shows them", () => {
    const analysis = analyzeRequirements(DRAFT_MD)
    const report = deterministicReport(analysis, DRAFT_MD) as { kind: string; deterministic: { findings: Array<{ criterionId?: string; requirementId?: string; line?: number; words?: string }>; criterionCount: number; earsCount: number; counts: unknown }; counts: { deterministic: number } }
    expect(report.kind).toBe('analyze_requirements')
    expect(report.deterministic.findings).toHaveLength(analysis.findings.length)
    expect(report.deterministic.criterionCount).toBe(analysis.criterionCount)
    expect(report.deterministic.earsCount).toBe(analysis.earsCount)
    expect(report.deterministic.counts).toEqual(analysis.counts)
    expect(report.counts.deterministic).toBe(analysis.findings.length)
    // each finding about a place of the document keeps the key of its words, so the page can say when they are others
    const words = findingWords(DRAFT_MD)
    const placed = report.deterministic.findings.filter((f) => f.criterionId || f.requirementId || f.line !== undefined)
    expect(placed.length).toBeGreaterThan(0)
    for (const f of placed) expect(f.words).toBe(words.keyOf(f)!)
  })

  test('at most 1,000 findings, each field cut to its limit; the count stays whole', () => {
    const many: RequirementsAnalysis = {
      ...analyzeRequirements(DRAFT_MD),
      findings: Array.from({ length: 1500 }, (_, i) => ({ id: `F${i}${'9'.repeat(60)}`, category: 'ambiguity' as const, severity: 'warning' as const, message: 'm'.repeat(3000), suggestion: 's'.repeat(5000) })),
    }
    const report = deterministicReport(many, '') as { deterministic: { findings: Array<{ id: string; message: string; suggestion: string }> }; counts: { deterministic: number } }
    expect(report.deterministic.findings).toHaveLength(DETERMINISTIC_FINDINGS_MAX)
    expect(report.counts.deterministic).toBe(1500)
    const first = report.deterministic.findings[0]!
    expect([first.id.length, first.message.length, first.suggestion.length]).toEqual([40, 2000, 4000])
  })
})

describe('rewritesToSuggestions (A2)', () => {
  const ears = (text: string) => `WHEN ${text} THEN THE system SHALL end the session.`
  const write = (plan: { suggestions: unknown[] }) => Promise.resolve(plan.suggestions.map((_, i) => `sugg-${i + 1}`))

  test('each rewritten criterion is a suggestion of its own, also in one list, in the order of the document', async () => {
    const findings: AnalyzeJobFinding[] = [
      { category: 'ambiguity', severity: 'warning', criterionId: '1.1', message: 'Which request?', rewrite: ears('30 minutes pass without an authenticated request') },
      { category: 'ambiguity', severity: 'warning', criterionId: '1.2', message: 'Which code?', rewrite: 'IF a request arrives with an ended session THEN THE system SHALL answer 401 session_expired.' },
      { category: 'missing-edge-case', severity: 'warning', criterionId: '2.1', message: 'Clock skew?', rewrite: ears('28 minutes pass by the server clock') },
      { category: 'missing-edge-case', severity: 'info', requirementId: '3', message: 'No limit on kept changes.' },
    ]
    const { findings: out, plan } = await rewritesToSuggestions(DRAFT_MD, 'requirements', [findings[2]!, findings[0]!, findings[1]!, findings[3]!], write)
    expect(out.map((f) => f.suggestionId)).toEqual(['sugg-3', 'sugg-1', 'sugg-2', undefined])
    expect(out[3]).toEqual(findings[3]!)
    // each holds its own rewrite and none of the others
    expect(plan.suggestions.map((s) => ['authenticated request', '401 session_expired', 'server clock'].map((words) => s.markdown.includes(words)))).toEqual([
      [true, false, false],
      [false, true, false],
      [false, false, true],
    ])
  })

  test('a second, different rewrite of the same criterion, and one that changes nothing, are "No fix proposed" (not_placed)', async () => {
    const same = DRAFT_MD.split('\n').find((l) => l.startsWith('1. WHEN 28 minutes'))!.slice(3)
    const findings: AnalyzeJobFinding[] = [
      { category: 'ambiguity', severity: 'warning', criterionId: '1.1', message: 'first', rewrite: ears('30 idle minutes pass') },
      { category: 'ambiguity', severity: 'warning', criterionId: '1.1', message: 'second', rewrite: ears('31 idle minutes pass') },
      { category: 'ambiguity', severity: 'warning', criterionId: '2.1', message: 'unchanged', rewrite: same },
    ]
    const { findings: out, plan } = await rewritesToSuggestions(DRAFT_MD, 'requirements', findings, write)
    expect(plan.suggestions).toHaveLength(1)
    expect(out[0]!.suggestionId).toBe('sugg-1')
    expect(out[1]).toMatchObject({ rewriteDropped: 'not_placed' })
    expect(out[1]!.suggestionId).toBeUndefined()
    expect(out[2]).toMatchObject({ rewriteDropped: 'not_placed' })
  })

  test('a finding the parser already dropped the rewrite of keeps its reason; no rewrite at all writes nothing', async () => {
    let calls = 0
    const counted = (plan: { suggestions: unknown[] }) => (calls++, write(plan))
    const findings: AnalyzeJobFinding[] = [{ category: 'ears', severity: 'error', criterionId: '1.1', message: 'not EARS', rewriteDropped: 'not_ears' }]
    const { findings: out, plan } = await rewritesToSuggestions(DRAFT_MD, 'requirements', findings, counted)
    expect(out).toEqual(findings)
    expect(plan.suggestions).toHaveLength(0)
    expect(calls).toBe(0)
  })

  test('a suggestion the write could not make (null id) leaves its findings without a fix', async () => {
    const findings: AnalyzeJobFinding[] = [{ category: 'ambiguity', severity: 'warning', criterionId: '3.1', message: 'x', rewrite: ears('the session ends with unsaved changes') }]
    const { findings: out } = await rewritesToSuggestions(DRAFT_MD, 'requirements', findings, async (plan) => plan.suggestions.map(() => null))
    expect(out[0]).toMatchObject({ rewriteDropped: 'not_placed' })
  })

  test('CRLF documents keep their line ends in the suggestion', async () => {
    const crlf = DRAFT_MD.replace(/\n/g, '\r\n')
    const findings: AnalyzeJobFinding[] = [{ category: 'ambiguity', severity: 'warning', criterionId: '2.2', message: 'x', rewrite: 'WHEN the person presses Stay signed in THEN THE system SHALL extend the session by 30 minutes from that press.' }]
    const { findings: out, plan } = await rewritesToSuggestions(crlf, 'requirements', findings, write)
    expect(plan.suggestions).toHaveLength(1)
    expect(out[0]!.suggestionId).toBe('sugg-1')
  })
})
