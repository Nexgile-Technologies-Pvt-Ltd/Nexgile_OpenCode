/** WHL-4: what a helper of a long run does now, how far it is, and which helpers have a card. */
import { describe, expect, test } from 'bun:test'
import { RECOVERY_DOING } from '@nexgile/platform-client'
import { SPEC_AGENT_STEP_TOOLS } from '@nexgile/shared/specs/agent-chat-steps'
import { doingNow, doingOfTool, howFar, howFarChecked, onCards, THINKS_MS, type HelperNow } from '../run-doing.ts'
import { inNeed } from '../run-work.ts'
import { withChanges } from '../waiting-page.ts'

const T = Date.parse('2026-12-31T08:00:00Z')
const at = (seconds: number) => new Date(T + seconds * 1000)

describe('what it does now', () => {
  const step = (tool: string, from: number, to: number | null) => ({ tool, startedAt: at(from), endedAt: to === null ? null : at(to) })
  const now = (over: Partial<HelperNow>): HelperNow => ({ startedAt: at(0), inLine: false, last: null, isBeyond: false, hasPages: false, compares: false, ...over })

  test('it waits in line, starts, and then does what its last step was', () => {
    expect(doingNow(now({ inLine: true }), at(5))).toEqual({ what: 'line', since: at(0), names: null })
    expect(doingNow(now({}), at(5))).toEqual({ what: 'starts', since: at(0), names: null })
    expect(doingNow(now({ last: step('read_code_file', 10, 11) }), at(12))).toEqual({ what: 'code', since: at(10), names: 'step' })
    // a step that goes on is what it does, however long
    expect(doingNow(now({ last: step('read_knowledge_file', 10, null) }), at(900))).toEqual({ what: 'file', since: at(10), names: 'step' })
    expect(doingNow(now({ last: step('propose_document', 10, 11), hasPages: true }), at(12))).toEqual({ what: 'write', since: at(10), names: 'next' })
  })

  test('some seconds after its last step it thinks, and with a page behind it, it writes the next one', () => {
    const last = step('read_code_file', 10, 11)
    const later = new Date(at(11).getTime() + THINKS_MS)
    expect(doingNow(now({ last }), later).what).toBe('code')
    const soon = new Date(later.getTime() + 1)
    expect(doingNow(now({ last }), soon)).toEqual({ what: 'think', since: at(11), names: null })
    expect(doingNow(now({ last, hasPages: true }), soon)).toEqual({ what: 'write', since: at(11), names: 'next' })
    expect(doingNow(now({ last, compares: true }), soon)).toEqual({ what: 'compare', since: at(11), names: null })
  })

  test('after more steps than are kept, the last one that is there says nothing', () => {
    expect(doingNow(now({ last: step('read_code_file', 10, 11), isBeyond: true, hasPages: true }), at(12)).what).toBe('write')
    expect(doingNow(now({ last: step('read_code_file', 10, null), isBeyond: true }), at(12))).toEqual({ what: 'think', since: at(10), names: null })
  })

  test('every tool that an answer can call is one of the words, also one that nobody has described', () => {
    for (const tool of [...Object.keys(SPEC_AGENT_STEP_TOOLS), 'read_something_new', 'whatever', 'constructor']) expect(RECOVERY_DOING).toContain(doingOfTool(tool))
    expect(['search_code', 'read_tracker_item', 'read_skill', 'note_only_on_paper', 'propose_question_sets', 'read_something_new', 'whatever'].map(doingOfTool)).toEqual(['look', 'tickets', 'rules', 'note', 'ask', 'page', 'other'])
  })
})

describe('how far it is', () => {
  const far = (over: Partial<Parameters<typeof howFar>[0]>) => howFar({ state: 'running', read: 0, files: 20, pages: 0, wanted: 4, ...over })
  test('reading is the first part, its pages are the rest, and only the end is all of it', () => {
    expect([far({}), far({ read: 10 }), far({ read: 40 }), far({ read: 20, pages: 1 }), far({ read: 20, pages: 3 }), far({ read: 20, pages: 4 })]).toEqual([0, 18, 35, 51, 84, 97])
    expect(far({ state: 'done', read: 0 })).toBe(100)
  })
  test('it never goes back: who writes has read what it needs', () => {
    expect(far({ read: 2, pages: 2 })).toBeGreaterThan(far({ read: 2, pages: 1 }))
    expect(far({ read: 2, pages: 1 })).toBeGreaterThan(far({ read: 2 }))
    expect(far({ pages: 6 })).toBe(97)
  })
  test('without a number of pages, and without files', () => {
    expect([far({ wanted: null }), far({ wanted: null, read: 20 }), far({ wanted: null, pages: 3 }), far({ files: 0 }), far({ files: 0, wanted: 0 })]).toEqual([0, 35, 50, 0, 0])
  })
})

test('the agents that compare the rules with the code: the rules that are looked at, of all; it ends when they do', () => {
  expect([undefined, { all: 0, open: 0 }, { all: 197, open: 197 }, { all: 197, open: 161 }, { all: 197, open: 11 }, { all: 197, open: 0 }].map(howFarChecked)).toEqual([0, 0, 0, 18, 94, 97])
})

describe('which helpers have a card', () => {
  const h = (position: number, state: 'waiting' | 'running' | 'done' | 'failed', endedAt: Date | null = null) => ({ position, state, endedAt })
  const cards = (all: Array<ReturnType<typeof h>>, room = 6) => onCards(all, room).map((x) => x.position)
  test('those that work, with those that ended last behind them and those that come next', () => {
    const ten = Array.from({ length: 10 }, (_, i) => h(i + 1, i < 4 ? 'done' : i === 4 ? 'running' : 'waiting', i < 4 ? at(i) : null))
    expect(cards(ten)).toEqual([3, 4, 5, 6, 7, 8])
  })
  test('sixty of them: six that work, and none beside', () => {
    expect(cards(Array.from({ length: 60 }, (_, i) => h(i + 1, i < 9 ? 'running' : 'waiting')))).toEqual([1, 2, 3, 4, 5, 6])
  })
  test('one, none that began, all that ended', () => {
    expect(cards([h(1, 'running')])).toEqual([1])
    expect(cards(Array.from({ length: 9 }, (_, i) => h(i + 1, 'waiting')))).toEqual([1, 2, 3, 4, 5, 6])
    expect(cards(Array.from({ length: 9 }, (_, i) => h(i + 1, i === 2 ? 'failed' : 'done', at(9 - i))))).toEqual([1, 2, 3, 4, 5, 6])
    expect(cards([], 6)).toEqual([])
  })
})

describe('what needs somebody first', () => {
  const p = (id: string, differs: number, questions: number, score: number, minute: number) => ({ id, differs, questions, score, writtenAt: at(minute * 60).toISOString() })
  test('what disagrees and costs most, then questions, then the newest', () => {
    const all = [p('new', 0, 0, 0, 9), p('old', 0, 0, 0, 1), p('asks', 0, 3, 90, 2), p('small', 2, 0, 10, 3), p('big', 1, 0, 80, 4)]
    expect(inNeed(all).map((x) => x.id)).toEqual(['big', 'small', 'asks', 'new', 'old'])
    expect(all[0]!.id).toBe('new')
  })
})

describe('words into a draft', () => {
  test('each change where its words stand once; what is not there, or there twice, is left', () => {
    const text = 'One\r\n\nKeep it for 30 days.\n\nTwo\nTwo\n'
    const { markdown, made } = withChanges(text, [{ before: 'Keep it for 30 days.', after: 'Keep it for 14 days.' }, { before: 'Two', after: 'Three' }, { before: 'Four', after: 'Five' }, { before: '', after: 'Six' }])
    expect(markdown).toBe('One\n\nKeep it for 14 days.\n\nTwo\nTwo\n')
    expect(made).toEqual([{ before: 'Keep it for 30 days.', after: 'Keep it for 14 days.' }])
    expect(withChanges(markdown, made.map(({ before, after }) => ({ before: after, after: before }))).markdown).toBe(text.replace('\r', ''))
  })
})
