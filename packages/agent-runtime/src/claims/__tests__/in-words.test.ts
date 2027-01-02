import { describe, expect, test } from 'bun:test'
import { claimsOf } from '@nexgile/agent-spec/claims'
import { leftOutIn, unsourcedIn, withWords } from '../in-words.ts'

const WORDS = { said: '(none)', did: '(not done)', will: '(nobody will)' }

describe('the sentences without a source, in words', () => {
  const marked = (text: string, without: readonly number[]) => withWords(text, unsourcedIn(text, { sentences: claimsOf(text).map(({ start, end }, at) => ({ start, end, is: without.includes(at) ? 'none' : 'held' })) }), WORDS)

  test('stand behind the sentence, in a text, in a list and in a table', () => {
    expect(marked('It is paid. It comes soon. Yes it does.', [1])).toBe('It is paid. It comes soon. (none) Yes it does.')
    expect(marked('- It is paid.\n- It comes soon.\n', [0, 1])).toBe('- It is paid. (none)\n- It comes soon. (none)\n')
    expect(marked('| a thing | b thing |\n| --- | --- |\n| A lamp | is paid |\n', [0])).toBe('| a thing | b thing |\n| --- | --- |\n| A lamp | is paid (none) |\n')
  })

  test('also when nobody could be asked about it', () => expect(unsourcedIn('So it is.', { sentences: [{ start: 0, end: 9, is: 'unknown' }, { start: 0, end: 9, is: 'nothing' }] })).toEqual([{ at: 9, kind: 'said' }]))

  test('a text that nobody has looked at stays as it is', () => {
    for (const held of [null, undefined, { sentences: [] }]) expect(withWords('So it is.', unsourcedIn('So it is.', held), WORDS)).toBe('So it is.')
  })

  test('a sentence that says that something was done, or that somebody will do it, has words of its own', () => {
    const text = 'I have paid it. Ada will call you. It is blue.'
    const held = { sentences: claimsOf(text).map(({ start, end }, at) => ({ start, end, is: 'none' as const, ...(at < 2 && { deed: (['did', 'will'] as const)[at]! }) })) }
    expect(withWords(text, unsourcedIn(text, held), WORDS)).toBe('I have paid it. (not done) Ada will call you. (nobody will) It is blue. (none)')
  })
})

describe('what was asked and is not in the answer', () => {
  test('in the words of the model, in one line, and else in those of the letter', () => {
    const one = (is: 'answered' | 'put_off' | 'left_out', says: string, quote: string | null = null) => ({ is, says, quote })
    expect(leftOutIn({ asked: [one('left_out', 'send  the\ninvoice', 'Please send it.'), one('left_out', '', 'And the colour?'), one('left_out', '', null), one('answered', 'where it is'), one('put_off', 'the refund')] })).toEqual(['send the invoice', 'And the colour?'])
    for (const nothing of [null, undefined, {}, { asked: [] }]) expect(leftOutIn(nothing)).toEqual([])
  })
})
