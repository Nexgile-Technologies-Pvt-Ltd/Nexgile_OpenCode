import { expect, test } from 'bun:test'
import type { Health } from '../findings.ts'
import { isAtIt, lookText, undecidedText } from '../health.ts'

const NOW = Date.parse('2027-01-05T10:00:00Z')
const at = (minutes: number): string => new Date(NOW + minutes * 60_000).toISOString()
const HEALTH: Health = {
  open: { same: 0, against: 0, old: 0, no_source: 0, left: 0 }, undecided: 0, lookedAt: at(-600), why: null, isLooking: false, restsUntil: null, isStopped: false, nextAt: at(900), rules: { at: '02:00', days: 180, usd: 0.5 }, timeZone: 'Asia/Tokyo',
}
/** The names of the texts, with what stands in them. */
const texts = { language: 'en', t: (key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key) } as unknown as Parameters<typeof lookText>[0]
const says = (over: Partial<Health>): string => lookText(texts, { ...HEALTH, ...over }, NOW).replace('memoryRepair.look.', '')

test('what the page says about the look: when it was, that it is under way, and what it waits for', () => {
  expect(says({})).toBe('last {"at":"5 January 2027 at 09:00"}')
  expect(says({ lookedAt: null })).toBe('first {"at":"6 January 2027 at 10:00"}')
  expect(says({ lookedAt: null, nextAt: null })).toBe('nightly')
  expect(says({ nextAt: at(0) })).toBe('soon')
  expect(says({ isLooking: true })).toBe('now')
  // by the clock of the area
  expect(says({ isLooking: true, restsUntil: at(16) })).toBe('rests {"time":"19:16"}')
  expect(says({ rules: null, isLooking: true, isStopped: true })).toBe('off')
  for (const over of [{ isLooking: true }, { nextAt: at(0) }, { isLooking: true, restsUntil: at(16) }]) expect(says({ ...over, isStopped: true })).toBe('stopped')
  // nothing waits before the night
  expect(says({ isStopped: true })).toStartWith('last')
})

test('nobody presses while somebody looks or is about to, and whoever does not wait until the model is asked again may', () => {
  const is = (over: Partial<Health>): boolean => isAtIt({ ...HEALTH, ...over }, NOW)
  expect([is({}), is({ isLooking: true }), is({ nextAt: at(0) }), is({ isLooking: true, restsUntil: at(4) }), is({ rules: null, isLooking: true })]).toEqual([false, true, true, false, false])
})

test('pairs of which nobody knows it yet: why, and no reason of the night before while the look is under way', () => {
  const why = (over: Partial<Health>): string | null => undecidedText(texts, { ...HEALTH, undecided: 3, ...over })
  expect(why({ undecided: 0 })).toBeNull()
  expect(why({ rules: null })).toBeNull()
  expect(why({ why: 'away' })).toEndWith(' memoryRepair.undecided.away')
  expect(why({})).toEndWith(' memoryRepair.undecided.next')
  expect(why({ why: 'no_money', rules: { ...HEALTH.rules!, usd: 0 } })).toEndWith(' memoryRepair.undecided.no_model_wanted')
  expect(why({ why: 'away', isLooking: true })).toBe('memoryRepair.undecided {"count":3}')
})
