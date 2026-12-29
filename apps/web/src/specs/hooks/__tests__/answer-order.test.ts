import { describe, expect, test } from 'bun:test'
import { AnswerOrder } from '../answer-order'

describe('the order of the answers', () => {
  test('an answer to a question that was asked before one that is answered does not count', () => {
    const order = new AnswerOrder()
    const slowRead = order.ask()
    const stop = order.ask()
    expect(stop()).toBe(true)
    expect(slowRead()).toBe(false)
    expect(order.ask()()).toBe(true)
  })
  test('answers that come in turn all count', () => {
    const order = new AnswerOrder()
    const [first, second] = [order.ask(), order.ask()]
    expect([first(), second()]).toEqual([true, true])
  })
  test('after a change no answer counts that was asked for before it, and the next one does', () => {
    const order = new AnswerOrder()
    const [slow, slower] = [order.ask(), order.ask()]
    order.changed()
    const next = order.ask()
    expect([slow(), next(), slower()]).toEqual([false, true, false])
  })
})
