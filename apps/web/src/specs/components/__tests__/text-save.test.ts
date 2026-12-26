import { describe, expect, test } from 'bun:test'
import { textToSave } from '../TextSave'

describe('a field that saves when it is left', () => {
  test('sends the text without the spaces around it', () => {
    expect(textToSave(' New title ', 'Title', true)).toBe('New title')
    expect(textToSave(' Title ', 'Title', true)).toBeUndefined()
  })

  test('a title that was emptied goes back to its text; a field that may be empty is emptied', () => {
    expect(textToSave('  ', 'Title', true)).toBeNull()
    expect(textToSave('', 'SHOP-3', false)).toBe('')
    expect(textToSave('', '', false)).toBeUndefined()
  })
})
