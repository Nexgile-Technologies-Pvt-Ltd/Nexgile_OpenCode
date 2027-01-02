/**
 * #343, #344, #345: what the app itself finds of a thread's report (no report, no change, a check
 * that failed) and the "Done when" lines a report leaves unanswered: never taken for done, on the
 * card, in the coordinator's wake, or by auto-resolve.
 */
import { describe, expect, it } from 'bun:test'
import { finishedWithNothingLeft } from '../auto-resolve.ts'
import { threadState } from '../state.ts'
import { buildCoordinatorWake, threadReportEventText } from '../wake.ts'
import {
  DONE_WHEN_EARLIER,
  DONE_WHEN_UNANSWERED,
  NO_CHANGE_CHECK_NOTE,
  NO_REPORT_CHECK_NOTE,
  notVerifiedCheckNote,
  withAppCheck,
  withUnansweredLines,
} from '../verify.ts'
import { threadReportSchema, type ThreadAppCheck, type ThreadRecord, type ThreadReport } from '../types.ts'

const AT = '2026-11-24T10:00:00.000Z'
const report = (over: Partial<ThreadReport> = {}): ThreadReport => ({
  outcome: 'finished', summary: 'parser.go parses name and port.', asked: 'Add a YAML parser', did: '', assumed: [], couldNotReach: [], doneWhen: [], ...over,
})
const thread = (over: Partial<ThreadRecord> = {}): ThreadRecord => ({
  id: 't1', title: 'YAML parser', task: 'x', createdAt: AT, folder: '/w', isolation: 'worktree', waitsFor: [], doneWhen: [], labels: [], sessionId: 's1',
  lastReport: { at: AT, report: report() },
  ...over,
})

const LINES = ['parser.go has Parse', 'Parse reads name and port', 'go test ./... passes']

describe('withUnansweredLines (#344)', () => {
  it('adds each thread line the report does not answer, not met', () => {
    const answered = withUnansweredLines(LINES, [
      { line: 'parser.go has Parse', met: true, how: 'wrote it' },
      { line: 'go test ./... passes', met: true, how: 'ran it' },
    ])
    expect(answered).toEqual([
      { line: 'parser.go has Parse', met: true, how: 'wrote it' },
      { line: 'go test ./... passes', met: true, how: 'ran it' },
      { line: 'Parse reads name and port', met: false, how: DONE_WHEN_UNANSWERED },
    ])
    expect(answered.filter(d => d.met).length).toBe(2)
  })

  it('leaves a report that answers every line (by its words or, all of them, by place) as it is', () => {
    const reworded = [{ line: '`parser.go` has Parse.', met: true, how: 'a' }, { line: 'Parse reads name and port', met: true, how: 'b' }, { line: 'go test ./... passes', met: false, how: 'c' }]
    expect(withUnansweredLines(LINES, reworded)).toEqual(reworded)
    const byPlace = [{ line: 'one', met: true, how: '' }, { line: 'two', met: true, how: '' }, { line: 'three', met: true, how: '' }]
    expect(withUnansweredLines(LINES, byPlace)).toEqual(byPlace)
    expect(withUnansweredLines([], byPlace)).toEqual(byPlace)
  })

  it('answers every line, not met, for a report that names none', () => {
    expect(withUnansweredLines(LINES, []).map(d => d.met)).toEqual([false, false, false])
  })

  it('keeps a line met that the thread\'s report before this one says is met, and says so', () => {
    const met = (how: string) => LINES.map((line, index) => ({ line, met: index !== 1, how }))
    const before = thread({ doneWhen: LINES, lastReport: { at: AT, report: report({ doneWhen: met('ran it') }) } })
    // It ran again to merge its pull request, and reports only that.
    const merged = [{ line: 'Pull request #1 is merged', met: true, how: 'gh pr merge' }]
    const answered = withUnansweredLines(LINES, merged, before)
    expect(answered).toEqual([
      ...merged,
      { line: LINES[0]!, met: true, how: `${DONE_WHEN_EARLIER}: ran it` },
      { line: LINES[1]!, met: false, how: DONE_WHEN_UNANSWERED },
      { line: LINES[2]!, met: true, how: `${DONE_WHEN_EARLIER}: ran it` },
    ])
    // Said once, however many turns pass.
    const again = withUnansweredLines(LINES, [], { ...before, lastReport: { at: AT, report: report({ doneWhen: answered }) } })
    expect(again[0]).toEqual({ line: LINES[0]!, met: true, how: `${DONE_WHEN_EARLIER}: ran it` })
    // This report's own answer wins, and nothing is kept once Verify threads sent the work back.
    expect(withUnansweredLines(LINES, [{ line: LINES[0]!, met: false, how: 'broke it' }], before)[0]!.met).toBe(false)
    expect(withUnansweredLines(LINES, merged, { ...before, verification: { state: 'failed', rounds: 1, at: AT } }).slice(1).map(d => d.met)).toEqual([false, false, false])
  })

  it('keeps a line that was met when the turn began, though the report before it answers none (a turn in words only)', () => {
    const inWords = thread({ doneWhen: LINES, lastReport: { at: AT, report: report({ doneWhen: [] }) } })
    expect(withUnansweredLines(LINES, [], inWords, [LINES[0]!])).toEqual([
      { line: LINES[0]!, met: true, how: DONE_WHEN_EARLIER },
      { line: LINES[1]!, met: false, how: DONE_WHEN_UNANSWERED },
      { line: LINES[2]!, met: false, how: DONE_WHEN_UNANSWERED },
    ])
    // Not after Verify threads sent the work back, nor against what the report before says itself.
    expect(withUnansweredLines(LINES, [], { ...inWords, verification: { state: 'failed', rounds: 1, at: AT } }, LINES).some(d => d.met)).toBe(false)
    const notMet = thread({ doneWhen: LINES, lastReport: { at: AT, report: report({ doneWhen: [{ line: LINES[0]!, met: false, how: 'broke it' }] }) } })
    expect(withUnansweredLines(LINES, [], notMet, [LINES[0]!])[0]!.met).toBe(false)
  })
})

describe('what the coordinator reads of the tests (#2305)', () => {
  const text = (...checks: ThreadAppCheck[]) => threadReportEventText({ id: 't1', title: 'Add VAT' }, { ...report(), appChecks: checks })
  const tests = { kind: 'tests_failed', note: 'In the last run of the tests that the app saw, 1 of 3 failed.' } as const
  it('says what the app saw with the result, and does not forbid to say that the work is there', () => {
    expect(text(tests)).toContain('App check (tests_failed): In the last run of the tests that the app saw, 1 of 3 failed.')
    expect(text(tests)).toContain('Never write that the tests pass.')
    expect(text(tests)).not.toContain('do not tell the person the work is done')
  })
  it('a stronger check stands before it', () => {
    expect(text(tests, { kind: 'not_verified', note: 'Short.' })).toContain('do not tell the person the work is done')
  })
})

describe('withAppCheck', () => {
  it('keeps one check of each kind, the newest', () => {
    const once = withAppCheck(report(), { kind: 'no_change', note: 'a' })
    const twice = withAppCheck(withAppCheck(once, { kind: 'not_verified', note: 'b' }), { kind: 'no_change', note: 'c' })
    expect(twice.appChecks).toEqual([{ kind: 'not_verified', note: 'b' }, { kind: 'no_change', note: 'c' }])
    expect(report().appChecks).toBeUndefined()
  })

  it('round-trips through the report schema; an unknown kind is dropped, not the report', () => {
    const checked = withAppCheck({ ...report(), outcome: 'blocked', reportedOutcome: 'finished' }, { kind: 'not_verified', note: notVerifiedCheckNote('parser.go does not exist.') })
    expect(threadReportSchema.parse(checked)).toEqual(checked)
    const odd = threadReportSchema.parse({ ...report(), appChecks: [{ kind: 'made_up', note: 'x' }], reportedOutcome: 'nope' })
    expect(odd.appChecks).toBeUndefined()
    expect(odd.reportedOutcome).toBeUndefined()
    expect(odd.outcome).toBe('finished')
  })
})

describe('auto-resolve never takes a flagged or unanswered report for done (#343, #344)', () => {
  it('keeps a thread whose report the app found short of done', () => {
    expect(finishedWithNothingLeft(thread())).toBe(true)
    expect(finishedWithNothingLeft(thread({ lastReport: { at: AT, report: withAppCheck(report(), { kind: 'no_change', note: NO_CHANGE_CHECK_NOTE }) } }))).toBe(false)
    const noReport = withAppCheck(report({ outcome: 'blocked' }), { kind: 'no_report', note: NO_REPORT_CHECK_NOTE })
    expect(finishedWithNothingLeft(thread({ lastReport: { at: AT, report: noReport } }))).toBe(false)
  })

  it('keeps a thread with a "Done when" line its report did not answer', () => {
    const two = report({ doneWhen: [{ line: LINES[0]!, met: true, how: 'a' }, { line: LINES[2]!, met: true, how: 'b' }] })
    expect(finishedWithNothingLeft(thread({ doneWhen: LINES, lastReport: { at: AT, report: two } }))).toBe(false)
    const all = report({ doneWhen: LINES.map(line => ({ line, met: true, how: 'checked' })) })
    expect(finishedWithNothingLeft(thread({ doneWhen: LINES, lastReport: { at: AT, report: all } }))).toBe(true)
  })
})

describe('a report the app records Blocked reads Blocked everywhere (#343, #345)', () => {
  it('counts as Blocked, never Finished', () => {
    const notVerified = withAppCheck({ ...report(), outcome: 'blocked', reportedOutcome: 'finished' }, { kind: 'not_verified', note: notVerifiedCheckNote('parser.go does not exist') })
    expect(threadState(thread({ lastReport: { at: AT, report: notVerified } }))).toBe('blocked')
    const noReport = withAppCheck(report({ outcome: 'blocked' }), { kind: 'no_report', note: NO_REPORT_CHECK_NOTE })
    expect(threadState(thread({ lastReport: { at: AT, report: noReport } }))).toBe('blocked')
  })
})

describe("the coordinator's wake says what the app found (#343, #344, #345)", () => {
  it('a Finished claim the check found short: what the thread said, what the app records, the note, and not to call it done', () => {
    const notVerified = withAppCheck({ ...report(), outcome: 'blocked', reportedOutcome: 'finished' }, { kind: 'not_verified', note: notVerifiedCheckNote('Line 1 not met: parser.go does not exist.') })
    const text = threadReportEventText({ id: 't1', title: 'YAML parser' }, notVerified)
    expect(text).toStartWith('Thread "YAML parser" (id t1) reported finished; the app records it blocked.')
    expect(text).toContain('App check (not_verified): It reported Finished, but Verify threads found its work short of its "Done when" lines after its last round: Line 1 not met: parser.go does not exist.')
    expect(text).toContain('do not tell the person the work is done')
  })

  it('a turn that ended without a report', () => {
    const noReport = withAppCheck(report({ outcome: 'blocked', summary: 'Nothing was implemented.' }), { kind: 'no_report', note: NO_REPORT_CHECK_NOTE })
    const text = threadReportEventText({ id: 't1', title: 'YAML parser' }, noReport)
    expect(text).toStartWith('Thread "YAML parser" (id t1) ended its turn without a report; the app records it blocked.')
    expect(text).toContain('To let it go on, the person writes to it in its own chat, or tells you what it should do.')
    expect(text).toContain(`App check (no_report): ${NO_REPORT_CHECK_NOTE}`)
  })

  it('a Finished report with no change keeps its outcome, with the check', () => {
    const text = threadReportEventText({ id: 't1', title: 'YAML parser' }, withAppCheck(report(), { kind: 'no_change', note: NO_CHANGE_CHECK_NOTE }))
    expect(text).toStartWith('Thread "YAML parser" (id t1) reported finished.')
    expect(text).toContain(`App check (no_change): ${NO_CHANGE_CHECK_NOTE}`)
  })

  it('a plain report reads as before', () => {
    const text = threadReportEventText({ id: 't1', title: 'YAML parser' }, report())
    expect(text).toBe('Thread "YAML parser" (id t1) reported finished.\nSummary: parser.go parses name and port.\nAsked: Add a YAML parser')
  })

  it("the threads table and the chat line name the checks and a failed verification", () => {
    const notVerified = withAppCheck({ ...report(), outcome: 'blocked', reportedOutcome: 'finished' }, { kind: 'not_verified', note: 'x' })
    const th = thread({ lastReport: { at: AT, report: notVerified }, verification: { state: 'failed', rounds: 2, note: 'parser.go does not exist', at: AT } })
    const wake = buildCoordinatorWake({
      project: { name: 'Go', folder: '/w', folderIsGit: true, startPolicy: 'start', maxAtOnce: 3 },
      instructions: '', memory: '', threads: [th], events: [],
      chat: [{ id: 'm1', at: AT, kind: 'thread_report', threadId: 't1', report: notVerified }],
    } as never)
    expect(wake).toContain('state=blocked')
    expect(wake).toContain('app checks: not_verified')
    expect(wake).toContain('verification failed (round 2): parser.go does not exist')
    expect(wake).toContain('reported blocked (app checks: not_verified)')
  })
})
