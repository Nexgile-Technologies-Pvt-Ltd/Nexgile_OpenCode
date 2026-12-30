/** What a deal offers, against the made-up Salesforce: the price that stays, the one price book, and no product twice, also when an answer is lost. */
import { describe, expect, test } from 'bun:test'
import { wholeId } from '../../../../../../../infra/dev/fake-apps/salesforce/objects.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import { MINUTE, outputOf, salesforceWorld } from './salesforce-world.ts'

const world = salesforceWorld()
const make = async (kind: string, fields: JsonObject): Promise<string> => ((await world.apps.do('salesforce', 'make', { kind, fields })) as { id: string }).id
const change = (record: string, fields: JsonObject) => world.apps.do('salesforce', 'change', { record, fields })
const [USUAL, PARTNERS] = [wholeId('01s', 1), wholeId('01s', 2)]
const [PRINTER, SERVICE, DISPLAY, OLD] = [1, 2, 3, 4].map((at) => wholeId('01t', at)) as [string, string, string, string]
const deal = (): string => world.state().opportunities[0].Id
const dealNow = (id = deal()): any => world.state().opportunities.find((one: any) => one.Id === id)
const itemsOf = (id = deal()): any[] => world.state().items.filter((one: any) => one.OpportunityId === id)
const add = async (input: JsonObject): Promise<string> => (await world.done('add-line-item', { opportunity: deal(), quantity: '1', ...input })).item
const lost = (method: string, more: object = {}) => world.apps.fault({ fault: 'lost_answer', service: 'salesforce', method, ...more })

describe('price books and products', () => {
  test('are found with the price that holds for the deal, and without a price where a product has many', async () => {
    expect(await world.read('list-price-books')).toMatchObject([{ priceBook: USUAL, isStandard: true }, { priceBook: PARTNERS, name: 'Partners', isStandard: false }])
    const [plain] = await world.read('find-products', { words: 'x-17 print' })
    expect(plain).toMatchObject({ product: PRINTER, code: 'PX-17' })
    expect(plain).not.toHaveProperty('price')
    expect(await world.read('find-products', { code: 'PX-17', priceBook: PARTNERS })).toMatchObject([{ price: '960', currency: 'EUR', priceBook: PARTNERS, priceBookName: 'Partners' }])
    await add({ product: DISPLAY, priceBook: PARTNERS })
    // from now on the price book of the deal is the one that counts
    expect(await world.read('find-products', { code: 'PX-17', opportunity: deal() })).toMatchObject([{ price: '960', priceBook: PARTNERS }])
    expect(await world.ask('find-products', { opportunity: deal(), priceBook: USUAL })).toMatchObject({ code: 'bad_input', message: expect.stringContaining('has another price book already') })
  })
  test('that are not sold any more are there only for whoever asks for them, and a group and signs like % are taken as they are', async () => {
    const all = await world.read('find-products', { priceBook: USUAL })
    expect(all.map(({ product }: any) => product)).not.toContain(OLD)
    expect(await world.read('find-products', { priceBook: USUAL, alsoInactive: true })).toHaveLength(all.length + 1)
    expect((await world.read('find-products', { alsoInactive: true })).find(({ product }: any) => product === OLD)).toMatchObject({ isActive: false })
    expect((await world.read('find-products', { family: 'Hardware' })).map(({ family }: any) => family)).toContain('Hardware')
    expect(await world.read('find-products', { words: '%' })).toEqual([])
    expect(await world.read('find-products', { words: "' OR Name != '" })).toEqual([])
  })
  test('of a price book that is not there are refused, and are not said to be none', async () => {
    expect(await world.ask('find-products', { priceBook: wholeId('01s', 99) })).toMatchObject({ kind: 'refused', code: 'not_found' })
    expect(await world.ask('list-line-items', { opportunity: wholeId('006', 9_999) })).toMatchObject({ kind: 'refused', code: 'not_found' })
    expect(await world.read('list-line-items', { opportunity: deal() })).toEqual([])
  })
  test('of a company with two currencies have the price in the one of the deal', async () => {
    await world.apps.do('salesforce', 'currency', { code: 'USD', rate: 1.25 })
    await make('PricebookEntry', { Pricebook2Id: USUAL, Product2Id: PRINTER, UnitPrice: 1_500, IsActive: true, CurrencyIsoCode: 'USD' })
    const dollars = await make('Opportunity', { Name: 'In dollars', StageName: 'Prospecting', CloseDate: '2027-09-30', CurrencyIsoCode: 'USD' })
    expect(await world.read('find-products', { code: 'PX-17', priceBook: USUAL })).toHaveLength(2)
    expect(await world.read('find-products', { code: 'PX-17', priceBook: USUAL, opportunity: dollars })).toMatchObject([{ price: '1500', currency: 'USD' }])
    await add({ opportunity: dollars, product: PRINTER, priceBook: USUAL, quantity: '2' })
    expect(await world.read('list-line-items', { opportunity: dollars })).toMatchObject([{ price: '1500', total: '3000', currency: 'USD' }])
    expect(await world.write('add-line-item', { opportunity: dollars, product: PRINTER, quantity: '1', currency: 'EUR' })).toMatchObject({ kind: 'not_sent', message: '"In dollars" is in USD, and not in EUR.' })
    expect(await world.write('add-line-item', { opportunity: dollars, product: DISPLAY, quantity: '1' })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('no price in USD') })
  })
})

describe('a product in a deal', () => {
  test('comes at the price of the price book or at another one, and the deal is then the sum of its products', async () => {
    const outcome = await world.write('add-line-item', { opportunity: deal(), product: PRINTER, quantity: '1' })
    expect(outcome).toMatchObject({ kind: 'not_sent', code: 'bad_input', message: `"Zehn Drucker" has no price book yet. Name one in "priceBook": "Partners" is ${PARTNERS}, "Standard Price Book" is ${USUAL}.` })
    await add({ product: PRINTER, priceBook: USUAL, quantity: '3', discount: '10' })
    await add({ product: DISPLAY, quantity: '2.5', price: '4.40', serviceOn: '2027-05-01', about: 'As a sample' })
    const items = await world.read('list-line-items', { opportunity: deal() })
    expect(items).toMatchObject([{ product: PRINTER, price: '1200', listPrice: '1200', discount: '10', total: '3240' }, { product: DISPLAY, quantity: '2.5', price: '4.4', total: '11', serviceOn: '2027-05-01', about: 'As a sample' }])
    expect(dealNow().Amount).toBe(3_251)
    expect(dealNow().Pricebook2Id).toBe(USUAL)
  })
  test('is there once when the answer is lost, and once more when somebody really wants it twice', async () => {
    const again = world.tries('add-line-item', { opportunity: deal(), product: PRINTER, quantity: '1', priceBook: USUAL })
    lost('POST')
    expect((await again()).kind).toBe('not_known')
    const { item } = outputOf(await again())
    expect(itemsOf().map(({ Id }) => Id)).toEqual([item])
    await add({ product: PRINTER })
    expect(itemsOf()).toHaveLength(2)
  })
  test('that the price book does not have, or that is not sold any more, is refused with its name before anything is sent', async () => {
    await add({ product: PRINTER, priceBook: PARTNERS })
    expect(await world.write('add-line-item', { opportunity: deal(), product: OLD, quantity: '1' })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('The price book of "Zehn Drucker" has no such product') })
    const usual = await make('Opportunity', { Name: 'Another', StageName: 'Prospecting', CloseDate: '2027-09-30' })
    expect(await world.write('add-line-item', { opportunity: usual, product: OLD, quantity: '1', priceBook: USUAL })).toMatchObject({ kind: 'not_sent', message: expect.stringMatching(/^".+" is not sold any more: its price in the price book of "Another" is off\.$/) })
    expect(itemsOf(usual)).toEqual([])
    expect(await world.write('add-line-item', { opportunity: deal(), product: PRINTER, quantity: '1', priceBook: USUAL })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('has another price book already') })
  })
  test('with another quantity keeps the price of one, which Salesforce by itself would not do', async () => {
    const item = await add({ product: PRINTER, priceBook: USUAL, quantity: '10', discount: '5' })
    expect(await world.done('change-line-item', { item, quantity: '20' })).toEqual({ item, opportunity: deal(), quantity: '20', price: '1200', discount: '5', total: '22800', currency: 'EUR', before: { quantity: '10', price: '1200', discount: '5', serviceOn: null, about: null } })
    expect(await world.done('change-line-item', { item, quantity: '5', discount: null })).toMatchObject({ quantity: '5', price: '1200', total: '6000', before: { quantity: '20', discount: '5' } })
    expect(await world.done('change-line-item', { item, price: '1000' })).toMatchObject({ quantity: '5', price: '1000', total: '5000' })
    expect(await world.done('change-line-item', { item, about: 'With paper', serviceOn: '2027-06-01' })).toMatchObject({ quantity: '5', price: '1000', before: { about: null } })
    expect(dealNow().Amount).toBe(5_000)
    expect(await world.write('change-line-item', { item })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('Say what to change') })
  })
  test('says after a lost answer what stood there before the first try, and not before the second', async () => {
    const item = await add({ product: PRINTER, priceBook: USUAL, quantity: '10' })
    const again = world.tries('change-line-item', { item, quantity: '12' })
    lost('PATCH', { times: 3 })
    expect((await again()).kind).toBe('not_known')
    expect(outputOf(await again())).toMatchObject({ quantity: '12', price: '1200', before: { quantity: '10' } })
  })
  test('that comes in parts over time does not pretend to have another amount', async () => {
    const item = await add({ product: SERVICE, priceBook: USUAL, quantity: '12' })
    await change(item, { HasSchedule: true })
    expect(await world.write('change-line-item', { item, quantity: '24' })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('a schedule') })
    expect(await world.done('change-line-item', { item, about: 'Monthly' })).toMatchObject({ quantity: '12' })
  })
  test('is taken out and can be put back as it was, also when the answer is lost', async () => {
    const item = await add({ product: PRINTER, priceBook: USUAL, quantity: '10', discount: '5', serviceOn: '2027-05-01' })
    await add({ product: DISPLAY })
    const amount = dealNow().Amount
    const again = world.tries('take-line-item-out', { item })
    lost('DELETE', { times: 3 })
    expect((await again()).kind).toBe('not_known')
    const was = outputOf(await again())
    expect(was).toEqual({ opportunity: deal(), product: PRINTER, quantity: '10', price: '1200', discount: '5', currency: 'EUR', serviceOn: '2027-05-01' })
    expect(itemsOf()).toHaveLength(1)
    await world.done('add-line-item', was)
    expect(dealNow().Amount).toBe(amount)
    expect(itemsOf().at(-1)).toMatchObject({ Product2Id: PRINTER, Quantity: 10, UnitPrice: 1200, Discount: 5, ServiceDate: '2027-05-01' })
    // whoever asks for the first time hears that it is not there
    expect(await world.write('take-line-item-out', { item })).toMatchObject({ kind: 'refused', code: 'not_found' })
    expect(await world.write('change-line-item', { item, quantity: '1' })).toMatchObject({ kind: 'refused', code: 'not_found' })
  })
})

describe('a copy of a deal', () => {
  const next = { name: 'Zehn Drucker, 2028', closesOn: '2028-03-31' }
  test('has its fields, also those of the company, and its products, and the first one stays as it is', async () => {
    await add({ product: PRINTER, priceBook: PARTNERS, quantity: '10', discount: '5', more: { Color__c: 'black' } })
    await add({ product: DISPLAY, price: '3' })
    const before = [dealNow(), itemsOf()]
    const { opportunity, link, products, refused } = await world.done('copy-opportunity', { opportunity: deal(), ...next })
    expect([products, refused, link]).toEqual([2, [], `https://fabrikam.lightning.force.com/lightning/r/Opportunity/${opportunity}/view`])
    expect(dealNow(opportunity)).toMatchObject({ Name: next.name, CloseDate: next.closesOn, StageName: 'Negotiation', AccountId: wholeId('001', 1), OwnerId: before[0].OwnerId, Pricebook2Id: PARTNERS, Amount: before[0].Amount })
    expect(itemsOf(opportunity)).toMatchObject([{ Product2Id: PRINTER, Quantity: 10, UnitPrice: 960, Discount: 5, Color__c: 'black' }, { Product2Id: DISPLAY, UnitPrice: 3 }])
    expect([dealNow(), itemsOf()]).toEqual(before)
    await world.done('delete-opportunity', { opportunity })
    expect(world.state().opportunities).toHaveLength(1)
  })
  test('of a closed one needs a stage, or it would be won once more', async () => {
    await change(deal(), { StageName: 'Closed Won' })
    expect(await world.write('copy-opportunity', { opportunity: deal(), ...next })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('This deal is closed') })
    const { opportunity } = await world.done('copy-opportunity', { opportunity: deal(), ...next, stage: 'Prospecting', company: wholeId('001', 2), withoutProducts: true })
    expect(dealNow(opportunity)).toMatchObject({ StageName: 'Prospecting', AccountId: wholeId('001', 2), Amount: 12_000.5, IsClosed: false })
  })
  test('without a product that is not sold any more says so with its name, and has the others', async () => {
    await add({ product: PRINTER, priceBook: USUAL })
    await add({ product: DISPLAY })
    await change(world.state().prices.find((one: any) => one.Pricebook2Id === USUAL && one.Product2Id === DISPLAY).Id, { IsActive: false })
    const { opportunity, products, refused } = await world.done('copy-opportunity', { opportunity: deal(), ...next })
    expect([products, refused]).toEqual([1, [{ name: expect.stringContaining('display'), why: expect.stringContaining('inactive') }]])
    expect(itemsOf(opportunity)).toMatchObject([{ Product2Id: PRINTER }])
  })
  test('with 230 products has each of them once, also when the program dies in the middle and an answer is lost', async () => {
    const big = await make('Opportunity', { Name: 'Big', StageName: 'Prospecting', CloseDate: '2027-09-30' })
    const entry = world.state().prices.find((one: any) => one.Pricebook2Id === USUAL && one.Product2Id === DISPLAY).Id
    for (let at = 1; at <= 230; at++) await make('OpportunityLineItem', { OpportunityId: big, PricebookEntryId: entry, Quantity: at, UnitPrice: 2 })
    // two of them are alike, and that is no mistake
    await make('OpportunityLineItem', { OpportunityId: big, PricebookEntryId: entry, Quantity: 7, UnitPrice: 2 })
    const again = world.tries('copy-opportunity', { opportunity: big, ...next })
    lost('POST', { path: 'composite/sobjects' })
    expect((await again()).kind).toBe('not_known')
    // it can still be on its way, so nobody sends it again at once
    expect(await again()).toMatchObject({ kind: 'not_known', code: 'timeout' })
    world.later(2 * MINUTE)
    const { opportunity, products, refused } = outputOf(await again())
    expect([products, refused]).toEqual([231, []])
    expect(itemsOf(opportunity).map(({ Quantity }) => Quantity).sort((one, other) => one - other)).toEqual([...Array.from({ length: 230 }, (_, at) => at + 1), 7].sort((one, other) => one - other))
    expect(world.state().opportunities).toHaveLength(3)
    // and one more try changes nothing
    world.later(2 * MINUTE)
    expect(outputOf(await again())).toEqual({ opportunity, link: expect.any(String), products: 231, refused: [] })
    expect(itemsOf(opportunity)).toHaveLength(231)
  }, 30_000)
})

describe('the way of a deal', () => {
  test('says which stage it was in from when to when, and who has changed it', async () => {
    world.later(60 * MINUTE)
    await world.done('change-opportunity', { opportunity: deal(), stage: 'Prospecting' })
    world.later(24 * 60 * MINUTE)
    await world.done('change-opportunity', { opportunity: deal(), amount: '9000' })
    const all = await world.read('read-stage-history', { opportunity: deal() })
    expect(all).toMatchObject([
      { stage: 'Negotiation', amount: '12000.5', at: '2027-03-31T09:00:00.000Z', until: '2027-03-31T10:00:00.000Z' },
      { stage: 'Prospecting', amount: '12000.5', until: '2027-04-01T10:00:00.000Z', byName: 'Mia Member' },
      { stage: 'Prospecting', amount: '9000', currency: 'EUR', until: null },
    ])
    expect(await world.read('read-stage-history', { opportunity: deal(), since: '2027-04-01T00:00:00+02:00' })).toEqual(all.slice(2))
    expect(await world.ask('read-stage-history', { opportunity: wholeId('006', 9_999) })).toMatchObject({ kind: 'refused', code: 'not_found' })
  })
})
