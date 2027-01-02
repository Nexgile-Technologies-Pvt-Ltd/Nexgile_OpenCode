/** CLI-5: Enter on an entry opens it in every browser. What each browser sends was read in Chromium, Firefox 155 and WebKit on 2027-01-01. */
import { expect, test } from 'bun:test'
import { isByKey } from '../WorkCard.tsx'

const sent = (detail: number, pointerType?: string) => isByKey({ detail, nativeEvent: { detail, ...(pointerType === undefined ? {} : { pointerType }) } as unknown as MouseEvent })

test('Enter on a link is a key, also in Firefox, which counts it as one press', () => {
  expect(sent(0, '')).toBe(true)
  expect(sent(1, '')).toBe(true)
  // A browser whose press is no pointer event yet
  expect(sent(0)).toBe(true)
})

test('a press of a mouse, a finger or a pen is none', () => {
  for (const pointer of ['mouse', 'touch', 'pen']) for (const count of [1, 2]) expect(sent(count, pointer)).toBe(false)
  expect(sent(1)).toBe(false)
})
