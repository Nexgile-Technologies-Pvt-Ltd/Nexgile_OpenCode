/** THR-08 (#149): the rules of Suggested threads, Plan and Decision cards, and how the coordinator reads them. */

import { describe, expect, it } from 'bun:test'
import {
  cardChatLine,
  cardDecidedEventText,
  cardDecisions,
  cardOutcome,
  cardThreadsProblem,
  planOrder,
  startablePlan,
  suggestionsStatus,
  threadDecisionText,
  unmarkedOptionLabel,
  type CardDecision,
  type DecisionCard,
  type PlanCard,
  type SuggestedThreadsCard,
} from '../cards.ts'
import { buildCoordinatorWake } from '../wake.ts'
import { projectChatEntrySchema, type PlannedThread, type ProjectChatEntry } from '../types.ts'

const at = '2026-11-10T10:00:00.000Z'
const th = (key: string, waitsFor?: string[]): PlannedThread => ({ key, title: `Title ${key}`, task: `Task ${key}`, ...(waitsFor ? { waitsFor } : {}) })
const decision = (cardId: string, over: Partial<CardDecision>): CardDecision => ({ id: `d-${Math.random()}`, at, kind: 'decision', cardId, action: 'start', ...over })

const suggested: SuggestedThreadsCard = { id: 'c1', at, kind: 'suggested_threads', threads: [th('a'), th('b'), th('c')], replyTo: 'm1' }
const plan: PlanCard = { id: 'p1', at, kind: 'plan_card', summary: 'API, UI, docs', threads: [th('ui', ['api']), th('api'), th('docs', ['api', 'ui'])] }
const ask: DecisionCard = {
  id: 'q1', at, kind: 'decision_card', question: 'CSV or Excel?',
  options: [{ label: 'CSV', consequence: 'Plain text, opens anywhere.' }, { label: 'Excel', consequence: 'Formatted sheets.' }],
  recommended: 0, threadId: 'thr_1',
}

describe('cards (THR-08)', () => {
  it('records the cards and their decisions in the chat format', () => {
    for (const entry of [suggested, plan, ask, decision('c1', { itemKey: 'a', threadIds: ['thr_9'] })]) {
      expect(projectChatEntrySchema.parse(entry)).toEqual(entry as ProjectChatEntry)
    }
    // A Decision card has two to four options.
    expect(projectChatEntrySchema.safeParse({ ...ask, options: [ask.options[0]] }).success).toBe(false)
  })

  it('a suggestion starts once; Dismiss ends the card', () => {
    let status = suggestionsStatus(suggested, [decision('c1', { itemKey: 'b', threadIds: ['thr_b'] })])
    expect([...status.started.keys()]).toEqual(['b'])
    expect(status.left).toEqual(['a', 'c'])
    status = suggestionsStatus(suggested, [decision('c1', { itemKey: 'b' }), decision('c1', { action: 'dismiss' })])
    expect(status.dismissed).toBeDefined()
    expect(status.left).toEqual([])
    expect(cardDecisions([suggested, decision('c1', { itemKey: 'a' }), decision('x', {})]).get('c1')).toHaveLength(1)
  })

  it('orders a plan so each thread starts after the ones it waits for', () => {
    expect(planOrder(plan.threads).map(t => t.key)).toEqual(['api', 'ui', 'docs'])
    expect(() => planOrder([th('a', ['b']), th('b', ['a'])])).toThrow('circle')
    expect(cardThreadsProblem([th('a'), th('a')])).toContain('used twice')
    expect(cardThreadsProblem([th('a', ['z'])])).toContain('no thread on the card')
    expect(cardThreadsProblem([th('a', ['a'])])).toContain('waits for itself')
  })

  it('a plan the person edited starts as they left it, and not without a title or task', () => {
    const edited = startablePlan([{ ...th('api'), title: '  New  API ', doneWhen: ['tests pass', ' '] }, th('docs', ['api', 'ui'])])!
    expect(edited[0]).toMatchObject({ title: 'New API', doneWhen: ['tests pass'] })
    // The wait on a thread taken off the plan goes too.
    expect(edited[1]!.waitsFor).toEqual(['api'])
    expect(startablePlan([{ ...th('a'), task: ' ' }])).toBeUndefined()
    expect(startablePlan([])).toBeUndefined()
  })

  it('a Decision card is decided once; the choice is worded for the coordinator and the thread', () => {
    const chose = decision('q1', { action: 'choose', option: 0 })
    expect(cardOutcome([chose, decision('q1', { action: 'dismiss' })])).toBe(chose)
    const text = cardDecidedEventText(ask, chose, true)
    expect(text).toContain('The person chose option 1: "CSV" (the one you recommended).')
    expect(text).toContain('the choice was sent to it: do not send it again')
    expect(cardDecidedEventText(ask, decision('q1', { action: 'dismiss' }), false)).toContain('dismissed it without choosing')
    expect(threadDecisionText(ask, ask.options[1]!)).toBe('The person answered the question put to them for you, "CSV or Excel?": "Excel". Formatted sheets.')
    expect(unmarkedOptionLabel('CSV (recommended)')).toBe('CSV')
  })

  it('the coordinator reads its cards, what the person did on them, and the start policy', () => {
    expect(cardChatLine(suggested, [decision('c1', { itemKey: 'a', threadIds: ['thr_a'] })])).toBe(
      'your Suggested threads card (id=c1): “Title a” (key=a) started as thr_a; “Title b” (key=b) not started; “Title c” (key=c) not started',
    )
    expect(cardChatLine(plan)).toContain('3 threads, waiting for the person to Start')
    expect(cardChatLine(ask, [decision('q1', { action: 'choose', option: 1 })])).toContain('the person chose "Excel"')
    const wake = buildCoordinatorWake({
      project: { name: 'Shop', folder: null, folderTrusted: null, openPullRequests: true, maxAtOnce: 3, startPolicy: 'propose' },
      instructions: '',
      memory: '',
      threads: [],
      chat: [suggested, decision('c1', { itemKey: 'a' })],
      events: [],
    })
    // it names both tools: the one that plans is for threads that wait for each other
    expect(wake).toContain('Start policy: propose first (propose_threads; plan_threads when one of them waits for another)')
    expect(wake).toContain('your Suggested threads card (id=c1)')
    // A decision is no line of its own.
    expect(wake.match(/Suggested threads card/g)).toHaveLength(1)
  })
})
