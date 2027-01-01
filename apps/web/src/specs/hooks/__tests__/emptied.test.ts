import { expect, test } from 'bun:test'
import { emptied } from '../emptied'

test('a field is emptied when what was sent from it is stored, and keeps what somebody has typed on meanwhile', () => {
  expect(emptied('Mobile')('Mobile')).toBe('')
  expect(emptied('Mobile')('Mobile, web')).toBe('Mobile, web')
  expect(emptied('Mobile')('')).toBe('')
})
