import { describe, expect, test } from 'bun:test'
import { textToSave } from '../TextSave'

describe('a field that saves when it is left', () => {
  test('sends the text once, without the spaces around it', () => {
    expect(textToSave(' New title ', 'Title', null, true)).toBe('New title')
    expect(textToSave('New title', 'Title', 'New title', true)).toBeUndefined()
    expect(textToSave(' Title ', 'Title', null, true)).toBeUndefined()
  })

  test('a title that was emptied goes back to its text; a field that may be empty is emptied', () => {
    expect(textToSave('  ', 'Title', null, true)).toBeNull()
    expect(textToSave('', 'SHOP-3', null, false)).toBe('')
    expect(textToSave('', '', null, false)).toBeUndefined()
  })
})
