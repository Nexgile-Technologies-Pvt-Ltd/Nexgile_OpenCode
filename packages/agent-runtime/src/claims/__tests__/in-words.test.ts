import { describe, expect, test } from 'bun:test'
import { claimsOf } from '@nexgile/agent-spec/claims'
import { unsourcedIn, withWords } from '../in-words.ts'

describe('the sentences without a source, in words', () => {
  const marked = (text: string, without: readonly number[]) => withWords(text, unsourcedIn(text, { sentences: claimsOf(text).map(({ start, end }, at) => ({ start, end, is: without.includes(at) ? 'none' : 'held' })) }), '(none)')

  test('stand behind the sentence, in a text, in a list and in a table', () => {
    expect(marked('It is paid. It comes soon. Yes it does.', [1])).toBe('It is paid. It comes soon. (none) Yes it does.')
    expect(marked('- It is paid.\n- It comes soon.\n', [0, 1])).toBe('- It is paid. (none)\n- It comes soon. (none)\n')
    expect(marked('| a thing | b thing |\n| --- | --- |\n| A lamp | is paid |\n', [0])).toBe('| a thing | b thing |\n| --- | --- |\n| A lamp | is paid (none) |\n')
  })

  test('also when nobody could be asked about it', () => expect(unsourcedIn('So it is.', { sentences: [{ start: 0, end: 9, is: 'unknown' }, { start: 0, end: 9, is: 'nothing' }] })).toEqual([9]))

  test('a text that nobody has looked at stays as it is', () => {
    for (const held of [null, undefined, { sentences: [] }]) expect(withWords('So it is.', unsourcedIn('So it is.', held), '(none)')).toBe('So it is.')
  })
})
