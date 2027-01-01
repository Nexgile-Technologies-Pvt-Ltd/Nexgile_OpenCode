/** SOU-4: which criteria go with which decision, the counts of each page, the words that change, and what stands on a card for each state. */
import { describe, expect, test } from 'bun:test'
import { createElement, createRef } from 'react'
import type { MeetingPoint, MeetingPoints } from '@nexgile/platform-client'
import { en, render, textOf } from '../../../__tests__/fixtures'
import { MeetingPanel } from '../MeetingPanel'
import { canTakeOver, casesSoFar, changedWords, changesNumber, criteriaToTake, heldBy, isEverything, pageCounts, questionsIn, toTakeOver } from '../needs'
import type { MeetingState } from '../store'
import type { OpenMeeting } from '../useMeeting'
import { ADDRESS, criterion, deep, FILE, ME, meeting, ORG, page, point, PROJECT, question, reading } from './fixtures'

const N = 'specs.knowledge.meeting.needs.'
const APPROVE = page('Approve an invoice', [], { documentId: '01a2bd0f-0000-7000-8000-00000000000a', at: 'APR-002.1' })
const READ = page('Read an invoice', [], { documentId: '01a2bd0f-0000-7000-8000-00000000000b' })
const pages = [{ documentId: '01a2bd0f-0000-7000-8000-00000000000a', criteria: 10 }, { documentId: '01a2bd0f-0000-7000-8000-00000000000b', criteria: 4 }]
const SUGGESTED = (status: 'pending' | 'accepted' | 'rejected' | 'gone') => ({ state: 'done' as const, result: { type: 'suggestion' as const, id: '01a2bd0f-0000-7000-8000-0000000000aa', key: null, status }, doneBy: ME })
const LIMIT = deep({ kind: 'change', place: APPROVE, was: 'WHEN an invoice is up to 5,000 euros, THEN one approval SHALL be enough', text: 'WHEN an invoice is up to 10,000 euros, THEN one approval SHALL be enough', short: 'the limit is 10,000' })

describe('what goes with a decision', () => {
  test('its ticked criteria, as long as it goes itself or is on its page', () => {
    const criteria = [criterion(), criterion({ ticked: false }), criterion({ problem: 'changed' }), criterion({ problem: 'failed' }), criterion({ ...SUGGESTED('pending') }), criterion({ problem: 'waits' }), criterion({ state: 'asked', maySuggest: false })]
    const p = deep({ criteria })
    expect(criteriaToTake(p).map((c) => criteria.findIndex((one) => one.id === c.id))).toEqual([0, 3])
    expect(toTakeOver([p])).toEqual([p])
    // without its tick nothing of it goes with everything, and the button on its card still takes it
    const off = deep({ criteria, ticked: false })
    expect([toTakeOver([off]), canTakeOver(off)]).toEqual([[], true])
    // it was taken over, and an answer came later; or the page says it already
    for (const over of [SUGGESTED('accepted'), { problem: 'there' as const }]) {
      const done = deep({ ...over, criteria: [criterion()] })
      expect([toTakeOver([done]).length, canTakeOver(done)]).toEqual([1, true])
      expect(canTakeOver(deep({ ...over, criteria: [criterion({ ticked: false })] }))).toBe(false)
    }
    // the statement reads differently by now: its criteria wait for another place too
    expect(canTakeOver(deep({ problem: 'changed', criteria: [criterion()] }))).toBe(false)
    // what is said after a press is about what was still to do
    expect(heldBy([p, deep({ ...SUGGESTED('accepted'), criteria: [criteria[0]!] })])).toEqual([p.id, criteria[0]!.id, criteria[3]!.id, criteria[0]!.id])
  })
  test('"everything" is said when nothing stays behind', () => {
    expect(isEverything([deep({ criteria: [criterion()] }), point({ kind: 'todo', ticked: false, place: null })])).toBe(true)
    expect(isEverything([deep({ criteria: [criterion({ ticked: false })] })])).toBe(false)
    expect(isEverything([deep({ ticked: false })])).toBe(false)
    expect(isEverything([deep({ ...SUGGESTED('accepted') }), deep({ state: 'dropped', ticked: false })])).toBe(true)
  })
})

describe('how many statements each page has now, and afterwards', () => {
  const counted = (points: MeetingPoint[]) => pageCounts({ points, pages }, ADDRESS).map((c) => [c.title, c.now, c.after, c.changed, c.waits])
  test('new ones add, one that goes takes away, a change stays, and a criterion counts on the page where it goes', () => {
    const criteria = [criterion(), criterion(), criterion({ kind: 'change', place: APPROVE, was: 'a' }), criterion({ kind: 'remove', place: APPROVE, was: 'b', text: '' }), criterion({ place: READ }), criterion({ ticked: false })]
    expect(counted([deep({ ...LIMIT, criteria }), deep({ place: APPROVE })])).toEqual([['Approve an invoice', 10, 12, 2, 0], ['Read an invoice', 4, 5, 0, 0]])
  })
  test('what waits there for a yes counts, what was accepted is there already, and what was turned down is not', () => {
    const criteria = [criterion(SUGGESTED('pending')), criterion(SUGGESTED('accepted')), criterion(SUGGESTED('rejected'))]
    expect(counted([deep({ place: APPROVE, ...SUGGESTED('pending'), criteria })])).toEqual([['Approve an invoice', 10, 12, 0, 2]])
  })
  test('a line that says what a page is not about is no statement; a new page has none yet, also once it was made', () => {
    expect(counted([deep({ place: APPROVE, isOutside: true })])).toEqual([['Approve an invoice', 10, 10, 0, 0]])
    const fresh = { type: 'new' as const, title: 'Name a deputy', folder: ['Approval'], foldersThere: 1 }
    expect(counted([deep({ kind: 'page', place: fresh, criteria: [criterion()] })])).toEqual([['Name a deputy', null, 2, 0, 0]])
    expect(counted([deep({ kind: 'page', place: fresh, text: '', criteria: [criterion()] })])).toEqual([['Name a deputy', null, 1, 0, 0]])
    const made = page('Name a deputy', [], { documentId: '01a2bd0f-0000-7000-8000-00000000000c' })
    const result = { type: 'page' as const, id: '01a2bd0f-0000-7000-8000-00000000000c', key: null, status: 'pending' as const }
    expect(counted([deep({ kind: 'page', place: made, state: 'done', result, doneBy: ME, criteria: [criterion(SUGGESTED('pending')), criterion()] })])).toEqual([['Name a deputy', null, 3, 0, 2]])
  })
  test('nothing that nobody ticked, and nothing that the meeting took back', () => {
    expect(counted([deep({ place: APPROVE, ticked: false, criteria: [criterion()] }), deep({ place: APPROVE, state: 'dropped' }), point({ kind: 'todo', place: null })])).toEqual([])
  })
})

test('the words that change in a statement', () => {
  expect(changedWords(LIMIT.was!, LIMIT.text)).toEqual({ before: 'WHEN an invoice is up to ', was: '5,000', now: '10,000', after: ' euros, THEN one approval SHALL be enough' })
  expect(changedWords('a b', 'a b c')).toEqual({ before: 'a b', was: '', now: ' c', after: '' })
  expect(changedWords('one', 'two')).toEqual({ before: '', was: 'one', now: 'two', after: '' })
  expect(changedWords('same', 'same')).toEqual({ before: 'same', was: '', now: '', after: '' })
  for (const [a, b] of [['a a a', 'a a'], ['x y', 'y x y'], ['', 'a']] as const) {
    const w = changedWords(a, b)
    expect([w.before + w.was + w.after, w.before + w.now + w.after]).toEqual([a, b])
  }
})

test('a number that changes is told apart from words that change', () => {
  expect(changesNumber([LIMIT])).toBe(true)
  expect(changesNumber([deep({ kind: 'change', was: 'one of 3', text: 'any of 3' })])).toBe(false)
  expect(changesNumber([deep({ criteria: [criterion({ kind: 'change', was: 'after 5 days', text: 'after 3 days' })] })])).toBe(true)
  expect(changesNumber([deep({ criteria: [criterion({ kind: 'change', was: 'after 5 days', text: 'after 3 days', ticked: false })] })])).toBe(false)
})

test('how far the cases are, and which questions are open', () => {
  const why = { code: 'no_verdict', reason: null }
  const points = [deep({ questions: [question(), question({ state: 'skipped' })] }), deep({ cases: { state: 'waiting', problem: null } }), deep({ cases: { state: 'looking', problem: null } }), deep({ cases: { state: 'stopped', problem: why } }), deep({ cases: { state: 'none', problem: null } }), point({ kind: 'todo', place: null }), deep({ state: 'dropped', cases: { state: 'stopped', problem: null }, questions: [question()] })]
  expect(casesSoFar(points)).toEqual({ looking: 2, none: 1, stopped: 1, problem: why })
  expect(questionsIn(points, 'open')).toHaveLength(1)
})

// ── the panel ───────────────────────────────────────────────────────────────

const noop = () => undefined
const opened = (state: Partial<MeetingState>): OpenMeeting => ({ store: { load: noop } as never, state: { status: 'ready', meeting: null, busy: null, problem: null, taken: [], ...state }, isAsked: false, ask: noop, player: createRef() as never, shown: null, show: noop, card: null, showCard: noop })
const panel = (points: MeetingPoint[], over: Partial<MeetingPoints> = {}, state: Partial<MeetingState> = {}) =>
  render(createElement(MeetingPanel, { open: opened({ meeting: meeting(points, { pages, ...over }), ...state }), at: { orgId: ORG, projectId: PROJECT, fileId: FILE }, address: ADDRESS, client: { call: noop } as never, fileName: 'weekly.vtt', isMeeting: true, hasRecording: true, onDescribe: null }))
const attributes = (markup: string, name: string) => [...markup.matchAll(new RegExp(`${name}="([^"]*)"`, 'g'))].map((m) => m[1])

describe('the panel in full depth', () => {
  const answered = question({ state: 'answered', answer: 'Nobody', answeredBy: ME, answeredAt: '2026-12-30T10:00:00.000Z' })
  const open = question()
  const full = deep({ ...LIMIT, second: 250, criteria: [criterion(), criterion({ questionId: answered.id, second: null, speaker: null, quote: 'Who …? Nobody', text: 'IF … SHALL wait' }), criterion({ kind: 'remove', place: APPROVE, was: 'WHEN it is urgent THEN one approval SHALL do', text: '' })], questions: [answered, open] })

  test('the statement with the words that change, every criterion with its minute or "asked, not said", the questions, the counts and one button', () => {
    const markup = panel([full], { mayAsk: true })
    const text = textOf(markup)
    expect(markup).toContain('<del class="text-foreground/70 decoration-2">5,000</del>')
    expect(markup).toMatch(/<ins [^>]*>10,000<\/ins>/)
    for (const words of ['2:10', en(`${N}asked`), en(`${N}goes`), open.text, 'The head of finance', en(`${N}other`), en(`${N}skip`), en(`${N}nobody`), en(`${N}where`), '10 criteria, 11 afterwards', en(`${N}number`), en(`${N}takeAll`, { count: 1 }), en(`${N}askPeople`, { count: 1 })]) expect(text).toContain(words)
    expect(attributes(markup, 'data-meeting-page-count')).toEqual(['10/11'])
    expect(attributes(markup, 'data-meeting-choice')).toEqual(['0', '1'])
    // one tick for the decision, one for each criterion
    expect(markup.match(/type="checkbox"/g)).toHaveLength(4)
    // the answer can be changed until its criterion was taken over
    expect(markup).toContain(`aria-label="${en(`${N}reopenOf`, { question: answered.text })}"`)
    expect(markup).toContain(`aria-label="${en(`${N}takeOf`, { what: 'the limit is 10,000' })}"`)
  })
  test('a decision without its tick takes nothing with it, and the button says that not everything goes', () => {
    const markup = panel([{ ...full, ticked: false }, deep({ place: READ })])
    expect(markup.match(/disabled=""[^>]*data-meeting-criterion-tick/g)).toHaveLength(3)
    expect(textOf(markup)).toContain(en(`${N}takeTicked`, { count: 1 }))
    expect(attributes(markup, 'data-meeting-page-count')).toEqual(['4/5'])
    expect(textOf(panel([{ ...full, ticked: false }]))).toContain(en(`${N}takeNone`))
  })
  test('after a press: what waits on which page, and one more button for an answer that came later', () => {
    const done = deep({ ...full, ...SUGGESTED('pending'), criteria: [criterion(SUGGESTED('pending')), criterion({ questionId: answered.id, second: null })] })
    const markup = panel([done], {}, { taken: [done.id, done.criteria[0]!.id] })
    const text = textOf(markup)
    expect(text).toContain(en('specs.knowledge.meeting.taken.done', { count: 2 }))
    expect(text).toContain(en(`${N}waits`, { count: 2 }))
    expect(text).toContain(en(`${N}takeMore`, { count: 1 }))
    expect(attributes(markup, 'data-meeting-result')).toEqual(['suggestion', 'suggestion'])
    // a page where something only waits is not one that the button writes to
    const two = panel([done, deep({ place: READ, ...SUGGESTED('pending') })])
    expect(attributes(two, 'data-meeting-page-count')).toHaveLength(2)
    expect(textOf(two)).toContain(en(`${N}takeAll`, { count: 1 }))
    // the criterion of the answer was taken over: the answer stays
    expect(panel([deep({ ...full, ...SUGGESTED('pending'), criteria: [criterion({ ...SUGGESTED('pending'), questionId: answered.id, second: null })] })])).not.toContain('data-meeting-reopen')
  })
  test('while an agent looks, where it stopped, and for a meeting that was read before', () => {
    const at = (state: 'looking' | 'stopped' | 'none', over: Partial<MeetingPoints> = {}) => panel([deep({ cases: { state, problem: state === 'stopped' ? { code: 'no_verdict', reason: null } : null } })], over)
    expect(attributes(at('looking'), 'data-meeting-cases')).toEqual(['looking'])
    expect(textOf(at('looking'))).toContain(en(`${N}looking`, { count: 1 }))
    expect(textOf(at('stopped'))).toContain(en(`${N}tryAgain`))
    expect(textOf(at('none'))).toContain(en(`${N}find`))
    // who cannot ask an agent, and a text that changed, have no such button
    for (const over of [{ notReadable: 'role' as const }, { reading: reading({ isOld: true }) }, { reading: reading({ state: 'stopped' }) }]) expect(at('none', over)).not.toContain('data-meeting-find-cases')
  })
  test('who reads only sees all of it, and has no button and no tick', () => {
    const markup = panel([full], { mayTake: false })
    expect(textOf(markup)).toContain(open.text)
    expect(markup).not.toMatch(/type="checkbox"|data-meeting-(choice|skip|take|reopen|suggest|ask-them)=/)
  })
  test('questions that went to people lead there, and can still be answered here', () => {
    const sent = question({ state: 'sent', setId: '01a2bd0f-0000-7000-8000-0000000000cc' })
    const markup = panel([deep({ questions: [sent] })], { mayAsk: true })
    expect(markup).toContain('href="/o/acme-dev/specs/SHOP/question-sets/01a2bd0f-0000-7000-8000-0000000000cc"')
    expect(textOf(markup)).toContain(en(`${N}sentAll`, { count: 1 }))
    expect(attributes(markup, 'data-meeting-choice')).toEqual(['0', '1'])
    expect(markup).not.toContain('data-meeting-ask-them')
  })
  test('while it is taken over the button says how far it is', () => {
    expect(textOf(panel([full], {}, { busy: 'suggest', far: { done: 8, of: 30 } }))).toContain(en(`${N}takingFar`, { done: 8, of: 30 }))
    expect(textOf(panel([full], {}, { busy: 'suggest' }))).toContain(en(`${N}taking`))
  })
  test('switched off there is nothing of it: the panel is the one from before', () => {
    const markup = panel([point({ kind: 'change', place: APPROVE, was: 'x', text: 'y' })], { pages: [] })
    expect(markup).not.toMatch(/data-meeting-(criteria|own|where|cases|take|questions)=/)
    expect(textOf(markup)).toContain(en('specs.knowledge.meeting.suggest', { count: 1 }))
  })
})
