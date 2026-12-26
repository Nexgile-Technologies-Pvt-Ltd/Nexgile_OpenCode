import { describe, expect, test } from 'bun:test'
import { realLineBreaks, withRealLineBreaks } from '../line-breaks.ts'

describe('#1112: a line break that a model wrote as the two signs \\n', () => {
  test('is a line break where it can be nothing else', () => {
    expect(realLineBreaks('\\nIF the email fails THEN THE shop SHALL send it again')).toBe('\nIF the email fails THEN THE shop SHALL send it again')
    expect(realLineBreaks('\\n\\n### Requirement 5: Cancel\n\nText\\n\\n1. First\\n2. Second\\n- a\\n| a | b |\\n')).toBe('\n\n### Requirement 5: Cancel\n\nText\n\n1. First\n2. Second\n- a\n| a | b |\n')
    expect(realLineBreaks('One.\\r\\nÜber zwei.')).toBe('One.\nÜber zwei.')
  })

  test('stays in a path, in a sentence about it, behind a backslash and in code', () => {
    for (const text of ['Open C:\\new\\notes and /a\\nb', 'A line ends with \\n and not with \\r\\n.', 'Write \\\\nThe text', 'Split at `\\nA` or ``\\n- ``', '```js\nsay("\\nHello\\n\\nYou")\n```\ndone', 'It ends with \\n'])
      expect([text, realLineBreaks(text)]).toEqual([text, text])
    expect(realLineBreaks('Split at `\\nA`.\\nThen go on')).toBe('Split at `\\nA`.\nThen go on')
  })

  test('is read in the texts of a call, never in the words it quotes', () => {
    const call = { document: 'x', quote: { exact: 'a\\nB', text: 'c' }, text: 'a\\nB', items: [{ title: 'a\\nB', description: 'a\\nB' }], note: null, at: 1 }
    expect(withRealLineBreaks(call)).toEqual({ ...call, text: 'a\nB', items: [{ title: 'a\\nB', description: 'a\nB' }] })
    expect(withRealLineBreaks({})).toEqual({})
  })
})
