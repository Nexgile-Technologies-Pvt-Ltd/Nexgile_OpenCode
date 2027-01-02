import { describe, expect, it } from 'bun:test'
import { pickSaved, sameSaved } from './same-saved'

describe('sameSaved: what a person began from, and what is stored now', () => {
  it('nothing, an empty text and an empty list are the same', () => {
    expect(sameSaved(undefined, '')).toBe(true)
    expect(sameSaved(null, [])).toBe(true)
    expect(sameSaved({}, undefined)).toBe(true)
    expect(sameSaved({ a: '', b: null }, { c: [] })).toBe(true)
    expect(sameSaved({ variables: [{ name: 'A', value: '' }] }, { variables: [{ name: 'A' }], basePort: undefined })).toBe(true)
  })

  it('zero and false are something', () => {
    expect(sameSaved({ enabled: false }, {})).toBe(false)
    expect(sameSaved(0, undefined)).toBe(false)
    expect(sameSaved(false, '')).toBe(false)
  })

  it('another word, order, length or field is another thing', () => {
    expect(sameSaved('a', 'a ')).toBe(false)
    expect(sameSaved(['a', 'b'], ['b', 'a'])).toBe(false)
    expect(sameSaved(['a'], ['a', 'b'])).toBe(false)
    expect(sameSaved(['a'], { 0: 'a' })).toBe(false)
    expect(sameSaved({ a: 1 }, { a: 1, b: 2 })).toBe(false)
    expect(sameSaved('1', 1)).toBe(false)
  })

  it('the order of fields does not matter', () => {
    expect(sameSaved({ a: 1, b: { c: [1], d: 2 } }, { b: { d: 2, c: [1] }, a: 1 })).toBe(true)
  })

  it('pickSaved takes only the fields that were named', () => {
    expect(pickSaved({ details: 'x', name: 'n' }, ['details'])).toEqual({ details: 'x' })
    expect(pickSaved(undefined, ['details'])).toEqual({ details: undefined })
  })
})
