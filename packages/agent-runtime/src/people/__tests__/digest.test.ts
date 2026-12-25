import { describe, expect, test } from 'bun:test'
import { changedParts, digestOf, subjectDigests, SUBJECT_PARTS, wholeDigest, type ApprovalSubject, type Json, type SubjectPart } from '../index.ts'

const subject: ApprovalSubject = {
  actionId: 'book-refund',
  input: { invoiceId: 'INV-4711', amount: '500.00', lines: ['a', 'b'] },
  releaseDigest: 'a'.repeat(64),
  caseId: 'case-1',
  amount: { value: '500.00', currency: 'EUR' },
  seen: 'b'.repeat(64),
}

describe('the digest of a value', () => {
  test('the order of the keys does not matter, the order of a list does', () => {
    expect(digestOf({ b: 1, a: { d: 2, c: 3 } })).toBe(digestOf({ a: { c: 3, d: 2 }, b: 1 }))
    expect(digestOf([1, 2])).not.toBe(digestOf([2, 1]))
  })

  test('text and number, null and nothing, one text and two are different', () => {
    const values: Json[] = ['1', 1, null, 'null', [], {}, [null], { a: null }, '', ['ab'], ['a', 'b'], false, 0]
    expect(new Set(values.map(digestOf)).size).toBe(values.length)
  })

  test('a key such as __proto__ counts', () => {
    expect(digestOf(JSON.parse('{"__proto__":{"x":1}}') as Json)).not.toBe(digestOf({}))
  })

  test('what is not JSON is refused and not dropped', () => {
    for (const value of [{ a: undefined }, [Number.NaN], { when: new Date(0) }, { f: () => 1 }]) expect(() => digestOf(value as never)).toThrow(TypeError)
  })
})

describe('what an approval is bound to', () => {
  const approved = subjectDigests(subject)

  test('the same request fits, also when its input was read back with its keys in another order', () => {
    const again = subjectDigests({ ...subject, input: { lines: ['a', 'b'], amount: '500.00', invoiceId: 'INV-4711' } })
    expect(changedParts(approved, again)).toEqual([])
    expect(wholeDigest(again)).toBe(wholeDigest(approved))
  })

  const changes: Record<SubjectPart, Partial<ApprovalSubject>> = {
    action: { actionId: 'book-credit' },
    input: { input: { invoiceId: 'INV-4711', amount: '500.00', lines: ['a', 'b', 'c'] } },
    release: { releaseDigest: 'c'.repeat(64) },
    case: { caseId: 'case-2' },
    amount: { amount: { value: '500.01', currency: 'EUR' } },
    seen: { seen: null },
  }

  test.each([...SUBJECT_PARTS])('another %s does not fit, and the answer names this part only', part => {
    const now = subjectDigests({ ...subject, ...changes[part] })
    expect(changedParts(approved, now)).toEqual([part])
    expect(wholeDigest(now)).not.toBe(wholeDigest(approved))
  })

  test('the currency belongs to the amount, and 500.0 is not 500.00', () => {
    expect(changedParts(approved, subjectDigests({ ...subject, amount: { value: '500.00', currency: 'USD' } }))).toEqual(['amount'])
    expect(changedParts(approved, subjectDigests({ ...subject, amount: { value: '500.0', currency: 'EUR' } }))).toEqual(['amount'])
  })

  test('a value that moves from one part to another does not fit', () => {
    const one = subjectDigests({ ...subject, caseId: 'x', seen: null })
    const two = subjectDigests({ ...subject, caseId: null, seen: 'x' })
    expect(changedParts(one, two)).toEqual(['case', 'seen'])
    expect(one.case).not.toBe(two.seen)
  })
})
