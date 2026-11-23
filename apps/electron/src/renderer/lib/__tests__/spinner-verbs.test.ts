import { describe, expect, it } from 'bun:test'
import { SPINNER_VERB_SECONDS, rotatingVerb } from '../spinner-verbs'

describe("the live line's working word", () => {
  it('stays the same within a few seconds, and is the same when the chat is opened again', () => {
    const list = ['Pondering', 'Noodling', 'Brewing', 'Mulling']
    const first = rotatingVerb('request-a', 0, list)
    expect(rotatingVerb('request-a', 1, list)).toBe(first)
    expect(rotatingVerb('request-a', SPINNER_VERB_SECONDS - 1, list)).toBe(first)
    expect(list).toContain(first)
  })

  it('changes to a different word every few seconds while the agent works', () => {
    const list = ['Pondering', 'Noodling']
    let previous = rotatingVerb('request-b', 0, list)
    for (let step = 1; step <= 10; step++) {
      const word = rotatingVerb('request-b', step * SPINNER_VERB_SECONDS, list)
      expect(word).not.toBe(previous)
      previous = word
    }
  })

  it('keeps one word when the list has only one', () => {
    expect(rotatingVerb('request-c', 0, ['Shipping'])).toBe('Shipping')
    expect(rotatingVerb('request-c', SPINNER_VERB_SECONDS * 4, ['Shipping'])).toBe('Shipping')
  })
})
