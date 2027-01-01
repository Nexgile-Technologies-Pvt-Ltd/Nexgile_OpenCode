/** Which try a step that reshapes data is shown with (FLW-3), and which of its values. */
import { describe, expect, test } from 'bun:test'
import { errorAnswer } from '../../../shell/__tests__/fake-fetch'
import { AT, INPUT, LATER, MODEL, step } from '../../try/__tests__/made-up'
import { lastValues, stepValues, valuesOf } from '../last-values'
import { id, one, PARAMS, triesService } from './made-up-tries'

const service = (...given: Parameters<typeof triesService>) => {
  const { client, requests } = triesService(...given)
  return { requests, read: (workflow = 'refund') => lastValues(client, PARAMS, workflow, MODEL, new AbortController().signal) }
}

describe('the values of the last try', () => {
  test('are those of the newest one of this workflow that is over', async () => {
    const { read } = service([
      one(5, { state: 'running', endedAt: null }), one(4, { state: 'not_run' }), one(3, { start: { kind: 'workflow', id: 'other' } }), one(2, { start: { kind: 'agent', id: 'refund' } }), one(1, { state: 'failed' }), one(0),
    ])
    const last = await read()
    expect(last).toMatchObject({ tryId: id(1), startedAt: AT, input: { ...INPUT, of: id(1) }, steps: { invoice: { output: { number: 1 } } } })
    expect((await read('other'))!.tryId).toBe(id(3))
  })

  test('are looked for on the pages before, and not without an end', async () => {
    const others = (count: number) => Array.from({ length: count }, (_, index) => one(100 + index, { start: { kind: 'workflow', id: 'other' } }))
    expect((await service([...others(4), one(1)], { each: 2 }).read())!.tryId).toBe(id(1))
    const far = service([...others(20), one(1)], { each: 2 })
    expect(await far.read()).toBeNull()
    expect(far.requests).toHaveLength(5)
  })

  test('are none when nobody tried it, or when the try was deleted meanwhile', async () => {
    expect(await service([]).read()).toBeNull()
    expect(await service([one(1)], { instead: (path) => (path.includes(id(1)) && !path.endsWith('/input') ? errorAnswer(404, 'not_found') : null) }).read()).toBeNull()
  })

  test('that cannot be read are an error to say, and no empty answer', async () => {
    await expect(service([one(1)], { instead: () => errorAnswer(500, 'internal') }).read()).rejects.toThrow()
  })

  test('of a try that began in the middle hold those of the one before it', async () => {
    const { read } = service([
      one(2, { from: { tryId: id(1), step: 'book' }, startedAt: LATER }, [step({ key: 'invoice', state: 'taken_over', startedAt: null, endedAt: null, output: null }), step({ key: 'book', output: { value: 'second' } })]),
      one(1, {}, [step({ key: 'invoice', output: { value: 'first' } }), step({ key: 'book', output: { value: 'first' } })]),
    ])
    expect(await read()).toMatchObject({ tryId: id(2), startedAt: AT, steps: { invoice: { output: 'first' }, book: { output: 'second' } } })
  })
})

test('of the steps in a loop the first round counts, and what another workflow or a helper did is left out', () => {
  const { steps, cut } = stepValues([
    step({ key: 'look/1', id: 'look', output: { value: 'first' } }), step({ key: 'look/2', id: 'look', output: { value: 'second' } }), step({ key: 'deep/1/1', id: 'deep', output: { value: 1 } }), step({ key: 'deep/1/2', id: 'deep', output: { value: 2 } }), step({ key: 'pay>look', id: 'look', output: { value: 'other' } }),
    step({ key: 'assess/clerk/1', id: 'clerk', output: { value: 'helper' } }), step({ key: 'long', output: { cut: '{"a":', bytes: 200_000 } }), step({ key: 'failed', state: 'failed', output: null }), step({ key: 'nothing', output: { value: null } }),
  ])
  expect(steps).toEqual({ look: { output: 'first' }, deep: { output: 1 }, nothing: { output: null } })
  expect([...cut]).toEqual(['long'])
  expect(valuesOf({ tryId: id(1), startedAt: AT, input: INPUT, steps, cut }, 'Europe/Berlin').run).toEqual({ id: id(1), caseId: null, startedAt: AT, timeZone: 'Europe/Berlin' })
  expect(valuesOf({ tryId: id(1), startedAt: AT, input: INPUT, steps, cut }, undefined).run?.timeZone).toBe('UTC')
})
