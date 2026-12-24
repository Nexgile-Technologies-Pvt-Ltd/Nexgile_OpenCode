import { describe, expect, test } from 'bun:test'
import { jsonAsText } from '../json-as-text'

describe('a JSON file as text (#1181)', () => {
  const many = Array.from({ length: 20_000 }, (_, i) => ({ id: i, name: `Refund ${i}` }))

  test('a short one is a tree, unless a link points at a line', () => {
    expect(jsonAsText('{"a":1}')).toBeNull()
    expect(jsonAsText('{\n"a": 1\n}', 2)).toBe('{\n"a": 1\n}')
  })

  test('a long one is its text as it is, or written out when it is on one line', () => {
    const written = JSON.stringify(many, null, 4)
    expect(jsonAsText(written)).toBe(written)
    expect(jsonAsText(JSON.stringify(many))).toBe(JSON.stringify(many, null, 2))
  })

  test('a long one that is no JSON stays as it is', () => {
    const broken = `{"a": ${'1'.repeat(300_000)}`
    expect(jsonAsText(broken)).toBe(broken)
  })
})
