/** The card about the person's company in a personal space: when it says something, and when one that was put away comes back. */
import { expect, test } from 'bun:test'
import type { Company, CompanyOrg } from '@nexgile/platform-client'
import { cardOf } from '../CompanyCard'

const org = (seatFree: boolean) => ({ orgId: 'o1', seatFree }) as CompanyOrg
const company = (more: Partial<Company>): Company => ({ domain: 'acme.test', suggestedName: 'Acme', isHere: true, ask: null, mayStart: true, organisations: [], ...more })
const at = '2026-12-01T09:00:00.000Z'

test('nothing is said while nothing is known, for a private address and for a company that is not here', () => {
  expect([cardOf(null), cardOf(company({ domain: null, isHere: false })), cardOf(company({ isHere: false }))]).toEqual([null, null, null])
})

test('each step has its own card, so one that was put away comes back when something changed', () => {
  const cards = [
    cardOf(company({ ask: { state: 'open' } })),
    cardOf(company({ ask: { state: 'waiting', at } })),
    cardOf(company({ ask: { state: 'declined', at, from: at } })),
    cardOf(company({ organisations: [org(true)] })),
  ]
  expect(cards).toEqual(['open:acme.test', `waiting:${at}`, `declined:${at}`, 'join:o1'])
  // no free seat: asking is what there is
  expect(cardOf(company({ ask: { state: 'open' }, organisations: [org(false)] }))).toBe('open:acme.test')
})
