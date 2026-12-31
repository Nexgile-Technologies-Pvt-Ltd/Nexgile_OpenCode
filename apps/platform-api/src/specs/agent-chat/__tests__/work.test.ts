/**
 * TIM-1 without a database: which caps a longer answer has and what they leave, what follows a part of it, what the rest will cost, and how the pieces
 * of a page come together. With PostgreSQL, the routes and a scripted model: work.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import { AGENT_CHAT_LIMITS, SUGGESTION_LIMITS, type AgentChatTodo } from '@nexgile/platform-client'
import type { ProposalSource } from '../proposals.ts'
import { evenGroups, withRulesBelow } from '../with-text.ts'
import { isNextPiece, pieceNote, sourcesOfPieces, withNextPiece } from '../page-pieces.ts'
import { textOfParts } from '../go-on.ts'
import { afterPart, capOfPart, firstPart, goesOverParts, isAtWork, needsUsd, partMsOf, progressOf, workJson, workOf, WORK_WAITS_MS, type PartEnd, type Seen, type StoredWork } from '../work.ts'
import { capsOfWork, isWritingTool, turnCapsOf, withStrongTime, WORKFLOW_SKILL_SOURCES, workflowCapsOf } from '../workflow-caps.ts'
import { pagesJson, pagesOf, titlesLeft, withPiece, type StoredPage } from '../written-pages.ts'

const NOW = Date.parse('2026-12-30T12:00:00.000Z')
const CONFIG = { chatMaxCostUsd: 0.5, chatTimeoutMs: 180_000, chatWorkflowMaxCostUsd: 5, chatWorkflowTimeoutMs: 900_000, chatRequestTimeoutMs: 3_600_000, orgDailyCostUsd: 25 }

describe('which caps', () => {
  test('a request to write has a part of 15 minutes and 5 dollars, an hour in all, and what the request may cost', () => {
    const caps = capsOfWork(CONFIG, 'writing', { requestUsd: 10, spentUsd: 0, nowMs: NOW })!
    expect([caps.maxCostUsd, caps.timeoutMs, caps.workflow]).toEqual([5, 900_000, 'writing'])
    expect(caps.work).toMatchObject({ kind: 'writing', part: 1, startedAt: '2026-12-30T12:00:00.000Z', until: '2026-12-30T13:00:00.000Z', maxCostUsd: 10, partUsd: 5, partMs: 900_000, spentUsd: 0 })
  })

  test('a part takes at most a third of what the day has left, at least a turn, and never what is not there', () => {
    const cap = (spentUsd: number, requestUsd = 10) => capsOfWork(CONFIG, 'writing', { requestUsd, spentUsd, nowMs: NOW })?.maxCostUsd ?? null
    expect([cap(0), cap(10), cap(13), cap(19), cap(24), cap(24.4), cap(24.6), cap(25)]).toEqual([5, 5, 4, 2, 0.5, 0.5, null, null])
    // what the organisation allows one request is less than a turn
    expect([cap(0, 0.2), cap(24.7, 0.2), cap(0, 3)]).toEqual([0.2, 0.2, 3])
  })

  test('ten that begin at once all have a part, and together never more than the day', () => {
    let spent = 0
    const parts = Array.from({ length: 10 }, () => {
      const cap = capsOfWork(CONFIG, 'writing', { requestUsd: 10, spentUsd: spent, nowMs: NOW })!.maxCostUsd
      spent += cap
      return cap
    })
    expect(parts.every((cap) => cap >= 0.5)).toBe(true)
    expect(spent).toBeLessThanOrEqual(25)
  })

  test('the rest of a request is a part too when it is small, but not when it is next to nothing', () => {
    expect(capOfPart({ mostUsd: 5, leastUsd: 0.5, roomUsd: 100, requestLeftUsd: 0.123456 })).toBe(0.1234)
    expect(capOfPart({ mostUsd: 5, leastUsd: 0.5, roomUsd: 100, requestLeftUsd: 0.04 })).toBeNull()
    expect(capOfPart({ mostUsd: 5, leastUsd: 0.5, roomUsd: 100, requestLeftUsd: 0 })).toBeNull()
    expect(capOfPart({ mostUsd: 5, leastUsd: 0.5, roomUsd: -3, requestLeftUsd: 9 })).toBeNull()
  })

  test('a server whose settings are smaller keeps them: a part is never longer than the request, and never shorter than a turn', () => {
    expect(partMsOf(CONFIG)).toBe(900_000)
    expect(partMsOf({ ...CONFIG, chatRequestTimeoutMs: 300_000 })).toBe(300_000)
    expect(partMsOf({ ...CONFIG, chatWorkflowTimeoutMs: 60_000, chatRequestTimeoutMs: 60_000 })).toBe(180_000)
    expect(firstPart({ ...CONFIG, chatRequestTimeoutMs: 60_000 }, 'writing', { nowMs: NOW, maxCostUsd: 1, partUsd: 1 }).until).toBe('2026-12-30T12:03:00.000Z')
  })

  test('a question to the strong model: twice the time for the same money, never longer than longer work, which keeps its own time', () => {
    expect(withStrongTime(CONFIG, turnCapsOf(CONFIG))).toEqual({ maxCostUsd: 0.5, timeoutMs: 360_000, workflow: null, isSlow: true })
    const tight = { ...CONFIG, chatWorkflowTimeoutMs: 200_000 }
    expect(withStrongTime(tight, turnCapsOf(tight)).timeoutMs).toBe(200_000)
    const smaller = { ...CONFIG, chatWorkflowTimeoutMs: 60_000 }
    expect(withStrongTime(smaller, turnCapsOf(smaller))).toEqual(turnCapsOf(smaller))
    expect(withStrongTime(CONFIG, workflowCapsOf(CONFIG, 'review'))).toEqual(workflowCapsOf(CONFIG, 'review'))
  })

  test('every run that writes goes on; one that only has helpers read does not. The tools that write are known with and without their server', () => {
    expect([...new Set(Object.values(WORKFLOW_SKILL_SOURCES)), 'writing' as const, 'plan' as const, 'merge' as const].every(goesOverParts)).toBe(true)
    expect(goesOverParts('helpers')).toBe(false)
    expect(['propose_document', 'mcp__nexgile__suggest_spec_change', 'mcp__specs__propose_structure'].every(isWritingTool)).toBe(true)
    expect(['read_spec_document', 'mcp__nexgile__search_specs', 'propose', 'ask_questions', 'read_skill'].some(isWritingTool)).toBe(false)
  })
})

describe('what follows a part', () => {
  const seen = (more: Partial<Seen> = {}): Seen => ({ writes: 4, done: 1, left: 0, titles: 3, titlesLeft: 0, began: true, ...more })
  const work = (more: Partial<StoredWork> = {}): Pick<StoredWork, 'kind' | 'part' | 'seen' | 'quiet' | 'failures'> => ({ kind: 'writing', part: 2, seen: { writes: 2, done: 0 }, quiet: 0, failures: 0, ...more })
  const end = (more: Partial<PartEnd> = {}): PartEnd => ({ status: 'done', asked: false, writingLeft: false, ...more })
  const next = (w: Partial<StoredWork>, e: Partial<PartEnd>, s: Partial<Seen>) => {
    const { quiet: _q, failures: _f, ...rest } = afterPart(work(w), end(e), seen(s))
    return rest
  }

  test('one that ended by itself is done, unless a title of its page or a line about writing is left', () => {
    expect(next({}, {}, {})).toEqual({ ends: 'done' })
    expect(next({}, {}, { titlesLeft: 2 })).toEqual({ goes: 'now' })
    expect(next({}, { writingLeft: true }, { left: 1 })).toEqual({ goes: 'now' })
    // lines about anything else are its own business, and a workflow keeps its state itself
    expect(next({}, {}, { left: 3 })).toEqual({ ends: 'done' })
    expect(next({ kind: 'reverse_engineering' }, {}, { titlesLeft: 2 })).toEqual({ ends: 'done' })
    // the person has to say something first
    expect(next({}, { asked: true }, { titlesLeft: 2 })).toEqual({ ends: 'done' })
  })

  test('an agent that leaves its list behind is asked once, and then believed when each title that it planned is there', () => {
    const left = { writes: 4, done: 0, left: 2 }
    expect(next({ part: 1, seen: { writes: 0, done: 0 } }, { writingLeft: true }, left)).toEqual({ goes: 'now' })
    expect(next({ part: 2, seen: { writes: 4, done: 0 } }, { writingLeft: true }, left)).toEqual({ ends: 'done' })
    // a title is missing, there is no plan, or it had no time to answer: its word is not enough
    for (const [e, s] of [[{}, { titlesLeft: 1 }], [{}, { titles: 0 }], [{ partOver: true }, {}]] as const) expect(next({ part: 2, seen: { writes: 4, done: 0 } }, { writingLeft: true, ...e }, { ...left, ...s })).toEqual({ goes: 'now' })
  })

  test('one whose time, money or context was over goes on, unless all that it planned is there', () => {
    for (const e of [{ partOver: true }, { status: 'failed', errorCode: 'timeout' }, { status: 'failed', errorCode: 'cost_limit' }, { status: 'failed', errorCode: 'context_full' }] as const) expect(next({}, e, { titlesLeft: 2 })).toEqual({ goes: 'now' })
    expect(next({}, { partOver: true }, { left: 1 })).toEqual({ goes: 'now' })
    expect(next({}, { partOver: true }, {})).toEqual({ ends: 'done' })
    // it said no plan: nobody knows that all is there
    expect(next({}, { partOver: true }, { done: 0 })).toEqual({ goes: 'now' })
  })

  test('two parts in a row that brought nothing are enough; one that brought something begins the count again', () => {
    const nothing = { writes: 2, done: 0, titlesLeft: 2 }
    expect(afterPart(work(), end({ partOver: true }), seen(nothing))).toEqual({ goes: 'now', quiet: 1, failures: 0 })
    expect(afterPart(work({ quiet: 1 }), end({ partOver: true }), seen(nothing))).toEqual({ ends: 'stuck', quiet: 2, failures: 0 })
    expect(afterPart(work({ quiet: 1 }), end({ partOver: true }), seen({ ...nothing, writes: 3 }))).toEqual({ goes: 'now', quiet: 0, failures: 0 })
    expect(afterPart(work({ quiet: 1 }), end({ partOver: true }), seen({ ...nothing, done: 1 }))).toEqual({ goes: 'now', quiet: 0, failures: 0 })
  })

  test('a model that does not answer is asked again, later each time, for about eight minutes', () => {
    const failed = (failures: number, more: Partial<Seen> = {}) => afterPart(work({ failures }), end({ status: 'failed', errorCode: 'turn_failed' }), seen({ writes: 2, done: 0, ...more }))
    expect(WORK_WAITS_MS.map((_, i) => failed(i))).toEqual(WORK_WAITS_MS.map((waitMs, i) => ({ goes: 'later', waitMs, quiet: 0, failures: i + 1 })))
    expect(failed(WORK_WAITS_MS.length)).toEqual({ ends: 'failed', quiet: 0, failures: WORK_WAITS_MS.length + 1 })
    expect(failed(4, { writes: 3 })).toMatchObject({ goes: 'later', failures: 1 })
    expect(WORK_WAITS_MS.reduce((a, b) => a + b) / 60_000).toBeWithin(7, 9)
    // one that never began is told at once, as any answer is
    expect(afterPart(work({ part: 1 }), end({ status: 'failed', errorCode: 'runner_unavailable' }), seen({ writes: 0, began: false }))).toMatchObject({ ends: 'failed' })
    // a server that went away takes nothing with it: the next part begins at once
    expect(afterPart(work(), end({ status: 'failed', errorCode: 'lost' }), seen())).toMatchObject({ goes: 'now' })
    // also when it went away before the first word
    expect(afterPart(work({ part: 1 }), end({ status: 'failed', errorCode: 'lost' }), seen({ writes: 0, done: 0, titles: 0, began: false }))).toMatchObject({ goes: 'now', failures: 1 })
  })

  test('#2417: calls that failed again and again end it, unless the part had come further before that; then once more from a new beginning', () => {
    const mistakes = (w: Partial<StoredWork>, s: Partial<Seen>) => afterPart(work(w), end({ status: 'failed', errorCode: 'mistakes' }), seen(s))
    expect(mistakes({ part: 1, seen: { writes: 0, done: 0 } }, { writes: 0, done: 0, titles: 0 })).toMatchObject({ ends: 'mistakes' })
    expect(mistakes({}, { writes: 2, done: 0, titlesLeft: 2 })).toMatchObject({ ends: 'mistakes' })
    expect(mistakes({ quiet: 1 }, { writes: 3, done: 0, titlesLeft: 2 })).toEqual({ goes: 'now', quiet: 0, failures: 0 })
  })

  test('what no other part can mend ends the work', () => {
    const why = (errorCode: NonNullable<PartEnd['errorCode']>) => next({}, { status: 'failed', errorCode }, { titlesLeft: 5 })
    expect([why('limit_reached'), why('plan_limit'), why('budget_ended'), why('runner_time_limit'), why('feature_disabled'), why('code_unavailable')]).toEqual([{ ends: 'day' }, { ends: 'plan' }, { ends: 'budget' }, { ends: 'plan' }, { ends: 'stopped' }, { ends: 'failed' }])
    expect(next({}, { status: 'canceled' }, { titlesLeft: 5 })).toEqual({ ends: 'stopped' })
  })
})

describe('how far it is', () => {
  const todo: AgentChatTodo = { lines: [{ words: 'Read', state: 'done' }, { words: 'Write', state: 'doing' }, { words: 'Check', state: 'open' }], more: 2 } as unknown as AgentChatTodo
  const page = (more: Partial<StoredPage> = {}): StoredPage => ({ key: 'card:a', title: 'A', documentId: null, proposalId: 'p1', unit: 'requirements', planned: ['One', 'Two', 'Three'], written: ['One'], ...more })

  test('its writes, the lines of its list and the titles of its pages', () => {
    expect(progressOf({ writes: 2, proposals: [1, 2, 3], todo, stepCount: 0, costUsd: null, pages: [page(), page({ planned: [], written: ['X', 'Y'] })] })).toEqual({ writes: 6, done: 1, left: 4, titles: 3, titlesLeft: 2, began: false })
    expect(progressOf({ writes: 0, proposals: [], todo: null, stepCount: 0, costUsd: 0.001, pages: [] })).toEqual({ writes: 0, done: 0, left: 0, titles: 0, titlesLeft: 0, began: true })
  })

  test('the rest costs as much for each title as those before; nobody guesses without one', () => {
    const at = (titles: number, titlesLeft: number, done = 0, left = 0) => ({ writes: 1, began: true, titles, titlesLeft, done, left })
    expect([needsUsd(1, at(4, 8)), needsUsd(0.001, at(4, 1)), needsUsd(3, at(0, 0, 2, 1))]).toEqual([2, 0.01, 1.5])
    expect([needsUsd(1, at(0, 0)), needsUsd(1, at(4, 0)), needsUsd(0, at(4, 4)), needsUsd(1, at(0, 9))]).toEqual([null, null, null, null])
  })

  test('for its person: a card that is gone is not named, the plan is never smaller than what is there', () => {
    const work = firstPart(CONFIG, 'writing', { nowMs: NOW, maxCostUsd: 10, partUsd: 5 })
    expect(workJson({ ...work, spentUsd: 1 }, { costUsd: 0.5, proposals: [{ id: 'p1', kind: 'document' }], pages: [page(), page({ key: 'card:b', proposalId: 'p2', planned: ['Q'], written: ['X', 'Y'] })] })).toEqual({
      part: 1, startedAt: work.startedAt, until: work.until, costUsd: 1, maxCostUsd: 10,
      pages: [
        { title: 'A', documentId: null, proposalId: 'p1', unit: 'requirements', written: 1, planned: 3, left: ['Two', 'Three'] },
        { title: 'A', documentId: null, proposalId: null, unit: 'requirements', written: 2, planned: 2, left: [] },
      ],
    })
    for (const raw of [null, undefined, [], 'x', {}, { kind: 'writing' }]) expect(workOf(raw)).toBeNull()
    expect([isAtWork(null), isAtWork(work), isAtWork({ ...work, endedWhy: 'done' })]).toEqual([false, true, false])
  })
})

describe('the titles of a page', () => {
  const text = (...titles: string[]) => titles.map((t, i) => `### Requirement ${i + 1}: ${t}\n\nWords.`).join('\n\n')
  const card = (more: Partial<Parameters<typeof withPiece>[1]> = {}) => ({ page: { proposalId: 'p1' }, title: 'Matching', kind: 'requirements', text: text('One'), whole: true, ...more })

  test('a page grows, keeps its plan, and one that is written in other words is not missing', () => {
    let pages = withPiece([], card({ outline: ['One', 'Two', 'Three'] }))
    expect(titlesLeft(pages[0]!)).toEqual(['Two', 'Three'])
    pages = withPiece(pages, card({ text: text('One', 'The second') }))
    expect(pages).toHaveLength(1)
    expect(titlesLeft(pages[0]!)).toEqual(['Two'])
    expect(titlesLeft(withPiece(pages, card({ text: text('One', 'The second', 'The third') }))[0]!)).toEqual([])
  })

  test('a plan that names the parts of the page too: they are written and missing like the rest, and only requirements are counted', () => {
    const outline = ['Overview', 'Words', 'Requirements', 'One', 'Two', 'Rules', 'Not part of this', 'Open questions']
    const whole = (more: string) => `# Matching\n\n## Overview\n\nWhat it is.\n\n## Words\n\n- **Clerk**: a person.\n\n## Requirements\n\n${more}`
    const far = (pages: StoredPage[]) => pagesJson(pages, []).map(({ written, planned, left }) => ({ written, planned, left }))
    let pages = withPiece([], card({ outline, text: whole(text('One')) }))
    expect(far(pages)).toEqual([{ written: 1, planned: 2, left: ['Two', 'Rules', 'Not part of this', 'Open questions'] }])
    // a requirement in other words is there; a part that is not there is missing by its name
    pages = withPiece(pages, card({ text: `${whole(text('One', 'The second'))}\n\n## Rules\n\nDays are working days.\n\n## Not part of this\n\n- Paying.\n` }))
    expect(far(pages)).toEqual([{ written: 2, planned: 2, left: ['Open questions'] }])
    pages = withPiece(pages, card({ text: `${whole(text('One', 'The second'))}\n\n## Rules\n\nDays are working days.\n\n## Not part of this\n\n- Paying.\n\n## Open questions\n\n- Who decides?\n` }))
    expect(far(pages)).toEqual([{ written: 2, planned: 2, left: [] }])
  })

  test('a plan with the marks of the page, and a section that its agent has nothing for: nobody asks for them again', () => {
    const page = (rules: string, more = '') => `# Paying\n\n## Overview\n\nPay it.\n\n## Requirements\n\n### REQ-PAY-001: Pay an invoice\n\nAs a clerk, I want to pay.\n${more}\n${rules}## Not part of this\n\n- Reminders.\n`
    const outline = ['# Paying', '## Overview', '## Requirements', '### REQ-PAY-001: Pay an invoice', '## Rules', '## Not part of this']
    const put = (pages: StoredPage[], more: Partial<Parameters<typeof withPiece>[1]>) => withPiece(pages, card({ title: 'Paying', kind: 'feature', outline, ...more }))
    const far = (pages: StoredPage[]) => pagesJson(pages, []).map(({ written, planned, left }) => ({ written, planned, left }))
    const none = page('## Rules\n\n_None._\n\n')
    // the card leaves the empty heading out: what was handed in says that nothing is missing
    let pages = put([], { text: page(''), given: none })
    expect(far(pages)).toEqual([{ written: 1, planned: 1, left: [] }])
    // and stays so with the next piece, which says its plan again
    pages = put(pages, { text: page('', '\n### REQ-PAY-002: Stop a payment\n\nAs a clerk, I want to stop it.\n'), given: '### REQ-PAY-002: Stop a payment\n\nAs a clerk, I want to stop it.' })
    expect(far(pages)).toEqual([{ written: 2, planned: 2, left: [] }])
    expect(pages[0]!.nothing).toEqual(['## Rules'])
    // until there is a rule
    expect(put(pages, { text: page('## Rules\n\nDays are working days.\n\n') })[0]!.nothing).toBeUndefined()

    // a heading that the template put there, or that comes with the next piece, is still to be written
    expect(far(put([], { text: none, given: page('') }))).toEqual([{ written: 1, planned: 1, left: ['## Rules'] }])
    const two = [...outline, '### REQ-PAY-002: Stop a payment']
    expect(far(put([], { text: page(''), given: none, outline: two }))).toEqual([{ written: 1, planned: 2, left: ['## Rules', '### REQ-PAY-002: Stop a payment'] }])
    // the name of the page is no title that its text has to say
    expect(far(put([], { text: page('').replace('# Paying\n\n', ''), given: none }))).toEqual([{ written: 1, planned: 1, left: [] }])
    // what a page has to have is missing also when it was handed in empty
    expect(titlesLeft(put([], { text: none.replace('- Reminders.', '_Nothing._') })[0]!)).toEqual(['## Rules', '## Not part of this'])
  })

  test('a small change to a page that exists is no page; a new requirement in it is one', () => {
    const change = { page: { documentId: 'd1' }, title: 'Payments', kind: 'requirements', whole: false }
    expect(withPiece([], { ...change, text: 'I want to pay' })).toEqual([])
    expect(withPiece([], { ...change, text: text('Refund') })[0]).toMatchObject({ documentId: 'd1', unit: 'requirements', written: ['Refund'] })
  })

  test('requirements for the page of a feature count, though the words come without their heading "Requirements"', () => {
    const change = { page: { documentId: 'd2' }, title: 'Filters', kind: 'feature', whole: false }
    const one = '### REQ-FLT-019: Pots that fit\n\n**User Story:** As a shopper, I want it.\n\n#### Acceptance Criteria\n\n1. WHEN a THEN THE shop SHALL b.'
    let pages = withPiece([], { ...change, text: one })
    expect(pages).toMatchObject([{ documentId: 'd2', unit: 'requirements', written: ['Pots that fit'] }])
    // the same one with a new number is no second one, with its heading or without
    pages = withPiece(pages, { ...change, text: `## Requirements\n\n${one.replace('019', '024')}` })
    pages = withPiece(pages, { ...change, text: one.replace('019: Pots that fit', '020: On sale') })
    expect(pagesJson(pages, [])).toMatchObject([{ written: 2, planned: 2, left: [] }])
    // other words in the page are no page that it writes
    for (const text of ['- **Pot size:** the width in centimetres.', '## Words\n\n- **On sale:** cheaper than usual.', '7. WHEN c THEN THE shop SHALL d.', '## Open questions\n\n- Which pets?'])
      expect(withPiece([], { ...change, text })).toEqual([])
  })

  test('thirty pages with two hundred long titles each stay below what the column holds', () => {
    let pages: StoredPage[] = []
    const long = (p: number) => Array.from({ length: 200 }, (_, i) => `${p} ${i} ${'ü'.repeat(190)}`)
    for (let p = 0; p < 40; p++) pages = withPiece(pages, card({ page: { proposalId: `p${p}` }, title: `Page ${p}`, text: text(...long(p)), outline: long(p) }))
    expect(JSON.stringify(pages).length).toBeLessThan(500_000)
    expect(pages.at(-1)).toMatchObject({ title: 'Page 39', written: { length: 200 } })
    expect(pagesJson(pages, []).length).toBe(pages.length)
    for (const raw of [null, 'x', [null, 1, { key: 'a' }]]) expect(pagesOf(raw)).toEqual([])
  })
})

describe('the pieces of a page', () => {
  const text = (from: number, to: number) => `## Requirements\n\n${Array.from({ length: to - from }, (_, i) => `### Requirement ${from + i + 1}: Part ${from + i + 1}\n\n1. WHEN it is asked, the system SHALL answer.`).join('\n\n')}`

  test('other titles are the next piece, most of the same ones are the page again', () => {
    const so = { markdown: text(0, 4) }
    expect([isNextPiece(so, text(4, 6), 'requirements'), isNextPiece(so, text(0, 5), 'requirements'), isNextPiece(so, text(3, 9), 'requirements'), isNextPiece(so, 'Only words.', 'requirements')]).toEqual([true, false, true, false])
  })

  test('a page on a card has an end, and says how long it would be', () => {
    expect(withNextPiece({ markdown: text(0, 2) }, text(2, 3), 'requirements')).toEqual({ markdown: expect.stringContaining('Requirement 3: Part 3') })
    const full = { markdown: `${text(0, 1)}\n\n${'x'.repeat(AGENT_CHAT_LIMITS.pageMarkdownChars - 200)}` }
    expect(withNextPiece(full, text(1, 9), 'requirements')).toEqual({ tooLong: expect.any(Number) })
  })

  test('what the pieces rest on comes together once, and is counted by its kind', () => {
    const file = (n: number) => ({ anchor: `R${n}`, anchorText: 't', fileId: 'f', quote: 'q' }) as unknown as ProposalSource
    const code = { anchor: 'R1', anchorText: 't', code: { repository: 'a/b', path: 'a.ts', lineFrom: 1, lineTo: 2, text: 'x' } } as unknown as ProposalSource
    expect(sourcesOfPieces([file(1), code], [file(1), file(2)])).toEqual({ sources: [file(1), code, file(2)], sourceCount: 2, evidenceCount: 1 })
    expect(sourcesOfPieces([], [])).toEqual({})
  })

  test('lines of code that a later piece names again are one source, as they were read last; other lines and other words are others (WLK)', () => {
    const lines = (over: object = {}, anchorText = 't') => ({ anchor: 'AC-1', anchorText, code: { repository: 'a/b', path: 'a.ts', lineFrom: 1, lineTo: 2, text: 'x', state: 'unchecked', checkedAt: null, ...over } }) as unknown as ProposalSource
    const again = lines({ state: 'checked', checkedAt: '2027-01-01T10:00:00.000Z', commit: 'c2' })
    expect(sourcesOfPieces([lines(), lines({ lineTo: 3 })], [again, lines({}, 'other words')])).toEqual({ sources: [again, lines({ lineTo: 3 }), lines({}, 'other words')], evidenceCount: 3 })
  })

  test('the agent reads what the page has now, and what is left', () => {
    const page = { title: 'Matching', markdown: text(0, 2), kind: 'requirements' }
    expect(pieceNote(page, 'asked', ['Part 3'])).toBe(' It joined the page: "Matching" now has 2 requirements: "Part 1", "Part 2". Still to write of your outline: "Part 3". Go on with goesOn: true and the same type and title.')
    expect(pieceNote(page, 'taken', [])).toContain('The page was not replaced')
    expect(pieceNote(page, null, [])).toBe('')
  })

  test('the words of the parts are one text; a last part that only says "Done." adds nothing', () => {
    const work = { ...firstPart(CONFIG, 'writing', { nowMs: NOW, maxCostUsd: 1, partUsd: 1 }), textAt: 11 }
    const text = { text: 'First part\n\nSecond' }
    expect(textOfParts(text, work, { status: 'done', text: 'Second part.' }, true)).toBe('First part\n\nSecond part.')
    expect(textOfParts(text, work, { status: 'failed' }, false)).toBe('First part\n\nSecond')
    expect(textOfParts(text, work, { status: 'done', text: 'Done.' }, false)).toBe('First part')
    expect(textOfParts(text, work, { status: 'done', text: 'Done.' }, true)).toBe('First part\n\nDone.')
    expect(textOfParts({ text: '' }, { ...work, textAt: 0 }, { status: 'done', text: ' Done.\r\n' }, false)).toBe('Done.')
  })
})

describe('a page as suggestions', () => {
  test('neighbours share one when there are more parts than suggestions, all in their order', () => {
    const parts = Array.from({ length: 123 }, (_, i) => `part ${i}`)
    const groups = evenGroups(parts, 50)
    expect(groups).toHaveLength(50)
    expect(groups.join('\n\n')).toBe(parts.join('\n\n'))
    expect(Math.max(...groups.map((g) => g.split('\n\n').length))).toBe(3)
    expect(evenGroups(['a', 'b'], 50)).toEqual(['a', 'b'])
  })

  test('the rules of a feature stay with the heading of their section, as far as one suggestion can hold them', () => {
    const rule = (n: number, words = 'It answers.') => `### FR-${n}: Rule ${n}\n\n${words}`
    const parts = ['## Behaviour\n\nWhat it does.', rule(1), rule(2), '## Limits\n\nNone.']
    const heading = withRulesBelow(parts)
    expect(heading.join('\n\n')).toBe(parts.join('\n\n'))
    const long = ['## Behaviour\n\nWhat it does.', ...Array.from({ length: 6 }, (_, i) => rule(i, 'x'.repeat(30_000)))]
    const split = withRulesBelow(long)
    expect(split.join('\n\n')).toBe(long.join('\n\n'))
    expect(split.every((part) => Buffer.byteLength(part) <= SUGGESTION_LIMITS.textBytes)).toBe(true)
  })
})
