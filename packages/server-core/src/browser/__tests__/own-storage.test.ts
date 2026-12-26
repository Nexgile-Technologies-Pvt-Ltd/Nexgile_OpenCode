/** #1743: which chat sessions' browsers keep their cookies and storage to themselves. */
import { expect, test } from 'bun:test'
import { browserStorageIsSessions, keepBrowserStorageToSession } from '../own-storage'

test('a session keeps its browser\'s storage to itself from when it is named until it is not', () => {
  expect(browserStorageIsSessions('s1')).toBe(false)
  keepBrowserStorageToSession('s1', true)
  expect([browserStorageIsSessions('s1'), browserStorageIsSessions('s2')]).toEqual([true, false])
  keepBrowserStorageToSession('s1', false)
  expect(browserStorageIsSessions('s1')).toBe(false)
})
