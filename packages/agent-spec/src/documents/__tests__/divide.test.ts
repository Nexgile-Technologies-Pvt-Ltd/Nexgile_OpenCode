import { describe, expect, test } from 'bun:test'
import { divide } from '../index.ts'

const MOST = { characters: 40, bytes: 60 }
const together = (text: string, most = MOST) => {
  const parts = divide(text, most)
  expect(parts.join('')).toBe(text)
  for (const part of parts) {
    expect([...part].length).toBeLessThanOrEqual(most.characters)
    expect(new TextEncoder().encode(part).length).toBeLessThanOrEqual(most.bytes)
  }
  return parts
}

describe('a text that is too long', () => {
  test('is cut before a heading', () => {
    expect(together('# One\n\nA first text.\n\n# Two\n\nA second text.\n')).toEqual(['# One\n\nA first text.\n\n', '# Two\n\nA second text.\n'])
  })
  test('is not cut at a "#" in code', () => {
    const [first] = together('```\n# a comment\ncode\n```\n\nText below it, and more.\n')
    expect(first).toStartWith('```\n# a comment\ncode\n```')
  })
  test('a chapter that is too long is cut at an empty line, a line end or a space', () => {
    expect(together('A sentence of thirty letters!!\n\nAnother one of these.\n')).toEqual(['A sentence of thirty letters!!\n\n', 'Another one of these.\n'])
    expect(together('A sentence of thirty letters!!\nAnother one of these.\n')).toEqual(['A sentence of thirty letters!!\n', 'Another one of these.\n'])
    expect(together('word '.repeat(20)).every((part) => part.endsWith(' '))).toBe(true)
  })
  test('without a space it is cut between two signs, by its bytes too', () => {
    together('a'.repeat(95))
    together('送'.repeat(95))
    together('👍'.repeat(95))
    together(`${'é'.repeat(50)}${'👩‍👩‍👧'.repeat(10)}`)
  })
  test('what fits stays whole', () => expect([divide('# A\n\nb', MOST), divide('', MOST)]).toEqual([['# A\n\nb'], ['']]))
  test('any text comes together again', () => {
    let seed = 7
    const next = (most: number) => (seed = (seed * 48_271) % 2_147_483_647) % most
    const pieces = ['# Head\n', '\n\n', 'word ', '```\n', '送', '👍', 'x'.repeat(50), '\n', '## b\n', '\r\n', '\t']
    for (let round = 0; round < 500; round++) together(Array.from({ length: next(40) }, () => pieces[next(pieces.length)]!).join(''))
  })
})

test('two million characters take less than a second', () => {
  const text = Array.from({ length: 4_000 }, (_, i) => `## Chapter ${i}\n\n${'A sentence about it. '.repeat(24)}\n\n`).join('')
  const began = performance.now()
  expect(divide(text).length).toBe(Math.ceil(text.length / 900_000))
  expect(performance.now() - began).toBeLessThan(1_000)
})
