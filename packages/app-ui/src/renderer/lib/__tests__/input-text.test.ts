import { describe, expect, it } from 'bun:test'
import { appendRestoredInput, coerceInputText, holdsOnlyRestored, restoresIntoThisBox } from '../input-text'

describe('coerceInputText', () => {
  it('preserves plain strings', () => {
    expect(coerceInputText('hello')).toBe('hello')
  })

  it('treats nullish values as empty text', () => {
    expect(coerceInputText(undefined)).toBe('')
    expect(coerceInputText(null)).toBe('')
  })

  it('extracts text from draft-like objects', () => {
    expect(coerceInputText({ text: 'draft text', attachments: [] })).toBe('draft text')
  })

  it('drops malformed object values instead of returning [object Object]', () => {
    expect(coerceInputText({ text: { nested: true } })).toBe('')
    expect(coerceInputText({ value: 'not a supported shape' })).toBe('')
  })

  it('stringifies primitive scalar values', () => {
    expect(coerceInputText(42)).toBe('42')
    expect(coerceInputText(false)).toBe('false')
  })
})

describe('appendRestoredInput', () => {
  it('returns the restored text when there is no existing draft', () => {
    expect(appendRestoredInput('', 'hello')).toBe('hello')
    expect(appendRestoredInput(undefined, 'hello')).toBe('hello')
  })

  it('appends restored text below an existing draft with a blank line', () => {
    expect(appendRestoredInput('draft', 'restored')).toBe('draft\n\nrestored')
  })

  it('returns the existing draft unchanged when there is nothing to restore', () => {
    expect(appendRestoredInput('draft', '')).toBe('draft')
    expect(appendRestoredInput('draft', undefined)).toBe('draft')
  })

  it('returns empty string when both sides are empty', () => {
    expect(appendRestoredInput('', '')).toBe('')
    expect(appendRestoredInput(undefined, undefined)).toBe('')
  })

  it('coerces malformed (non-string) persisted draft values defensively', () => {
    expect(appendRestoredInput({ text: 'draft' } as unknown as string, 'msg')).toBe('draft\n\nmsg')
  })
})

describe('holdsOnlyRestored', () => {
  it('is true for the restored prompt alone, whatever the space around it', () => {
    expect(holdsOnlyRestored('Now make it three\n', 'Now make it three')).toBe(true)
  })

  it('is false once the person wrote in it, and for an empty box', () => {
    expect(holdsOnlyRestored('Now make it three, please', 'Now make it three')).toBe(false)
    expect(holdsOnlyRestored('', 'Now make it three')).toBe(false)
    expect(holdsOnlyRestored(undefined, '')).toBe(false)
  })
})

describe('restoresIntoThisBox', () => {
  it('leaves a colleague\'s text out of this box, and takes one\'s own', () => {
    expect(restoresIntoThisBox('member-a', 'member-b')).toBe(false)
    expect(restoresIntoThisBox('member-a', 'member-a')).toBe(true)
  })

  it('takes any text where one person uses the app', () => {
    expect(restoresIntoThisBox(undefined, undefined)).toBe(true)
  })
})
