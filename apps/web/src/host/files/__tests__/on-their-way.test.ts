/** The browser asks before a tab goes that still sends a file (`on-their-way.ts`). */
import { afterEach, expect, test } from 'bun:test'
import { leavePageKeeping, leavePageOnPurpose, resetPageLeaveForTests } from '@nexgile/app-ui/shared/page-leave'
import { sendsFile } from '../on-their-way'

const had = globalThis.window
afterEach(() => {
  globalThis.window = had
  resetPageLeaveForTests()
})

/** Whether the browser would ask now. */
function asks(tab: EventTarget): boolean {
  const leaving = new Event('beforeunload', { cancelable: true })
  tab.dispatchEvent(leaving)
  return leaving.defaultPrevented
}

test('it asks from the first file to the end of the last one, each counted once, and not when the app sends the page away itself', () => {
  const tab = new EventTarget()
  globalThis.window = tab as never
  expect(asks(tab)).toBe(false)
  const [one, other] = [sendsFile(), sendsFile()]
  expect(asks(tab)).toBe(true)
  one()
  one()
  expect(asks(tab)).toBe(true)
  other()
  expect(asks(tab)).toBe(false)
  const third = sendsFile()
  expect(asks(tab)).toBe(true)
  leavePageOnPurpose(() => {})
  expect(asks(tab)).toBe(false)
  third()
})

test('a page load that the app wants by itself waits until the file is there', async () => {
  const over = sendsFile()
  const went: string[] = []
  const goes = leavePageKeeping(() => went.push('gone'))
  await new Promise((resolve) => setTimeout(resolve, 5))
  expect(went).toEqual([])
  over()
  await goes
  expect(went).toEqual(['gone'])
})
