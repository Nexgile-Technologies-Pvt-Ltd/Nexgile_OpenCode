/** With which values a script is tried first (SBX-2): those that its step got the last time. */
import { expect, test } from 'bun:test'
import { errorAnswer } from '../../../shell/__tests__/fake-fetch'
import { id, one, PARAMS, triesService } from '../../reshape/__tests__/made-up-tries'
import { AT, INPUT, step } from '../../try/__tests__/made-up'
import { lastInput } from '../last-input'

const service = (...given: Parameters<typeof triesService>) => {
  const { client, requests } = triesService(...given)
  return { requests, read: () => lastInput(client, PARAMS, { workflow: 'refund', step: 'days' }, new AbortController().signal) }
}
const alone = (number: number, more: object = {}) => one(number, { start: { kind: 'step', id: 'refund', step: 'days' }, ...more }, [])
const days = (input: unknown, key = 'days') => step({ key, id: 'days', kind: 'script', input: { value: input } } as never)

test('the newest try counts, whether it was of the step alone or of its workflow', async () => {
  expect(await service([one(3, { start: { kind: 'agent', id: 'refund' } }), alone(2), one(1, {}, [days({ due: 'a' })])]).read()).toMatchObject({ tryId: id(2), startedAt: AT, input: { ...INPUT, of: id(2) } })
  expect(await service([one(2, {}, [days({ due: 'b' })]), alone(1)]).read()).toMatchObject({ tryId: id(2), input: { due: 'b' } })
  // it runs still, and what went in is known
  expect(await service([alone(2, { state: 'running', endedAt: null }), alone(1)]).read()).toMatchObject({ tryId: id(2) })
})

test('not that of another step or workflow, of one that no Runtime took, or of a round after the first', async () => {
  const others = [one(6, { start: { kind: 'step', id: 'refund', step: 'sums' } }), one(5, { start: { kind: 'step', id: 'other', step: 'days' } }), alone(4, { state: 'not_run' }), one(3, { start: { kind: 'workflow', id: 'other' } }, [days({ due: 'x' })])]
  expect(await service([...others, one(1, {}, [days({ due: 'second' }, 'days/2'), days({ due: 'below' }, 'pay>days')])]).read()).toBeNull()
  expect(await service([...others, one(1, {}, [days({ due: 'second' }, 'days/2'), days({ due: 'first' }, 'days/1')])]).read()).toMatchObject({ input: { due: 'first' } })
})

test('a try that did not come to the step gives way to one that did, and not without an end', async () => {
  const without = (number: number) => one(number, {}, [step({ key: 'invoice' })])
  expect(await service([without(3), without(2), one(1, {}, [days({ due: 'a' })])]).read()).toMatchObject({ tryId: id(1) })
  const far = service([without(5), without(4), without(3), one(2, {}, [days({ due: 'a' })]), alone(1)])
  // three whole tries are read; one of the step alone costs one question
  expect(await far.read()).toMatchObject({ tryId: id(1) })
  expect(far.requests.filter(({ path }) => /\/tries\/[^/?]+(\?|$)/.test(path))).toHaveLength(3)
  const pages = service(Array.from({ length: 20 }, (_, index) => one(100 + index, { start: { kind: 'workflow', id: 'other' } })), { each: 2 })
  expect(await pages.read()).toBeNull()
  expect(pages.requests).toHaveLength(3)
})

test('nobody tried it; an input that was too long to be told; and what cannot be read is an error', async () => {
  expect(await service([]).read()).toBeNull()
  expect(await service([one(1, {}, [step({ key: 'days', id: 'days', input: { cut: '{"due": ', bytes: 200_000 } } as never)])]).read()).toBeNull()
  await expect(service([], { instead: () => errorAnswer(500, 'internal') }).read()).rejects.toThrow()
})
