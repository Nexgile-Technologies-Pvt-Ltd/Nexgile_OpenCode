/** KNW-4: what stands in the panel for each state of a reading and each right of the person, and the sources that say who said something. */
import { describe, expect, test } from 'bun:test'
import { createElement, createRef } from 'react'
import type { MeetingPoint, MeetingPoints } from '@nexgile/platform-client'
import { en, render, textOf } from '../../../__tests__/fixtures'
import { readinessStoreFor } from '../../../agent/readiness'
import { saidWords } from '../../../sources/SourceList'
import { MeetingHint, MeetingPanel } from '../MeetingPanel'
import type { MeetingState } from '../store'
import type { OpenMeeting } from '../useMeeting'
import { ADDRESS, FILE, ME, meeting, OLIVIA, ORG, page, point, PROJECT, reading } from './fixtures'

const noop = () => undefined
const W = 'specs.knowledge.meeting.'
const PHASE = { id: '01a2bd0f-0000-7000-8000-000000000009', name: 'Payments' }
const opened = (state: Partial<MeetingState>, isAsked = false): OpenMeeting => ({ store: { load: noop } as never, state: { status: 'ready', meeting: null, busy: null, problem: null, taken: [], ...state }, isAsked, ask: noop, player: createRef() as never, shown: null, show: noop, card: null, showCard: noop })
interface Shown { isTranscript?: boolean; isAsked?: boolean; hasRecording?: boolean; onDescribe?: (() => void) | null }
const panelOf = (state: Partial<MeetingState>, { isTranscript = true, isAsked = false, hasRecording = true, onDescribe = null }: Shown = {}) =>
  render(createElement(MeetingPanel, { open: opened(state, isAsked), at: { orgId: ORG, projectId: PROJECT, fileId: FILE }, address: ADDRESS, client: { call: noop } as never, fileName: 'weekly.vtt', isTranscript, hasRecording, onDescribe }))
const panel = (points: MeetingPoint[], over: Partial<MeetingPoints> = {}, state: Partial<MeetingState> = {}, shown: Shown = {}) => panelOf({ meeting: meeting(points, over), ...state }, shown)
const attributes = (markup: string, name: string) => [...markup.matchAll(new RegExp(`${name}="([^"]*)"`, 'g'))].map((m) => m[1])
const has = (markup: string, name: string) => markup.includes(name)

describe('before anybody had it read', () => {
  test('a transcript says what the button does; notes and pictures have one quiet button; any other file nothing', () => {
    const none = { reading: null }
    const markup = panel([], none)
    expect(textOf(markup)).toContain(en(`${W}find`))
    expect(attributes(markup, 'data-meeting-none')).toEqual(['ready'])
    expect(attributes(panel([], none, {}, { isTranscript: false }), 'data-meeting')).toEqual(['quiet'])
    expect(attributes(panel([], none, {}, { isTranscript: false, isAsked: true }), 'data-meeting-none')).toEqual(['ready'])
    expect(panel([], { reading: null, notReadable: 'no_text' }, {}, { isTranscript: false })).toBe('')
  })
  test('what it costs stands beside the button, before it is pressed; less than a cent is said as that', () => {
    const says = (price: { lowUsd: number; highUsd: number } | null) => /data-meeting-price="">([^<]*)</.exec(panel([], { reading: null, price }))?.[1]
    expect(says({ lowUsd: 0.0012, highUsd: 0.0061 })).toBe('This costs less than $0.01.')
    expect(says({ lowUsd: 0.0012, highUsd: 0.01 })).toBe('This costs about $0.01.')
    expect(says({ lowUsd: 0.0012, highUsd: 0.0341 })).toBe('This costs about $0.01 to $0.04.')
    expect(says(null)).toBeUndefined()
  })
  test('why it cannot be read, without a button that would be refused', () => {
    for (const notReadable of ['role', 'private', 'no_text'] as const) {
      const markup = panel([], { reading: null, notReadable })
      expect(textOf(markup)).toContain(en(`${W}not.${notReadable}`))
      expect(has(markup, 'data-meeting-find-decisions')).toBe(false)
    }
    const describeIt = panel([], { reading: null, notReadable: 'no_text' }, {}, { isAsked: true, isTranscript: false, onDescribe: noop })
    expect(textOf(describeIt)).toContain(en('specs.knowledge.page.describe'))
  })
  test('while it loads and when that fails', () => {
    expect(panelOf({ status: 'loading' })).toBe('')
    expect(textOf(panelOf({ status: 'loading' }, { isAsked: true }))).toContain(en(`${W}title`))
    expect(textOf(panelOf({ status: 'failed', problem: { key: 'web.common.unexpected' } }))).toContain(en('web.common.unexpected'))
    // the person sees only a part of the project: there is none of this
    expect(panelOf({ status: 'failed', problem: { key: 'web.common.unexpected', gone: true } }, { isAsked: true })).toBe('')
  })
})

describe('what was found', () => {
  const change = point({ kind: 'change', short: 'the higher number is kept', second: 92, place: page('Basket merge', ['Basket'], { at: '1.2' }), was: 'IF … THE SYSTEM SHALL add the numbers' })
  const fresh = point({ kind: 'page', short: 'pay by invoice', second: 200, notBefore: 'not before February', phase: PHASE, place: { type: 'new', title: 'Invoice payment', folder: ['Checkout', 'Payment'], foldersThere: 2 } })
  const todo = point({ kind: 'todo', short: 'Ask the bank', who: 'Ben', second: 250, place: null, ticked: false })
  const talked = point({ kind: 'discussed', short: 'a wish list', second: 270, place: null, ticked: false })

  test('the cards with page, change, place, minute and tick, and one button for all of them', () => {
    const markup = panel([change, fresh, todo, talked])
    const text = textOf(markup)
    for (const words of ['2 decisions, 1 thing to do.', 'Basket merge', 'Changes 1.2: the higher number is kept', 'In your tree: Basket / Basket merge', '1:32', 'Invoice payment', 'New, under Checkout / Payment', '3:20', 'Ask the bank', '(Ben)', en(`${W}talked`), 'a wish list', en(`${W}keepsMinute`)]) expect(text).toContain(words)
    expect(attributes(markup, 'data-meeting-suggest')).toEqual(['2'])
    expect(text).toContain(en(`${W}suggest`, { count: 2 }))
    expect(markup.match(/type="checkbox"/g)).toHaveLength(2)
    expect(has(markup, 'data-meeting-elsewhere')).toBe(true)
  })
  test('what nobody decided can be kept by who may write; what the meeting took back cannot', () => {
    const dropped = point({ kind: 'add', state: 'dropped', short: 'pay back at once', droppedSecond: 300 })
    const markup = panel([talked, dropped])
    expect(attributes(markup, 'data-meeting-talked-about')).toEqual(['open', 'dropped'])
    expect(attributes(markup, 'data-meeting-keep-open')).toHaveLength(1)
    expect(markup).toContain(`aria-label="${en(`${W}keepOpenOf`, { what: 'a wish list' })}"`)
    expect(has(markup, 'data-meeting-open-restricted')).toBe(false)
    expect(has(panel([talked], { mayTake: false }), 'data-meeting-keep-open')).toBe(false)
  })
  test('of a file that not everybody can open it is said what goes on', () => {
    expect(textOf(panel([talked], { isRestricted: true }))).toContain(en(`${W}restrictedOpen`))
    expect(has(panel([talked], { isRestricted: true, mayTake: false }), 'data-meeting-open-restricted')).toBe(false)
  })
  test('without a recording a minute shows the text, and says so', () => {
    expect(panel([change], {}, {}, { hasRecording: false })).toContain(en(`${W}line.show`, { time: '1:32' }))
    expect(panel([change])).toContain(en(`${W}line.play`, { time: '1:32' }))
  })
  test('notes have no minutes: no button for one, and the last line speaks of the words', () => {
    const markup = panel([{ ...change, second: null, speaker: null }])
    expect(has(markup, 'data-meeting-minute')).toBe(false)
    expect(textOf(markup)).toContain(en(`${W}keepsWords`))
    expect(textOf(markup)).not.toContain(en(`${W}participant`))
  })
  test('without names it was a participant', () => {
    expect(textOf(panel([{ ...change, speaker: null }]))).toContain(en(`${W}saidBy`, { name: en(`${W}participant`), time: '1:32' }))
  })
  test('a contradiction shows both sides before anybody presses', () => {
    const text = textOf(panel([{ ...change, kind: 'against', text: 'THE SYSTEM SHALL keep the higher number' }]))
    for (const words of ['Says the opposite of 1.2', 'THE SYSTEM SHALL add the numbers', 'THE SYSTEM SHALL keep the higher number']) expect(text).toContain(words)
  })
  test('words of a meeting are words: nothing in them becomes a tag', () => {
    const markup = panel([point({ short: '<img src=x onerror=alert(1)>', quote: '<script>alert(1)</script>', text: '<b>bold</b>', place: page('<i>Basket</i>', []) })])
    expect(markup).not.toMatch(/<img|<script|<b>|<i>/)
  })
  test('nothing decided, nothing ticked, everything done', () => {
    expect(textOf(panel([]))).toContain(en(`${W}nothing`))
    const none = panel([{ ...change, ticked: false }])
    expect(textOf(none)).toContain(en(`${W}suggestNone`))
    expect(none).toMatch(/<button[^>]*disabled=""[^>]*data-meeting-suggest="0"/)
    const done = panel([{ ...change, state: 'done', doneBy: ME, result: { type: 'suggestion', id: PHASE.id, key: null, status: 'pending' } }])
    expect([has(done, 'data-meeting-suggest='), has(done, 'type="checkbox"'), has(done, 'data-meeting-elsewhere')]).toEqual([false, false, false])
    expect(textOf(done)).not.toContain(en(`${W}places`))
  })
  test('who may suggest nowhere reads it, without ticks and buttons', () => {
    const markup = panel([change, todo], { mayTake: false })
    expect(['type="checkbox"', 'data-meeting-suggest=', 'data-meeting-elsewhere', 'data-meeting-make-item'].map((one) => has(markup, one))).toEqual([false, false, false, false])
    expect(textOf(markup)).toContain(en(`${W}readOnly`))
  })
  test('where somebody else has to look at it, the button asks', () => {
    expect(textOf(panel([{ ...change, maySuggest: false }]))).toContain(en(`${W}ask`, { count: 1 }))
    const some = panel([{ ...change, maySuggest: false }, fresh])
    expect(attributes(some, 'data-meeting-others')).toEqual(['1'])
    const asked = textOf(panel([{ ...change, state: 'asked', maySuggest: false, asked: { who: OLIVIA, by: ME } }]))
    expect(asked).toContain('Olivia Owner')
  })
  test('a file for named people says for whom the suggestions are, as long as something can be suggested', () => {
    expect(has(panel([change], { isRestricted: true }), 'data-meeting-restricted')).toBe(true)
    expect(has(panel([change], { isRestricted: true, mayTake: false }), 'data-meeting-restricted')).toBe(false)
  })
  test('why a card could not be written, for every reason', () => {
    const reasons = ['changed', 'there', 'words_gone', 'page_gone', 'full', 'not_allowed', 'personal_data', 'failed'] as const
    const texts = reasons.map((problem) => {
      const markup = panel([{ ...change, problem }])
      expect(attributes(markup, 'data-meeting-problem')).toEqual([problem])
      return textOf(markup)
    })
    expect(new Set(texts).size).toBe(reasons.length)
    expect(texts.every((text) => !text.includes('specs.knowledge'))).toBe(true)
  })
  test('what was left out, and a text that is longer than what is read', () => {
    const markup = panel([change], { reading: reading({ leftOut: 2, isCut: true }) })
    expect([...attributes(markup, 'data-meeting-left-out'), has(markup, 'data-meeting-cut')]).toEqual(['2', true])
  })
})

describe('how far it is', () => {
  const some = [point()]
  test('while an agent reads: the part, what is there already, and a way to stop', () => {
    const markup = panel(some, { reading: reading({ state: 'reading', parts: 3, partsRead: 1, jobId: PHASE.id }) })
    expect(attributes(markup, 'data-meeting-progress')).toEqual(['1/3'])
    expect(textOf(markup)).toContain(en(`${W}readingPart`, { part: 2, parts: 3 }))
    expect([has(markup, 'data-meeting-stop='), has(markup, 'data-meeting-again'), attributes(markup, 'data-meeting-suggest')]).toEqual([true, false, ['1']])
  })
  test('without an AI connection: who may set one up reads where, everybody else whom to ask, and nothing once there is one', async () => {
    const problem = { key: 'specs.agent.errors.agentNotReady', isSetup: true }
    const stopped = { reading: reading({ state: 'stopped', parts: 1, partsRead: 0, problem: { code: 'agent_not_ready', reason: 'no_default_connection' } }) }
    const whenAgentIs = async (answer: () => object) => {
      const client = { call: async () => answer() } as never
      await readinessStoreFor(client, ORG, PROJECT).load()
      const at = { orgId: ORG, projectId: PROJECT, fileId: FILE }
      const show = (state: Partial<MeetingState>) => render(createElement(MeetingPanel, { open: opened(state), at, address: ADDRESS, client, fileName: 'weekly.vtt', isTranscript: true, hasRecording: true, onDescribe: null }))
      return [show({ meeting: meeting([], { reading: null }), problem }), show({ meeting: meeting([], stopped) })]
    }
    const missing = { ready: false, reason: 'no_default_connection', connection: null }
    for (const markup of await whenAgentIs(() => ({ ...missing, canFix: true }))) {
      expect(textOf(markup)).toContain(en('specs.agent.setup.title'))
      expect(textOf(markup)).not.toContain(en(problem.key))
      expect(markup).toContain('/settings/ai')
    }
    for (const markup of await whenAgentIs(() => ({ ...missing, canFix: false }))) {
      expect(textOf(markup)).toContain(en(problem.key))
      expect(markup).not.toContain('/settings/ai')
    }
    for (const markup of await whenAgentIs(() => ({ ready: true, reason: null, canFix: true, connection: null }))) {
      expect(textOf(markup)).not.toContain(en(problem.key))
      expect(textOf(markup)).not.toContain(en('specs.agent.setup.title'))
    }
    // the reason stays readable when nobody can say how the agent is
    for (const markup of await whenAgentIs(() => { throw new Error('offline') })) expect(textOf(markup)).toContain(en(problem.key))
  })
  test('stopped on the way, and before the first part', () => {
    const at = (partsRead: number) => panel(partsRead ? some : [], { reading: reading({ state: 'stopped', parts: 3, partsRead, untilSecond: partsRead ? 3000 : null, ofSecond: 5000, problem: { code: 'time_limit', reason: null } }) })
    expect(textOf(at(2))).toContain(en(`${W}stoppedAt`, { far: en(`${W}farTime`, { until: '50:00', of: '1:23:20' }) }))
    expect(textOf(at(2))).toContain(en(`${W}goOn`))
    expect(textOf(at(0))).toContain(en(`${W}tryAgain`))
  })
  test('a newer text of the file offers to read it again, once', () => {
    const markup = panel(some, { reading: reading({ isOld: true }) })
    expect(markup.match(/data-meeting-again/g)).toHaveLength(1)
    // who may not have it read only learns that it is old
    expect(has(panel(some, { reading: reading({ isOld: true }), notReadable: 'role' }), 'data-meeting-again')).toBe(false)
  })
})

describe('the line in the middle while the tab is closed', () => {
  const hint = (over: Partial<MeetingPoints>, points: MeetingPoint[] = [], isTranscript = true) => render(createElement(MeetingHint, { open: opened({ meeting: meeting(points, over) }), isTranscript, onShow: noop }))
  test('says what there is, or offers to look; nothing where it could not be read', () => {
    expect(textOf(hint({ reading: null }))).toContain(en(`${W}find`))
    expect(textOf(hint({}, [point()]))).toContain('1 decision.')
    expect(textOf(hint({ reading: reading({ state: 'reading' }) }))).toContain(en(`${W}reading`))
    expect(textOf(hint({ reading: reading({ state: 'stopped', partsRead: 0 }) }))).toContain(en(`${W}stoppedAtFirst`))
    expect([hint({ reading: null, notReadable: 'role' }), hint({ reading: null }, [], false)]).toEqual(['', ''])
  })
})

describe('a source of a requirement', () => {
  const source = (spoken?: { second: number; speaker: string | null }) => ({ spoken }) as never
  test('says who said it and when, a participant where no name is kept, and nothing of a file that is no meeting', () => {
    expect([source({ second: 92, speaker: 'Olivia' }), source({ second: 3605, speaker: null }), source({ second: 0, speaker: 'Ben' }), source()].map((s) => saidWords(s as never, en as never))).toEqual(['Olivia, at 1:32', 'A participant, at 1:00:05', 'Ben, at 0:00', null])
  })
})
