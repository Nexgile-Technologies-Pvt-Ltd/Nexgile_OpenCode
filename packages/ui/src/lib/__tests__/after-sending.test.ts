import { describe, expect, test } from 'bun:test'
import { writtenSince } from '../after-sending'

describe('what stands in a box once its text was sent', () => {
  test('nothing when nobody wrote on, and what was written behind it', () => {
    expect(writtenSince('Why 30 days?', 'Why 30 days?')).toBe('')
    expect(writtenSince('Why 30 days?', 'Why 30 days?One more thing')).toBe('One more thing')
    expect(writtenSince('Why 30 days?', 'Why 30 days?\nOne more thing')).toBe('\nOne more thing')
  })

  test('all of it when the text was changed before its end: no word is thrown away', () => {
    expect(writtenSince('Why 30 days?', 'Why 14 days?')).toBe('Why 14 days?')
    expect(writtenSince('Why 30 days?', 'Why 30')).toBe('Why 30')
    expect(writtenSince('Why 30 days?', '')).toBe('')
  })
})
