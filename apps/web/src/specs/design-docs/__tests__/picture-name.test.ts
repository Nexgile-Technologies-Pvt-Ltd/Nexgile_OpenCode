/** The name of a saved diagram comes from the title of the tab, and no sign that only holds a name in its place goes into it. */
import { expect, test } from 'bun:test'
import { pictureName } from '../picture-name'

test('the first part of the title names the picture, without the number of what is unread and without signs that nobody sees', () => {
  expect(pictureName(null, '(3) Saved basket · Shop · Nexgile Code')).toBe('saved-basket-diagram.png')
  const held = pictureName(null, '\u2068سلة محفوظة\u2069 · \u2068متجر\u2069 · Nexgile Code')
  expect(held).toBe(pictureName(null, 'سلة محفوظة · متجر · Nexgile Code'))
  expect(held).not.toMatch(/[\u200e\u2068\u2069]/)
})
