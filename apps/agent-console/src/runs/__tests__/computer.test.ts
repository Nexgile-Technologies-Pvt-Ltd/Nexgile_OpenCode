/** Where the browser of a step runs, as the page about a computer says it. */
import type { RunEvent } from '@nexgile/agent-runtime/contracts'
import { KNOWN_OUTSIDE_PLACES } from '@nexgile/agent-spec/content-rules'
import { expect, test } from 'bun:test'
import { actWords, placeOfBrowser } from '../computer.ts'
import { PLACE_NAMES, placeName } from '../places.ts'
import { started, views, wordsFor } from './made-up.ts'

const opened = (step: string, times: number, place?: string): RunEvent => ({ type: 'computer.opened', v: 1, step, times, sites: ['portal.example.test'], never: [], forms: [], ms: 1200, ...(place && { place }) })

test('the last browser of the step counts: one that moved home again is at home', () => {
  expect(placeOfBrowser(views([]), 'book')).toBeNull()
  expect(placeOfBrowser(views([opened('book', 1)]), 'book')).toBeNull()
  expect(placeOfBrowser(views([opened('book', 1), opened('book', 2, 'browserbase'), opened('read', 1)]), 'book')).toBe('browserbase')
  expect(placeOfBrowser(views([opened('book', 1, 'browserbase'), opened('book', 2)]), 'book')).toBeNull()
})

test('each place that a Runtime knows has its name here, and one that comes later is said as the record has it', () => {
  expect(PLACE_NAMES).toEqual(KNOWN_OUTSIDE_PLACES)
  expect(placeName('a-later-one')).toBe('a-later-one')
})

test('what an agent presses has its name from a page of somebody else: a sign in it that nobody sees is written out', () => {
  const words = wordsFor('en', views([started]))
  expect(actWords('press', 'Order\u202e now', null, words)).toBe('Press “Order[U+202E] now”')
  expect(actWords('key', null, 'Tab', words)).toBe('Press the key “Tab”')
})
