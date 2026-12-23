/** RUL-1: comparing quoted code with a file, and finding it again. */
import { describe, expect, test } from 'bun:test'
import { checkCode, CODE_EVIDENCE_MAX_CHARS, codeLinesOf, findCode, withoutLineNumbers } from '../code-evidence.ts'

const FILE = codeLinesOf(`export const REFUND_LIMIT = 500

export function mayRefund(amount: number, user: User): boolean {
  if (amount > REFUND_LIMIT) {
    return user.role === 'manager'
  }
  return true
}

export function mayCredit(amount: number, user: User): boolean {
  if (amount > REFUND_LIMIT) {
    return user.role === 'manager'
  }
  return false
}
`)

describe('the lines hold the words', () => {
  test('all of them, a part, and with other spaces and line breaks', () => {
    expect(checkCode(FILE, { from: 4, to: 6 }, "  if (amount > REFUND_LIMIT) {\n    return user.role === 'manager'\n  }")).toEqual({ ok: true, text: "  if (amount > REFUND_LIMIT) {\n    return user.role === 'manager'\n  }" })
    expect(checkCode(FILE, { from: 4, to: 6 }, "if(amount>REFUND_LIMIT){return user.role==='manager'}").ok).toBe(true)
    expect(checkCode(FILE, { from: 4, to: 6 }, "user.role === 'manager'").ok).toBe(true)
    expect(checkCode(FILE, { from: 1, to: 1 }, null)).toEqual({ ok: true, text: 'export const REFUND_LIMIT = 500' })
  })
  test('with the line numbers a tool put before them, and only when every line has one', () => {
    expect(checkCode(FILE, { from: 4, to: 5 }, "4|  if (amount > REFUND_LIMIT) {\n5|    return user.role === 'manager'").ok).toBe(true)
    expect(checkCode(FILE, { from: 4, to: 5 }, "     4\t  if (amount > REFUND_LIMIT) {\n     5\t    return user.role === 'manager'").ok).toBe(true)
    expect(withoutLineNumbers('case 1: a\ncase 2: b')).toBe('case 1: a\ncase 2: b')
    expect(withoutLineNumbers('1: a\n3: b')).toBe('1: a\n3: b')
  })
  test('wrong lines are refused with where the words are, every place of them', () => {
    expect(checkCode(FILE, { from: 1, to: 2 }, "return user.role === 'manager'")).toEqual({ ok: false, problem: 'lines_wrong', places: [{ from: 5, to: 5 }, { from: 12, to: 12 }], lines: 15 })
    expect(checkCode(FILE, { from: 40, to: 41 }, 'REFUND_LIMIT = 500')).toMatchObject({ problem: 'lines_wrong', places: [{ from: 1, to: 1 }] })
  })
  test('code nobody wrote, another number and other capitals are refused', () => {
    expect(checkCode(FILE, { from: 1, to: 1 }, 'REFUND_LIMIT = 5000')).toMatchObject({ ok: false, problem: 'quote_not_found', places: [] })
    expect(checkCode(FILE, { from: 1, to: 1 }, 'refund_limit = 500')).toMatchObject({ problem: 'quote_not_found' })
    expect(checkCode(FILE, { from: 14, to: 99 }, null)).toMatchObject({ problem: 'too_many_lines' })
    expect(checkCode(FILE, { from: 14, to: 16 }, 'nothing like it')).toMatchObject({ problem: 'lines_outside', lines: 15 })
    expect(checkCode(FILE, { from: 5, to: 4 }, null)).toMatchObject({ problem: 'lines_outside' })
  })
  test('a bracket proves nothing; a short line quoted whole does', () => {
    expect(checkCode(FILE, { from: 4, to: 6 }, '}')).toMatchObject({ problem: 'quote_too_short' })
    expect(checkCode(FILE, { from: 6, to: 6 }, '}')).toMatchObject({ problem: 'quote_too_short' })
    expect(checkCode(FILE, { from: 2, to: 2 }, null)).toMatchObject({ problem: 'quote_too_short' })
    expect(checkCode(['x=10'], { from: 1, to: 1 }, 'x = 10').ok).toBe(true)
    expect(checkCode(FILE, { from: 1, to: 1 }, '   ')).toMatchObject({ problem: 'quote_too_short' })
  })
  test('lines that are too long to keep', () => {
    expect(checkCode(['x'.repeat(CODE_EVIDENCE_MAX_CHARS + 1)], { from: 1, to: 1 }, 'xxxxxxxxxx')).toMatchObject({ problem: 'too_long' })
  })
})

test('the lines of a file: every kind of line break, a byte order mark, an empty file', () => {
  expect(codeLinesOf('\ufeffa\r\nb\rc\n')).toEqual(['a', 'b', 'c'])
  expect(codeLinesOf('a\n\n')).toEqual(['a', ''])
  expect(codeLinesOf('')).toEqual([])
  expect(checkCode([], { from: 1, to: 1 }, 'anything')).toMatchObject({ problem: 'lines_outside', lines: 0 })
})

test('finding words again: moved, formatted anew, over several lines, twice', () => {
  const moved = codeLinesOf("// new\nif (\n  amount > REFUND_LIMIT\n) {\n  return user.role === 'manager'\n}\n")
  expect(findCode(moved, "  if (amount > REFUND_LIMIT) {\n    return user.role === 'manager'\n  }")).toEqual([{ from: 2, to: 6 }])
  expect(findCode(FILE, 'if (amount > REFUND_LIMIT) {')).toEqual([{ from: 4, to: 4 }, { from: 11, to: 11 }])
  expect(findCode(Array(50).fill('same line'), 'same line')).toHaveLength(5)
  expect(findCode(FILE, '')).toEqual([])
})
