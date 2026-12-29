/** What Stripe is asked, and answers that its made-up copy never gives: an intent with several cards that were tried, and one that nobody has paid. */
import { describe, expect, test } from 'bun:test'
import { BadInput } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import type { FunctionParts } from '../index.ts'
import { RUN } from '../stripe.ts'
import { type Answers, answering } from './answering.ts'

const AT = '2027-03-31T09:00:00Z'
const MADE = Date.parse('2027-03-30T10:00:00Z') / 1_000
const parts = (input: JsonObject, answers: Answers = {}, run: FunctionParts['run'] = {}) => answering(input, answers, { at: AT, run: { uuid: '3f2504e0-4f89-51d3-9a0c-0305e82c3301', ...run } })
const list = (...data: JsonObject[]): Json => ({ object: 'list', data, has_more: false })
const charge = (more: JsonObject = {}): JsonObject => ({ id: 'ch_1', amount: 5_000, amount_captured: 5_000, amount_refunded: 0, currency: 'eur', status: 'succeeded', created: MADE, metadata: {}, payment_intent: 'pi_1', receipt_url: 'https://pay.example.test/one', ...more })
const CUSTOMER = { id: 'cus_1', name: 'Acme', email: 'office@acme.test', phone: null, description: null, address: { line1: 'Street 1', city: 'Cologne' }, metadata: { shop: '7' }, currency: 'eur', balance: 0, created: MADE }

describe('a payment', () => {
  test('that took several cards is the one that worked, else the last one, and without any there is none', async () => {
    const [refused, worked, older] = [charge({ id: 'ch_3', status: 'failed', amount_captured: 0 }), charge({ id: 'ch_2' }), charge({ id: 'ch_1', status: 'failed', amount_captured: 0 })]
    const mine = parts({ payment: 'pi_1' }, { '/charges': list(refused, worked, older) })
    expect(await RUN['read-payment']!(mine)).toMatchObject({ payment: 'ch_2', state: 'done', left: '50.00' })
    expect(mine.asked[0]!.query).toMatchObject({ payment_intent: 'pi_1' })
    expect(await RUN['read-payment']!(parts({ payment: 'pi_1' }, { '/charges': list(refused, older) }))).toMatchObject({ payment: 'ch_3', state: 'failed', left: '0.00' })
    await expect(RUN['read-payment']!(parts({ payment: 'pi_1' }, { '/charges': list() }))).rejects.toThrow(new BadInput('Nobody has paid pi_1 yet.'))
  })

  test('stays the same one when only the address of its receipt is new', async () => {
    const versionOf = async (more: JsonObject) => ((await RUN['read-payment']!(parts({ payment: 'ch_1' }, { '/charges/{payment}': charge(more) }))) as { version: string }).version
    const [before, other, refunded] = [await versionOf({}), await versionOf({ receipt_url: 'https://pay.example.test/two' }), await versionOf({ amount_refunded: 100 })]
    expect(other).toBe(before)
    expect(refunded).not.toBe(before)
  })
})

describe('a customer', () => {
  test('is not changed by nothing', async () => {
    for (const input of [{ customer: 'cus_1' }, { customer: 'cus_1', fields: [] }] as JsonObject[]) {
      const mine = parts(input)
      await expect(RUN['change-customer']!(mine)).rejects.toThrow(new BadInput('Say what is to be changed.'))
      expect(mine.asked).toEqual([])
    }
  })

  test('is changed when all that somebody wrote stands there, and not when a part of it does', async () => {
    const found = async (input: JsonObject) => ((await RUN['customer-changed']!(parts({ customer: 'cus_1', ...input }, { '/customers/{customer}': CUSTOMER }))) as { found: unknown[] }).found
    for (const input of [{ name: 'Acme' }, { name: 'Acme', street: 'Street 1', phone: null, about: null }, { fields: [{ name: 'shop', value: '7' }] }] as JsonObject[]) expect(await found(input)).toEqual([{ customer: 'cus_1' }])
    for (const input of [{ name: 'Acme Ltd' }, { name: 'Acme', city: 'Bonn' }, { name: 'Acme', mail: null }, { name: 'Acme', fields: [{ name: 'shop', value: '8' }] }] as JsonObject[]) expect(await found(input)).toEqual([])
  })
})

test('what is new is asked for from the last question until this one, so nothing starts twice at the seam', async () => {
  const mine = parts({}, { '/events': list({ id: 'evt_1', created: MADE, data: { object: charge() } }) }, { since: '2027-03-30T09:00:00Z', until: '2027-03-30T10:00:01Z' })
  expect(await RUN['payments-received']!(mine)).toMatchObject({ entries: [{ payment: 'ch_1', at: '2027-03-30T10:00:00Z' }] })
  expect(mine.asked[0]!.query).toMatchObject({ 'created[gte]': MADE - 3_600, 'created[lt]': MADE + 1 })
})
