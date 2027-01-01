import { describe, expect, test } from 'bun:test'
import { literalMarkdown, visibleText } from '@nexgile/spec-model/outside-text'
import { plainText } from '../content.ts'

describe('what is sent', () => {
  let seed = 11
  const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n
  const parts = [...'\\`*_{}[]()#+-.!<>|~$^=&;:/"\'@1 a\n', '\n\n', 'https://a.test/x', '<!--', '-->', '```', '~~~', '![', '](', '&amp;', 'word', '2.', '- ', '> ', '# ', '\\\n', 'ü', '請', '\u{1F600}', 'www.a.test', 'a@b.test', '[ ] ', 'R1: ', '**', '| a | b |\n|---|---|\n']
  test('5,000 made-up texts are words and ends of lines for the writers, and nothing else', () => {
    const wrong: unknown[] = []
    for (let i = 0; i < 5_000; i++) {
      const text = visibleText(Array.from({ length: 1 + next(14) }, () => parts[next(parts.length)]).join(''))
      if (text && plainText(literalMarkdown(text)) !== text) wrong.push({ text, md: literalMarkdown(text), sent: plainText(literalMarkdown(text)) })
    }
    expect(wrong.slice(0, 10)).toEqual([])
    expect(wrong.length).toBe(0)
  })
})

describe('plainText', () => {
  test.each(['a **b**', '# a', '- a\n- b', '| a |\n|---|\n| b |', '[a](https://a.test)', '`x`', '> a', '![a](https://a.test/p.png)'])('a text with a form is none: %s', (markdown) => {
    expect(plainText(markdown)).toBeNull()
  })
  test('an address and the ends of lines are plain', () => {
    expect(plainText('See https://a.test/x.\\\nNext\n\nLast')).toBe('See https://a.test/x.\nNext\n\nLast')
  })
})
