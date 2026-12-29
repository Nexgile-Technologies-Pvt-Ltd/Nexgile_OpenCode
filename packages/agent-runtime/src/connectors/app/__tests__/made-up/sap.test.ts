/** SAP S/4HANA against its made-up copy: documents that are made once, tokens that end, money with the places of its currency, numbers with zeros, days that nobody has entered, versions, and services that an administrator has not switched on. */
import { describe, expect, test } from 'bun:test'
import { DEV_SAP } from '../../../../../../../infra/dev/fake-apps/sap.ts'
import { deskToken } from '../../../../../../../infra/dev/fake-apps/desk.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import { madeUpWorld, MINUTE } from './world.ts'

const USERS: Record<string, string> = { adam: DEV_SAP.user, mia: 'MIA', victor: 'VICTOR' }
const world = madeUpWorld({ app: 'sap-s4hana', service: 'sap', person: 'adam', secretOf: (person) => deskToken('sap', person), fields: (person) => ({ host: DEV_SAP.host, client: DEV_SAP.client, user: USERS[person]! }) })
const { read, answered, done, notDone, notRead, good, state, later, as } = world
/** The answer of the change is lost, and not the one of a question before it. */
const lost = (action: string, input: JsonObject, method = 'POST') => world.lost(action, input, { method })
const sap = (command: string, input: JsonObject = {}) => world.apps.do('sap', command, input)

const LINE = { order: '4500000001', orderItem: '10', quantity: '8', unit: 'PC', amount: '100', taxCode: 'V1' }
const INVOICE = { supplier: '17300001', company: '1010', number: 'RE-2027-0050', invoicedOn: '2027-03-28', currency: 'EUR', total: '119', lines: [LINE] }
const RECEIPT = { order: '4500000001', deliveryNote: 'LS-88', lines: [{ orderItem: '10', quantity: '8', unit: 'PC' }] }
const SALE = { customer: '17100001', customerOrder: 'B-2027-18', organization: '1010', channel: '10', division: '00', lines: [{ material: '000000000000004711', quantity: '3', unit: 'PC' }] }
const invoices = (number = INVOICE.number) => state().invoices.filter((one: any) => one.SupplierInvoiceIDByInvcgParty === number)

describe('what is made is made once', () => {
  test('an invoice whose answer was lost is found by its number, and one that never came is not', async () => {
    const { found, again } = await lost('post-supplier-invoice', INVOICE)
    expect(found).toMatchObject({ kind: 'found', times: 1, output: { invoice: invoices()[0].SupplierInvoice, year: '2027' } })
    // a colleague cancels it, and it is not the one that we look for any more
    await done('cancel-supplier-invoice', { invoice: invoices()[0].SupplierInvoice, year: '2027' })
    expect(await again()).toEqual({ kind: 'not_found' })
    expect(await world.connector.findWrite!(world.call('post-supplier-invoice', { ...INVOICE, number: 'RE-OTHER' }))).toEqual({ kind: 'not_found' })
  })

  test('SAP would post the same invoice twice, and here nobody can', async () => {
    const first = await done('post-supplier-invoice', INVOICE)
    await notDone('post-supplier-invoice', INVOICE, `SAP S/4HANA has an invoice "RE-2027-0050" of this supplier already: ${first.invoice} of 2027 (posted). Nothing was made.`)
    // another amount is no other invoice: somebody has to look at it
    await notDone('park-supplier-invoice', { ...INVOICE, total: '120' }, 'say "allowSameNumber"')
    // a credit note has a number of its own, and another supplier has too
    await done('post-supplier-invoice', { ...INVOICE, isCreditNote: true })
    await done('post-supplier-invoice', { ...INVOICE, supplier: '17300002' })
    // a supplier that begins at 1 each year
    await notDone('post-supplier-invoice', { ...INVOICE, allowSameNumber: true }, 'has an invoice "RE-2027-0050"')
    await done('post-supplier-invoice', { ...INVOICE, invoicedOn: '2027-03-29', allowSameNumber: true })
    expect(invoices()).toHaveLength(4)
  })

  test('a delivery note is posted once for each item, and again after it was cancelled', async () => {
    const { found } = await lost('post-goods-receipt', RECEIPT)
    const { document } = (found as unknown as { output: { document: string } }).output
    expect(found).toMatchObject({ kind: 'found', times: 1, output: { year: '2027' } })
    await notDone('post-goods-receipt', RECEIPT, `The delivery note "LS-88" is posted for this item of the order already: material document ${document} of 2027.`)
    expect(await lost('cancel-goods-movement', { document, year: '2027' })).toMatchObject({ found: { kind: 'found', times: 1, output: { document, year: '2027', cancelledBy: expect.any(String), cancelledYear: '2027' } } })
    await notDone('cancel-goods-movement', { document, year: '2027' }, 'is cancelled already')
    await done('post-goods-receipt', RECEIPT)
    expect(await read('read-stock', { material: 'TG11' })).toContainEqual(expect.objectContaining({ kind: 'free', quantity: '50', salesOrder: null }))
  })

  test('an order of a customer has the number of our attempt, and the same order number is asked about', async () => {
    const { found } = await lost('make-sales-order', SALE)
    expect(found).toMatchObject({ kind: 'found', times: 1, output: { order: '3', customerOrder: 'B-2027-18', net: '73.50', currency: 'EUR' } })
    expect(state().sales.at(-1)).toMatchObject({ SenderBusinessSystemName: 'NEXGILE', ExternalDocumentID: expect.stringMatching(/^.{8,40}$/) })
    await notDone('make-sales-order', SALE, 'has an order of this customer with the number "B-2027-18" already: 3.')
    await done('make-sales-order', { ...SALE, allowDouble: true })
    expect(state().sales).toHaveLength(4)
  })

  test('what changes a record is found by what the record says, and a deletion by what is gone', async () => {
    const change = { order: '2', deliveryBlock: null, customerOrder: 'B-9' }
    expect((await lost('change-sales-order', change, 'PATCH')).found).toMatchObject({ kind: 'found', times: 1, output: { order: '2' } })
    const address = { partner: '17100001', address: '26004', street: 'Neuer Weg', houseNumber: null }
    expect((await lost('change-partner-address', address, 'PATCH')).found).toMatchObject({ kind: 'found', output: { partner: '17100001', address: '26004' } })
    expect((await lost('delete-sales-order', { order: '2' }, 'DELETE')).found).toMatchObject({ kind: 'found', output: { order: '2' } })
    const parked = await done('park-supplier-invoice', INVOICE)
    expect((await lost('delete-parked-invoice', parked, 'DELETE')).found).toMatchObject({ kind: 'found', output: parked })
    const posted = await done('post-supplier-invoice', INVOICE)
    expect((await lost('cancel-supplier-invoice', posted)).found).toMatchObject({ kind: 'found', output: { ...posted, cancelledBy: expect.any(String), cancelledYear: '2027' } })
    // and nothing is said of a change that never came
    expect(await world.connector.findWrite!(world.call('change-sales-order', { order: '1', deliveryBlock: '01' }))).toEqual({ kind: 'not_found' })
    expect(await world.connector.findWrite!(world.call('delete-sales-order', { order: '1' }))).toEqual({ kind: 'not_found' })
  })

  test('of a release SAP shows nothing afterwards, so nobody says that it was done', async () => {
    await sap('invoice', { invoice: 'RE-2027-0042', blocked_by_the_check: true })
    world.apps.fault({ fault: 'lost_answer', service: 'sap', method: 'POST' })
    const wants = world.call('release-supplier-invoice', { invoice: '5105600101', year: '2027' })
    expect((await world.connector.write(wants)).kind).toBe('not_known')
    expect([await world.connector.findWrite!(wants), state().released]).toEqual([null, ['5105600101/2027']])
  })
})

describe('the token of a change', () => {
  test('one session serves many changes, and after its end the change goes once more and is made once', async () => {
    await done('park-supplier-invoice', { ...INVOICE, number: 'A-1' })
    await done('park-supplier-invoice', { ...INVOICE, number: 'A-2' })
    // it ends between the look for a twin and the invoice itself, as somebody restarts the server
    await sap('end_sessions')
    await done('park-supplier-invoice', { ...INVOICE, number: 'A-3' })
    later(25 * MINUTE)
    await done('park-supplier-invoice', { ...INVOICE, number: 'A-4' })
    expect(state().invoices.map((one: any) => one.SupplierInvoiceIDByInvcgParty)).toEqual(['RE-2027-0042', 'A-1', 'A-2', 'A-3', 'A-4'])
  })
})

describe('money', () => {
  test('yen have no places and dinars have three, and nothing is rounded', async () => {
    const yen = { supplier: '17300002', company: '1010', number: 'JP-1', invoicedOn: '2027-03-28', currency: 'JPY', total: '12000', lines: [{ order: '4500000002', orderItem: '10', quantity: '100', unit: 'PC', amount: '12000' }] }
    await notDone('post-supplier-invoice', { ...yen, total: '12000.5' }, '"total" has 1 places behind the point, and JPY has none. Nothing is rounded here.')
    const { invoice } = await done('post-supplier-invoice', { ...yen, total: '12000.00' })
    expect(await read('read-supplier-invoice', { invoice, year: '2027' })).toMatchObject({ currency: 'JPY', total: '12000', lines: [{ amount: '12000', quantity: '100', orderItem: '10' }] })
    const dinar = { supplier: '17300003', company: '1010', number: 'KW-7', invoicedOn: '2027-03-28', currency: 'kwd', total: '45.125', accounts: [{ account: '61003000', amount: '45.125' }] }
    await notDone('post-supplier-invoice', { ...dinar, accounts: [{ account: '61003000', amount: '45.1251' }] }, '"accounts.amount" has 4 places behind the point, and KWD has only 3')
    expect(await read('read-supplier-invoice', await done('post-supplier-invoice', dinar))).toMatchObject({ currency: 'KWD', total: '45.125', accounts: [{ amount: '45.125', costCenter: null }] })
    expect(await read('read-purchase-order', { order: '4500000002' })).toMatchObject({ currency: 'JPY', items: [{ price: '1200', priceFor: '10', quantity: '100' }] })
    for (const total of ['', 'many', '1,190.00', '1e3', '-']) await notDone('post-supplier-invoice', { ...INVOICE, total }, '"total" has a value that is not possible there')
    for (const currency of ['EURO', 'E1', '€']) await notDone('post-supplier-invoice', { ...INVOICE, currency }, '"currency" has')
  })

  test('an invoice that does not add up is not posted, and SAP says by how much', async () => {
    await notDone('post-supplier-invoice', { ...INVOICE, total: '120' }, 'Balance not zero: 1 EUR', 'server_refused')
    await notDone('post-supplier-invoice', { ...INVOICE, lines: [] }, 'Say what the invoice is for')
    // somebody looks at it there
    const { invoice } = await done('park-supplier-invoice', { ...INVOICE, total: '120' })
    expect(await read('find-supplier-invoices', { state: 'parked' })).toMatchObject([{ invoice, state: 'parked', total: '120.00' }])
  })

  test('taxes are worked out by SAP, or they are the ones of the invoice', async () => {
    const own = await done('post-supplier-invoice', { ...INVOICE, taxes: [{ taxCode: 'V1', amount: '19' }] })
    expect((await read('read-supplier-invoice', own)).taxes).toEqual([{ taxCode: 'V1', amount: '19.00' }])
    await notDone('post-supplier-invoice', { ...INVOICE, number: 'X', taxes: [{ taxCode: 'V1', amount: '18.99' }] }, 'Balance not zero: 0.01 EUR', 'server_refused')
  })
})

describe('an invoice that does not fit its order', () => {
  test('is blocked by the check, a person releases it, and a block that somebody has set stays', async () => {
    // nothing has arrived yet
    const key = await done('post-supplier-invoice', INVOICE)
    expect(Object.keys(state().blocked_by_the_check)).toEqual([`${key.invoice}/2027`])
    expect(await done('release-supplier-invoice', key)).toEqual(key)
    expect([state().released, state().blocked_by_the_check]).toEqual([[`${key.invoice}/2027`], {}])
    const blocked = await done('post-supplier-invoice', { ...INVOICE, number: 'RE-51', paymentBlock: 'A', lines: [{ ...LINE, orderItem: '20', quantity: '1.25', unit: 'H' }] })
    expect(await read('find-supplier-invoices', { number: 'RE-51' })).toMatchObject([{ ...blocked, paymentBlock: 'A', state: 'posted' }])
    await notDone('release-supplier-invoice', blocked, 'Only a block of the check of invoices can be taken away here', 'server_refused')
    await notDone('delete-parked-invoice', blocked, 'only a parked one can be deleted')
  })

  test('goods come in part, never more than were ordered, and not where none are expected', async () => {
    await done('post-goods-receipt', RECEIPT)
    await notDone('post-goods-receipt', { ...RECEIPT, deliveryNote: 'LS-89' }, 'PU Ordered quantity exceeded by 6 PC', 'server_refused')
    await done('post-goods-receipt', { ...RECEIPT, deliveryNote: 'LS-89', lines: [{ orderItem: '00010', quantity: '2.0', unit: 'PC' }] })
    expect(await read('read-purchase-order', { order: '4500000001' })).toMatchObject({ items: [{ item: '10', isCompletelyDelivered: true }, { item: '20', isCompletelyDelivered: false }] })
    await notDone('post-goods-receipt', { ...RECEIPT, deliveryNote: 'LS-90', lines: [{ orderItem: '20', quantity: '1', unit: 'H' }] }, 'No goods receipt is possible', 'server_refused')
    for (const quantity of ['0', '-1', '0.00']) await notDone('post-goods-receipt', { ...RECEIPT, deliveryNote: 'LS-90', lines: [{ orderItem: '10', quantity, unit: 'PC' }] }, '"quantity" has to be a quantity above zero')
    expect((await read('find-goods-movements', { deliveryNote: 'LS-88' })).map(({ document: _, ...one }: any) => one)).toMatchObject([{ order: '4500000001', orderItem: '10', quantity: '8', postedOn: '2027-03-31', type: '101' }])
  })
})

describe('what SAP writes in a way of its own', () => {
  test('a number with zeros in front is another one than without them', async () => {
    expect(await read('read-stock', { material: '000000000000004711' })).toMatchObject([{ material: '000000000000004711', quantity: '7' }])
    expect(await read('read-stock', { material: '4711' })).toMatchObject([{ material: '4711', quantity: '120.5' }])
    const { order } = await done('make-sales-order', { ...SALE, lines: [{ customerMaterial: 'KW-1', quantity: '1', unit: 'PC' }] })
    expect((await read('read-sales-order', { order })).items).toMatchObject([{ item: '10', material: '000000000000004711' }])
  })

  test('a day that nobody has entered is nothing, however it is written', async () => {
    // "00000000", null, and a day
    expect((await read('find-partners', { only: 'suppliers' })).map((one: any) => one.changedOn)).toEqual(['2027-02-01', null, null])
    expect(await read('read-sales-order', { order: '2' })).toMatchObject({ wantedOn: null, deliveryBlock: '01', customerOrder: null })
    for (const day of ['31.03.2027', '2027-02-30', '00000000']) await notDone('change-sales-order', { order: '2', wantedOn: day }, '"wantedOn" has')
  })

  test('a name with a quote in it is a name, and no word gets out of the question', async () => {
    expect((await read('find-partners', { words: "O'Hara" })).map((one: any) => one.partner)).toEqual(['17300003'])
    expect(await read<unknown>('find-partners', { words: "x',Supplier) or substringof('" })).toEqual([])
    expect(await read<unknown>('find-supplier-invoices', { number: "' or year ne '" })).toEqual([])
    for (const order of ["1' or '1", '../A', '1)/x', '..', '']) await notRead('read-sales-order', { order }, '"order" has to be a number of SAP')
    await notRead('find-partners', {}, 'nothing here narrows the search')
  })

  test('the older service for orders gives the same as the new one', async () => {
    const asked = async () => [await read('read-purchase-order', { order: '4500000003' }), await read('find-purchase-orders', { orderedFrom: '2027-03-02', changedSince: '2027-03-01T00:00:00Z' }), await read('read-purchase-order', { order: '4500000001' })]
    const before = await asked()
    expect(before[0]).toMatchObject({ orderedOn: null, currency: 'KWD', needsApproval: true, isDeleted: true, items: [{ price: '45.125', isDeleted: true }] })
    expect(before[1].map((one: any) => one.order)).toEqual(['4500000002'])
    await sap('service', { name: 'API_PURCHASEORDER_2', on: false })
    expect(await asked()).toEqual(before)
    await notRead('read-purchase-order', { order: '9' }, 'SAP S/4HANA has no order "9"')
  })
})

describe('rights, versions and pages', () => {
  test('a service that is not switched on says what is missing and where to get it, and the others work', async () => {
    await sap('service', { name: 'API_SALES_ORDER_SRV', on: false, user: 'MIA' })
    as('mia')
    await notRead('read-sales-order', { order: '1' }, 'Service: sales orders', 'not_allowed')
    await notDone('make-sales-order', SALE, 'Service: sales orders', 'not_allowed')
    expect(await read('read-stock', { material: '4711' })).toHaveLength(1)
    for (const name of ['API_PURCHASEORDER_2', 'API_PURCHASEORDER_PROCESS_SRV']) await sap('service', { name, on: false })
    await notRead('read-purchase-order', { order: '4500000001' }, 'Service: purchase orders', 'not_allowed')
  })

  test('a user who may only look changes nothing, and a locked one is asked to sign in again', async () => {
    as('victor')
    expect(await read('read-sales-order', { order: '1' })).toMatchObject({ order: '1' })
    await notDone('make-sales-order', SALE, 'VICTOR has no authorization', 'not_allowed')
    expect(await world.connector.account('office', 'mine', null)).toMatchObject({ ok: true, name: 'VICTOR', id: 'VICTOR' })
    await sap('revoke', { user: 'VICTOR' })
    await notRead('read-sales-order', { order: '1' }, '', 'sign_in_needed')
    expect(await world.connector.account('office', 'mine', null)).toMatchObject({ ok: false, code: 'sign_in_needed' })
  })

  test('a change rests on what was read', async () => {
    const { version } = await answered('read-sales-order', { order: '2' })
    await sap('sale', { customer: '17100001', change: '2' })
    await notDone('change-sales-order', { order: '2', deliveryBlock: null }, '', 'version_changed', { expectVersion: version })
    await notDone('delete-sales-order', { order: '2' }, '', 'version_changed', { expectVersion: version })
    await good('change-sales-order', { order: '2', deliveryBlock: null }, { expectVersion: (await answered('read-sales-order', { order: '2' })).version })
    const key = { invoice: '5105600101', year: '2027' }
    const { version: seen } = await answered('read-supplier-invoice', key)
    await sap('invoice', { invoice: 'RE-2027-0042', text: 'Changed' })
    for (const action of ['cancel-supplier-invoice', 'release-supplier-invoice']) await notDone(action, key, '', 'version_changed', { expectVersion: seen })
    await notDone('delete-sales-order', { order: '1' }, 'has subsequent documents', 'server_refused')
  })

  test('a list goes on over pages, and says when there is more', async () => {
    for (let count = 0; count < 5; count++) await sap('order', { supplier: '17300001' })
    world.apps.fault({ fault: 'small_pages', size: 2, times: 20, service: 'sap' } as never)
    for (const isOn of [true, false]) {
      await sap('service', { name: 'API_PURCHASEORDER_2', on: isOn })
      expect((await read('find-purchase-orders', { supplier: '17300001' })).map((one: any) => one.order)).toEqual(['4500000008', '4500000007', '4500000006', '4500000005', '4500000004', '4500000001'])
      expect(await answered('find-purchase-orders', { supplier: '17300001' }, { limit: 3 })).toMatchObject({ more: true, output: { length: 3 } })
    }
  })

  test('invoices are found by the order that they are for, by their state and by their day', async () => {
    const key = await done('post-supplier-invoice', INVOICE)
    expect(await read('find-supplier-invoices', { order: '4500000001' })).toMatchObject([key])
    expect(await read<unknown>('find-supplier-invoices', { order: '4500000002' })).toEqual([])
    await done('cancel-supplier-invoice', key)
    expect((await read('find-supplier-invoices', { supplier: '17300001', state: 'cancelled' })).map((one: any) => one.invoice)).toEqual([key.invoice])
    expect((await read('find-supplier-invoices', { supplier: '17300001', invoicedTo: '2027-02-28' })).map((one: any) => one.number)).toEqual(['RE-2027-0042'])
    await notDone('cancel-supplier-invoice', key, 'is cancelled in SAP S/4HANA by')
  })

  test('an invoice to a customer comes as a file, and one that nobody has printed has none', async () => {
    const { output, files } = await answered('read-customer-invoice-file', { invoice: '90000001' }) as any
    expect([output.invoice, files.length, files[0]]).toEqual(['90000001', 1, expect.objectContaining({ name: '90000001.pdf', mediaType: 'application/pdf' })])
    await notRead('read-customer-invoice-file', { invoice: '90000002' }, 'No output was found', 'server_refused')
    expect(await read('find-customer-invoices', { order: '1' })).toMatchObject([{ invoice: '90000001', paid: 'no', total: '105.91' }])
    expect(await read('read-customer-invoice', { invoice: '90000002' })).toMatchObject({ currency: 'JPY', total: '5000', paid: 'yes', items: [{ total: '5000', order: null }] })
  })
})

test('an order that is new or was changed starts work, from both services, and nothing else does', async () => {
  const { order } = await sap('order', { supplier: '17300001' })
  await sap('order', { supplier: '17300002' })
  await sap('sale', { customer: '17100001' })
  later(MINUTE)
  for (const isOn of [true, false]) {
    await sap('service', { name: 'API_PURCHASEORDER_2', on: isOn })
    expect(await world.entries('purchase-order-changed', { supplier: '17300001' })).toMatchObject([{ order, supplier: '17300001', changedAt: '2027-03-31T09:00:00Z' }])
    expect(await world.entries('purchase-order-changed')).toHaveLength(2)
  }
  expect(await world.entries('sales-order-changed', { customer: '17100001' })).toMatchObject([{ order: '3', state: 'open' }])
  expect(await world.entries('sales-order-changed', { customer: '17100002' })).toEqual([])
  later(20 * MINUTE)
  expect(await world.entries('purchase-order-changed')).toEqual([])
})
