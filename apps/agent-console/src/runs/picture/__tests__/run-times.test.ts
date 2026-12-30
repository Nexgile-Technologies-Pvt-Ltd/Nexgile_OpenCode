/** What the record says about each step of a run, for its picture: how it stands, what it took, and what it is when only a part of the record is read. */
import { describe, expect, test } from 'bun:test'
import type { RunEvent } from '@nexgile/agent-runtime/contracts'
import type { RunEventView } from '../../types.ts'
import { isWork, runSoFar, stepInWorkflow, triesOf } from '../run-times.ts'
import { NAMES, picture, record, type Told, toCompare, type ToldRun } from './told.ts'

const timesOf = (told: ToldRun) => new Map(runSoFar(record(told), NAMES).times.map((time) => [time.key, time]))
const one = (told: Told, end: ToldRun['end'] = 'done') => timesOf({ steps: [told], end }).get(told.key)!
/** The events with numbers of their own, as they come from the Runtime. */
const views = (events: RunEvent[]): RunEventView[] => events.map((event, index) => ({ number: index + 1, at: new Date(Date.parse('2026-12-04T09:00:00Z') + index * 1_000).toISOString(), actor: { kind: 'workflow', id: 'refund' }, event, values: 'shown' }))
const began = (step: string, kind = 'action'): RunEvent => ({ type: 'step.started', v: 1, step, kind })
const ended = (step: string, result: 'done' | 'failed' | 'canceled' = 'done'): RunEvent => ({ type: 'step.finished', v: 1, step, result, output: result === 'done' ? { of: step } : null, problem: result === 'failed' ? { code: 'no_answer', message: '' } : null, observationIds: [] })
const START: RunEvent = { type: 'run.started', v: 1, workflow: 'refund', startedBy: { kind: 'event', id: 'mailbox' }, input: { invoiceId: 'inv-1' } }
const END: RunEvent = { type: 'run.finished', v: 1, result: 'done', output: null, problem: null, costUsd: '0' }

describe('how a step stands', () => {
  test('as its end says', () => {
    for (const result of ['done', 'failed', 'skipped', 'canceled'] as const) expect(one({ key: 'book', kind: 'action', result }).state).toBe(result)
  })

  test('without an end it goes on, or it waits, and when the run is over it was stopped with it', () => {
    expect(one({ key: 'book', kind: 'action', isOpen: true }, null)).toMatchObject({ state: 'open', endedAt: null, last: null, outputValues: null })
    expect(one({ key: 'day', kind: 'wait', isOpen: true }, null).state).toBe('waiting')
    expect(one({ key: 'book', kind: 'action', isOpen: true, asks: 'finance' }, null)).toMatchObject({ state: 'waiting', waitsFor: 'finance', asksPerson: true })
    expect(one({ key: 'book', kind: 'action', isOpen: true, asks: 'finance' }, 'failed')).toMatchObject({ state: 'canceled', waitsFor: null })
  })

  test('that a repeat has from the run before was taken over, with no time and no end of its own', () => {
    const times = timesOf({ taken: [{ key: 'read', kind: 'agent' }, { key: 'lines', kind: 'each' }, { key: 'ask', kind: 'ask', result: 'skipped' }], steps: [{ key: 'book', kind: 'action' }] })
    expect(times.get('read')).toMatchObject({ state: 'taken', isTaken: true, endedAt: null, output: null, outputValues: null, calls: 0 })
    expect(times.get('ask')).toMatchObject({ state: 'skipped', isTaken: true })
    expect(times.get('book')).toMatchObject({ state: 'done', isTaken: false })
  })

  test('whoever gave their yes is waited for no more, and the step still says that a person was asked', () => {
    expect(one({ key: 'book', kind: 'action', asks: 'finance' })).toMatchObject({ state: 'done', waitsFor: null, asksPerson: true })
  })

  test('after the yes the step goes on, and waits for nobody', () => {
    const events = record({ steps: [{ key: 'book', kind: 'action', asks: 'finance' }], end: null }).filter(({ event }) => event.type !== 'step.finished')
    expect(runSoFar(events, NAMES).times).toMatchObject([{ state: 'open', waitsFor: null, asksPerson: true }])
  })

  test('a step that a person let go again says nothing of the end that it had before', () => {
    const again: RunEvent = { type: 'step.retried', v: 1, step: 'book', person: 'person-1', reason: 'The ledger is back' }
    const { times } = runSoFar(views([START, began('book'), ended('book', 'failed'), again, began('book')]), NAMES)
    expect(times).toMatchObject([{ state: 'open', problem: null, outputValues: null, retries: 1 }])
  })

  test('done once more after the run went back, the first time says nothing any more', () => {
    const { times } = runSoFar(views([START, began('read', 'read'), ended('read'), began('book'), ended('book', 'canceled'), began('read/back-1', 'read'), ended('read/back-1'), began('book/back-1'), ended('book/back-1'), END]), NAMES)
    expect(times.map(({ key, step, rounds, state }) => [key, step, rounds, state])).toEqual([
      ['read', 'read', [], 'done'], ['book', 'book', [], 'back'], ['read/back-1', 'read', [], 'done'], ['book/back-1', 'book', [], 'done'],
    ])
  })
})

describe('what is known of a step', () => {
  test('its rounds, its length, its tries, its models and what they cost', () => {
    const time = one({ key: 'check/3/2', kind: 'read', ms: 900, failed: ['timeout', 'server_error'], output: { ok: true } })
    expect(time).toMatchObject({ step: 'check', rounds: [3, 2], output: { ok: true }, outputValues: 'shown', problem: null })
    expect(time.endedAt! - time.startedAt).toBe(900)
    expect(time.failures.map(({ problem }) => problem.code)).toEqual(['timeout', 'server_error'])
    expect(triesOf(time)).toBe(3)
    expect(one({ key: 'read', kind: 'agent', calls: ['model-a', 'model-b', 'model-a'] })).toMatchObject({ calls: 3, models: ['model-a', 'model-b'], tokens: { input: 318, output: 60 }, costUsd: '0.0045' })
  })

  test('a step that failed was tried as often as it failed, and one that was skipped never', () => {
    expect(triesOf(one({ key: 'book', kind: 'action', result: 'failed', failed: ['a', 'b'] }))).toBe(2)
    expect(triesOf(one({ key: 'book', kind: 'action', result: 'skipped' }))).toBe(0)
  })

  test('a tool of an agent that failed is no try of the step', () => {
    const asked = (agentId: string | null): RunEvent => ({ type: 'action.asked', v: 1, requestKey: 'assess/1', step: 'assess', tool: { kind: 'read', id: 'ledger' }, agentId, forPerson: null, input: {}, undoes: null })
    const failed: RunEvent = { type: 'action.failed', v: 1, requestKey: 'assess/1', attemptId: 'assess/1/attempt', problem: { code: 'timeout', message: '' }, saw: null }
    const triesWith = (agentId: string | null) => runSoFar(views([START, began('assess', 'agent'), asked(agentId), failed, ended('assess'), END]), NAMES).times.map(triesOf)
    expect([triesWith('assessor'), triesWith(null)]).toEqual([[1], [2]])
  })

  test('a call that was broken off with its run is no reason why the step failed, and what it cost counts', () => {
    const called = (failure: string): RunEvent => ({ type: 'model.called', v: 1, step: 'assess', role: 'main', model: { connection: 'own', model: 'small', version: null }, usage: null, costUsd: '0.25', failure }) as RunEvent
    const failuresOf = (failure: string) => runSoFar(views([START, began('assess', 'agent'), called(failure), ended('assess'), END]), NAMES).times.map(({ failures, calls, costUsd }) => [failures.length, calls, costUsd])
    expect([failuresOf('canceled'), failuresOf('server_error')]).toEqual([[[0, 1, '0.25']], [[1, 1, '0.25']]])
  })

  test('an agent has done what its helpers did, and the helper is no step of the workflow', () => {
    const { times } = runSoFar(views([START, began('assess', 'agent'), ...[began('assess/credit/1', 'agent'), { type: 'model.called', v: 1, step: 'assess/credit/1', role: 'main', model: { connection: 'own', model: 'small', version: null }, usage: null, costUsd: '0.25', failure: null } as RunEvent, ended('assess/credit/1')], ended('assess'), END]), NAMES)
    expect(times.map(({ key, calls, costUsd, models }) => [key, calls, costUsd, models])).toEqual([['assess', 1, '0.25', ['small']]])
    expect(['assess/credit/1', 'check/3', 'read'].map(stepInWorkflow)).toEqual(['assess', 'check/3', 'read'])
  })

  test('values that somebody may not see are not in it, and how large those are that are too large', () => {
    const { times, input } = runSoFar(record({ steps: [{ key: 'read', kind: 'read', output: { secret: 1 } }], input: { secret: 2 }, values: 'hidden' }), NAMES)
    expect([times[0]!.outputValues, input]).toEqual(['hidden', null])
    const large = record({ steps: [{ key: 'read', kind: 'read' }] }).map((view) => (view.event.type === 'step.finished' ? { ...view, values: 'too_large' as const, bytes: 90_000 } : view))
    expect(runSoFar(large, NAMES).times[0]).toMatchObject({ outputValues: 'too_large', outputBytes: 90_000 })
  })
})

describe('a record with a gap', () => {
  const told = views([START, began('read', 'read'), ended('read'), began('book'), ended('book'), END])

  test('says so at the step after it', () => {
    const { times, hasGap } = runSoFar(told.filter(({ number }) => number !== 4), NAMES)
    expect(hasGap).toBe(false)
    expect(times.map(({ key, hasGap: here }) => [key, here])).toEqual([['read', false], ['book', true]])
    const later = runSoFar(told.filter(({ number }) => number !== 3), NAMES)
    expect(later.times.map(({ key, hasGap: here }) => [key, here])).toEqual([['read', false], ['book', true]])
  })

  test('says so for the run when no step stands beside it', () => expect(runSoFar(told.filter(({ number }) => number === 1 || number === 6), NAMES)).toMatchObject({ hasGap: true, times: [] }))
  test('a whole one has none', () => expect(runSoFar(told, NAMES).hasGap || runSoFar(told, NAMES).times.some(({ hasGap }) => hasGap)).toBe(false))
})

test('up to each of its events the run is what it was then', () => {
  const events = record({ steps: [{ key: 'read', kind: 'agent', ms: 300, calls: ['model-a'], output: 1 }, { key: 'book', kind: 'action', ms: 600, asks: 'finance', failed: ['timeout'], output: 2 }] })
  const states = events.map((_, at) => runSoFar(events.slice(0, at + 1), NAMES).times.map(({ key, state, output }) => `${key} ${state} ${JSON.stringify(output)}`).join(', '))
  expect([...new Set(states)]).toEqual(['', 'read open null', 'read done 1', 'read done 1, book open null', 'read done 1, book waiting null', 'read done 1, book open null', 'read done 1, book done 2'].filter((line, at, all) => all.indexOf(line) === at))
  expect(runSoFar(events, NAMES).overAt).toBe(Date.parse(events.at(-1)!.at))
  expect(runSoFar(events.slice(0, -1), NAMES).overAt).toBeNull()
})

test('a step that waits for a person or for the time is not at work', () => {
  const steps = [{ id: 'book', title: 'Book', kind: 'action' }, { id: 'day', title: 'Wait a day', kind: 'wait' }, { id: 'ask', title: 'Ask', kind: 'ask' }]
  const workflow = picture(steps)
  const { on } = toCompare(workflow, { steps: [{ key: 'book', kind: 'action', asks: 'finance' }, { key: 'day', kind: 'wait' }, { key: 'ask', kind: 'ask' }] })
  expect(workflow.steps.map((step) => isWork(step, on.standing(step)))).toEqual([false, false, false])
  const quick = toCompare(workflow, { steps: [{ key: 'book', kind: 'action' }] }).on
  expect(isWork(workflow.steps[0]!, quick.standing(workflow.steps[0]!))).toBe(true)
})
