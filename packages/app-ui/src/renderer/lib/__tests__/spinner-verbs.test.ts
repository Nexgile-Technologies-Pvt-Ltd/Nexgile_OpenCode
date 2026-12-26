import { describe, expect, it, spyOn } from 'bun:test'
import { DEFAULT_SPINNER_VERBS } from '@nexgile/shared/sessions/spinner-verbs'
import { SPINNER_VERB_SECONDS, rotatingVerb, spinnerVerbsInUse } from '../spinner-verbs'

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

  it('changes the word even when the random draw keeps landing on the one just shown', () => {
    const random = spyOn(Math, 'random').mockReturnValue(0)
    try {
      const list = ['Pondering', 'Noodling', 'Brewing']
      let previous = rotatingVerb('request-d', 0, list)
      for (let step = 1; step <= 6; step++) {
        const word = rotatingVerb('request-d', step * SPINNER_VERB_SECONDS, list)
        expect(word).not.toBe(previous)
        expect(list).toContain(word)
        previous = word
      }
    } finally {
      random.mockRestore()
    }
  })

  it('keeps one word when the list has only one', () => {
    expect(rotatingVerb('request-c', 0, ['Shipping'])).toBe('Shipping')
    expect(rotatingVerb('request-c', SPINNER_VERB_SECONDS * 4, ['Shipping'])).toBe('Shipping')
  })
})

describe('the words the settings page says are in use', () => {
  it('are the ones that are kept: at most 200, each at most 40 characters, no word twice', () => {
    const many = Array.from({ length: 230 }, (_, i) => `Valve ${i}`).join('\n')
    expect(spinnerVerbsInUse('replace', many)).toHaveLength(200)
    expect(spinnerVerbsInUse('append', many)).toHaveLength(DEFAULT_SPINNER_VERBS.length + 200)
    expect(spinnerVerbsInUse('replace', 'x'.repeat(300))).toEqual(['x'.repeat(40)])
    expect(spinnerVerbsInUse('replace', 'Opening the valve\r\n\n  opening  the valve ')).toEqual(['Opening the valve'])
  })

  it('are the built-in words when the field is empty', () => {
    expect(spinnerVerbsInUse('replace', ' \n')).toEqual(DEFAULT_SPINNER_VERBS)
  })
})
