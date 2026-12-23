/** The words a Word or PDF file carries that depend on who did something. */
import { expect, test } from 'bun:test'
import { approverWord, translator } from '../words.ts'

const t = translator()

test('who approved: a guest says so with their domain, also when the account is gone; a member keeps the plain name', () => {
  expect(approverWord({ userId: 'u', displayName: 'Ann' }, t)).toBe('Ann')
  expect(approverWord({ userId: null, displayName: null }, t)).toBe('Deleted user')
  expect(approverWord({ userId: 'u', displayName: null }, t)).toBe('Someone')
  expect(approverWord({ userId: 'u', displayName: 'Mara Klein', guest: { domain: 'client.example' } }, t)).toBe('Mara Klein (guest, client.example)')
  expect(approverWord({ userId: null, displayName: 'Mara Klein', guest: { domain: 'client.example' } }, t)).toBe('Mara Klein (guest, client.example)')
  // SGN-8: a deputy, with whom they stood in for
  expect(approverWord({ userId: 'u', displayName: 'Dana', standingInFor: { userId: 'k', displayName: 'Kim' } }, t)).toBe('Dana for Kim')
  expect(approverWord({ userId: null, displayName: null, standingInFor: { userId: null, displayName: null } }, t)).toBe('Deleted user for Someone')
})
