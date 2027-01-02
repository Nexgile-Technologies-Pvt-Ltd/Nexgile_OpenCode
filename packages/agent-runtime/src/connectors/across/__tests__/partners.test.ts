/** What an agent is told of rows that found no partner in another source (#2461). That they are counted rightly, `data-across` tests, and `gateway/__tests__/across.integration.ts` with real systems. */
import { describe, expect, test } from 'bun:test'
import type { PartnersFound as Counted } from '@nexgile/data-across/run'
import { foundOf, noNumberOf, notesOf } from '../partners.ts'

const ORDER = { connection: 'warehouse', object: 'order', title: 'Orders' }
const CUSTOMER = { connection: 'crm', object: 'customer', title: 'Customers' }
const PARCEL = { connection: 'freight', object: 'parcel', title: 'Parcels' }
const PAIR = { kind: 'lost', of: ORDER, partner: CUSTOMER, link: 'order-customer', missing: { beside: 2, no_number: 20 } } as const
const counted = (rows: number, without: number, more: object = {}): Counted => {
  const share = (100 * without) / rows
  return { ...PAIR, rows, without, keys: without, share, level: share === 0 ? 'none' : share > 20 ? 'no_number' : share > 2 ? 'beside' : 'below', ...more } as Counted
}
const not = (notCounted: string, more: object = {}): Counted => ({ ...PAIR, notCounted, ...more }) as Counted
const said = (...all: Counted[]): string[] => notesOf(foundOf(all))

describe('one sentence for each two things that belong together', () => {
  test('says how many of how many, and what became of them', () => {
    expect(said(counted(8_200, 190))).toEqual(['190 of 8,200 rows of "Orders" in the connection "warehouse" (2.3 %) have no "Customers" in the connection "crm", so they are not in this answer. Say this right beside the number.'])
    expect(said(counted(8_200, 1, { kind: 'empty' }))).toEqual(['1 of 8,200 rows of "Orders" in the connection "warehouse" (< 0.1 %) has no "Customers" in the connection "crm", so what comes from there is empty for it.'])
    expect(said(counted(8_200, 0))).toEqual([])
    expect(said()).toEqual([])
  })
  test('never says 0 % where one is missing, nor 100 % where one is there', () => {
    const share = (rows: number, without: number): string => /\((.*?)\)/.exec(said(counted(rows, without, { level: 'beside' }))[0]!)![1]!
    expect([share(100_000, 1), share(1_000, 1), share(1_000, 99), share(1_000, 101), share(1_000, 996), share(7, 7)]).toEqual(['< 0.1 %', '0.1 %', '9.9 %', '10 %', '> 99 %', '100 %'])
  })
  test('says for how many different keys nobody was found, when they are fewer than the rows', () => {
    expect(said(counted(1_000, 10, { keys: 3 }))[0]).toEndWith('They ask for 3 that are not there.')
    expect(said(counted(1_000, 10, { keys: 1 }))[0]).toEndWith('They ask for 1 that is not there.')
    // none of them has a key
    expect(said(counted(1_000, 10, { keys: 0 }))[0]).toEndWith('so they are not in this answer.')
  })
  test('is one sentence for all that nobody counted for the same reason', () => {
    const all = said(not('rights'), not('rights', { partner: PARCEL, link: undefined }), not('too_large', { of: PARCEL }))
    expect(all).toEqual([
      'Nobody counted how many rows of "Orders" in the connection "warehouse" have no "Customers" in the connection "crm" and how many rows of "Orders" in the connection "warehouse" have no "Parcels" in the connection "freight", because the person who asks may see only some rows there. They would not be in this answer, or stand in it without what comes from there.',
      'Nobody counted how many rows of "Parcels" in the connection "freight" have no "Customers" in the connection "crm", because too much would be read for that alone. They would not be in this answer, or stand in it without what comes from there.',
    ])
  })
})

describe('of several sums that look for the same partners', () => {
  test('the one that says the most stays, in whatever order they come, and the worst stands first', () => {
    const all = [counted(100, 0), counted(50, 1), not('failed'), counted(40, 2), counted(900, 10, { partner: PARCEL, link: 'order-parcel' })]
    for (const order of [all, all.toReversed()]) expect(foundOf(order).map(({ partner, rows, level }) => [partner.object, rows, level])).toEqual([['customer', 40, 'beside'], ['parcel', 900, 'below']])
    // one that could not be counted is more than one in which nothing was missing
    expect(foundOf([counted(100, 0), not('failed')])).toMatchObject([{ level: 'not_counted', why: 'failed', rows: null, without: null, keys: null, share: null }])
  })
  test('two links between the same two objects are two lines of the record and one sentence', () => {
    const found = foundOf([counted(100, 1), counted(100, 5, { link: 'order-payer' })])
    expect(found.map(({ link }) => link)).toEqual(['order-payer', 'order-customer'])
    expect(notesOf(found)).toHaveLength(1)
    expect(notesOf(found)[0]).toStartWith('5 of 100 rows')
  })
})

describe('too many for a number', () => {
  const why = (...all: Counted[]): string | null => noNumberOf(foundOf(all), all)
  test('are said with what the map allows, and with what has an answer', () => {
    expect(why(counted(1_200, 300))).toBe('Only 900 of 1,200 rows of "Orders" in the connection "warehouse" have a "Customers" in the connection "crm". 25 % would be missing, and the map allows 20 % at most, so there is no number: it would look right and be wrong. '
      + 'What has an answer is the same about "Orders" alone, without anything of "Customers", or a list of the rows of "Orders" that have no "Customers". Say this, and do not work the number out in another way. Whoever looks after the map can correct the link between the two, or allow more.')
    expect(why(counted(5, 5))).toStartWith('None of 5 rows of "Orders" in the connection "warehouse" has a ')
    expect(why(counted(5, 4))).toStartWith('Only 1 of 5 rows of "Orders" in the connection "warehouse" has a ')
  })
  test('say whose of the two is meant where both systems call them the same', () => {
    expect(why(counted(1_200, 300, { of: { connection: 'crm', object: 'account', title: 'Customer' }, partner: { connection: 'support', object: 'client', title: 'Customer' } })))
      .toContain('What has an answer is the same about "Customer" in the connection "crm" alone, without anything of "Customer" in the connection "support", or a list of the rows of "Customer" in the connection "crm" that have no "Customer" in the connection "support".')
  })
  test('are said with as many digits as show that it is more', () => {
    const share = (rows: number, without: number): string => /"\. (.*?) would/.exec(why(counted(rows, without))!)![1]!
    expect([share(1_200, 241), share(10_000, 2_001), share(100_000, 20_001), share(1_000, 999)]).toEqual(['20.1 %', '20.01 %', '20.001 %', '> 99 %'])
  })
  test('with the border of the link that they go over', () => {
    expect(why(counted(100, 30, { missing: { beside: 2, no_number: 5 } }), counted(100, 90, { partner: PARCEL, link: 'order-parcel', missing: { beside: 10, no_number: 80 } }))).toContain('90 % would be missing, and the map allows 80 % at most')
  })
  test('nothing is refused without them', () => expect([why(), why(counted(100, 20)), why(not('rights')), why(counted(100, 60, { kind: 'empty', level: 'beside' }))]).toEqual([null, null, null, null]))
})
