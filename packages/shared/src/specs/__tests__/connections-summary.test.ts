/** The one sentence of what is connected (LNK-4): beside the map, and the first one of the file of evidence. */
import { describe, expect, test } from 'bun:test'
import en from '../../i18n/locales/en.json'
import { connectionsSummary, type SummaryOf } from '../connections-summary'

const words = en as Record<string, string>
const t = (key: string, values: Record<string, unknown> = {}): string => {
  const said = words[key] ?? (values.count === undefined ? undefined : words[`${key}_${values.count === 1 ? 'one' : 'other'}`])
  if (said === undefined) throw new Error(`no words for ${key}`)
  return said.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values[name]))
}
const day = (iso: string) => `the day ${iso.slice(0, 10)}`
type Node = SummaryOf['nodes'][number]

const criterion: Node = { ref: 'criterion:d/1.1', kind: 'criterion', key: '1.1', title: 'The higher number is kept.', state: 'no_test', place: { spec: 'basket' } }
const MEANING: Record<string, string> = { knowledge: 'decided_in', source: 'decided_in', theme: 'asked_by', work_item: 'built_by', pull_request: 'built_by', code: 'built_by', test: 'proved_by' }
/** An answer about `start`, with these things connected to it. */
function about(nodes: readonly Node[], { start = criterion, ...more }: Partial<SummaryOf> & { start?: Node } = {}): SummaryOf {
  const kinds = [...new Set(nodes.map((n) => n.kind))]
  const groups = kinds.map((kind) => {
    const of = nodes.filter((n) => n.kind === kind)
    const states: Record<string, number> = {}
    for (const { state } of of) if (state) states[state] = (states[state] ?? 0) + 1
    return { kind, count: of.length, states }
  })
  return { of: start.ref, nodes: [start, ...nodes], edges: nodes.map((n) => ({ from: start.ref, to: n.ref, meaning: MEANING[n.kind] ?? 'refers_to' })), groups, missing: [], closed: [], ...more }
}
const say = (answer: SummaryOf, isFile = false) => connectionsSummary(answer, { t, locale: 'en', day, isFile })
let n = 0
const node = (kind: string, more: Partial<Node> = {}): Node => ({ ref: `${kind}:${++n}`, kind, key: null, title: 'A title', state: null, ...more })
const meeting = node('knowledge', { title: 'Weekly, 12 December' })
const theme = node('theme', { title: 'Baskets are lost', fact: { code: 'people', count: 2 } as Node['fact'] })
const tests = (...states: string[]) => states.map((state) => node('test', { state }))
const pull = (state: string, key = '#219') => node('pull_request', { state, key })

describe('the sentence', () => {
  test('of the target picture: where it was decided, who wished it, what builds it, what is still to run', () => {
    expect(say(about([meeting, theme, node('work_item', { key: 'SHOP-2', state: 'in_progress' }), pull('merged'), ...tests('proved', 'not_run')]))).toBe(
      'Decided in “Weekly, 12 December”, wished by 2 people, built in pull request 219, one test passed, one test still to run.',
    )
  })
  test('nothing yet: said of a requirement, and of no other thing', () => {
    expect(say(about([]))).toBe('Nobody said where it comes from, nothing planned or built for it yet, no test yet.')
    const page: Node = { ref: 'document:d', kind: 'page', title: 'Overview', state: 'open', place: {} }
    expect(say(about([], { start: page }))).toBe('Nothing is connected yet.')
    // a rule of a feature is what is there already
    const rule: Node = { ...criterion, kind: 'requirement', place: {} }
    expect(say(about([], { start: rule }))).toBe('Nobody said where it comes from, no test yet.')
    // and comes from the code it was read from; lines that build the requirement of a spec say nothing about where it comes from
    const lines = node('code', { title: 'due.cbl' })
    expect(say(about([lines], { start: rule }))).toBe('Built in due.cbl, no test yet.')
    expect(say(about([lines]))).toStartWith('Nobody said where it comes from, built in due.cbl')
  })
  test('a page of requirements says that it has no test, once anything is connected to it; another page does not', () => {
    const item = node('work_item', { key: 'SHP-1', state: 'todo' })
    const of = (kind: string, nodes: Node[], more: Partial<SummaryOf> = {}) => say(about(nodes, { start: { ref: `${kind}:d`, kind, title: 'Checkout', state: 'open', place: {} }, ...more }))
    // an auditor who read only "SHP-1 not done yet." would think that the rest is in order
    for (const kind of ['feature', 'spec']) expect([of(kind, [item]), of(kind, []), of(kind, [item, ...tests('proved')]), of(kind, [item], { closed: ['tests'] })]).toEqual(['SHP-1 not done yet, no test yet.', 'Nothing is connected yet.', 'SHP-1 not done yet, one test passed.', 'SHP-1 not done yet.'])
    // "its test passed" would say so of the whole page, where another requirement has none
    expect(of('spec', [item, ...tests('proved', 'proved')])).toBe('SHP-1 not done yet, all 2 tests passed.')
    for (const kind of ['page', 'design']) expect(of(kind, [item])).toBe('SHP-1 not done yet.')
  })
  test('what could not be read, or is not for this person, is not called missing', () => {
    expect(say(about([], { missing: ['sources'], closed: ['tests'] }))).toBe('Nothing planned or built for it yet.')
    expect(say(about([], { missing: ['sources', 'work'], closed: ['tests'] }))).toBe('Nothing is connected yet.')
  })
  test('where it was decided', () => {
    const only = (...nodes: Node[]) => say(about(nodes, { closed: ['work', 'tests'] }))
    expect(only({ ref: 'source:h', kind: 'source', hidden: true })).toBe('Decided in a source that you may not open.')
    expect(say(about([{ ref: 'source:h', kind: 'source', hidden: true }], { closed: ['work', 'tests'] }), true)).toBe('Decided in a source that the person who made this file may not open.')
    expect(only(node('source', { fact: { code: 'said', name: 'Mia', at: '2026-12-12T08:00:00Z' } as Node['fact'] }))).toBe('Said by Mia on the day 2026-12-12.')
    expect(only(meeting, node('source'))).toContain('2 ')
  })
  test('QAL-2: code that is there already is still named while somebody changes it; once that is done, the work says it', () => {
    const rule: Node = { ...criterion, kind: 'requirement', place: {} }
    const lines = node('code', { title: 'PRMDUE02.cbl', state: 'changed' })
    const of = (...nodes: Node[]) => say(about(nodes, { start: rule }))
    const [open, done, canceled] = [node('work_item', { key: 'PA-6', state: 'backlog' }), node('work_item', { key: 'PA-7', state: 'done' }), node('work_item', { key: 'PA-8', state: 'canceled' })]
    expect(of(lines, open)).toBe('Built in PRMDUE02.cbl (changed since), PA-6 not done yet, no test yet.')
    expect(of(lines, open, done)).toBe('Built in PRMDUE02.cbl (changed since), 1 of 2 work items done, no test yet.')
    expect(of(lines, open, pull('open'))).toBe('Built in PRMDUE02.cbl (changed since), being built in pull request 219, no test yet.')
    expect(of(lines, done)).toBe('Built in PA-7, no test yet.')
    expect(of(lines, open, pull('merged'))).toBe('Built in pull request 219, no test yet.')
    expect(of(lines, canceled)).toBe('Built in PRMDUE02.cbl (changed since), no test yet.')
  })
  test('what builds it: pull requests before items, items before code', () => {
    const only = (...nodes: Node[]) => say(about(nodes, { closed: ['sources', 'tests'] }))
    expect(only(pull('open'))).toBe('Being built in pull request 219.')
    expect(only(pull('merged'), pull('open', '!220'))).toBe('Built in pull request 219, pull request 220 still open.')
    // a pull request that was closed without a merge builds nothing
    expect(only(pull('closed'), node('work_item', { key: 'SHOP-2', state: 'todo' }))).toContain('SHOP-2')
    expect(only(node('work_item', { key: 'SHOP-2', state: 'canceled' }))).toBe('Nothing planned or built for it yet.')
    expect(only(node('work_item', { key: 'A-1', state: 'done' }), node('work_item', { key: 'A-2', state: 'todo' }))).toContain('1 of 2')
    expect(only(node('code', { title: 'merge-basket.ts' }))).toBe('Built in merge-basket.ts.')
  })
  test('code that does not show what the text says now is never said to build it', () => {
    const only = (...states: string[]) => say(about(states.map((state) => node('code', { title: 'due.cbl', state })), { closed: ['sources', 'tests'] }))
    expect(['ok', 'unchecked', 'changed', 'earlier', 'gone'].map((state) => only(state))).toEqual([
      'Built in due.cbl.', 'Built in due.cbl.', 'Built in due.cbl (changed since).', 'Built for an earlier wording in due.cbl.', 'Built in due.cbl (no longer in the repository).',
    ])
    expect(only('ok', 'changed', 'unchecked', 'earlier', 'gone', 'gone')).toBe('Built in 3 files, 1 of them changed since, 1 file named for an earlier wording, 2 files no longer in the repository.')
    expect(only('earlier', 'earlier')).toBe('2 files named for an earlier wording.')
  })
  test('its tests: one word when all passed, else each state with its number', () => {
    const only = (...states: string[]) => say(about(tests(...states), { closed: ['sources', 'work'] }))
    expect(only('proved')).toBe('Its test passed.')
    expect(only('proved', 'proved', 'proved')).toBe('All 3 tests passed.')
    expect(only('failed', 'proved', 'was_proved', 'not_run', 'not_run')).toBe('One test failed, one test passed, one test to run again, 2 tests still to run.')
    // a draft is no test that waits for somebody to run it
    expect(only('draft', 'draft', 'draft')).toBe('3 tests still drafts.')
    expect(only('proved', 'draft')).toBe('One test passed, one test still a draft.')
  })
})
