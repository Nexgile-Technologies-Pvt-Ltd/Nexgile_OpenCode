/** The order `simulate`, and what a round of simulated users tells while it is under way (QUA-4). */
import { expect, test } from 'bun:test'
import { RoundReportSchema } from '../../simulate/index.ts'
import { OrderProgress, readOrder, StudioLinkAnswer, takesOrder } from '../index.ts'
import eighth from './messages-8.json'

test('the first messages of a round are read as they were written', () => {
  expect(readOrder(eighth.order)).toEqual({ id: eighth.order.id, order: eighth.order as never })
  expect(OrderProgress.parse(eighth.progress)).toEqual(eighth.progress as never)
  const answer = StudioLinkAnswer.parse(eighth.answer)
  expect(RoundReportSchema.parse('result' in answer && answer.result)).toEqual(eighth.answer.result as never)
})

test('what a try tells is still that of a try', () => {
  const said = { steps: [], said: [{ number: 1, problem: null }], costUsd: '0.01' }
  expect(OrderProgress.parse(said)).toEqual(said)
  expect(OrderProgress.safeParse({ spentUsd: '0.01' }).success).toBeFalse()
})

test('a Runtime takes a round when its settings take tests, and no other order does for it', () => {
  expect(takesOrder(['tests'], 'simulate')).toBeTrue()
  expect(takesOrder(['releases', 'try', 'tables', 'rules'], 'simulate')).toBeFalse()
  // a round without a limit of money, or of another shape, is one that nobody understands
  for (const round of [{ ...eighth.order.round, usd: '0' }, { ...eighth.order.round, users: [] }, null]) expect(readOrder({ ...eighth.order, round })).toEqual({ id: eighth.order.id, order: null })
})
