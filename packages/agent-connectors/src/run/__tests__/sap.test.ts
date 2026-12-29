/** What SAP S/4HANA is asked, and answers that its made-up copy never gives. */
import { describe, expect, test } from 'bun:test'
import { BadInput, NotDone } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { attemptOf } from '../../testing/index.ts'
import { RUN } from '../sap.ts'
import { type Answers, answering } from './answering.ts'

const AT = '2027-03-31T09:00:00Z'
const parts = (input: JsonObject, answers: Answers = {}) => answering(input, answers, { at: AT, run: { attempt: attemptOf(1, AT) } })
const rows = (...results: JsonObject[]): Json => ({ d: { results } })
/** It is refused here, and nobody was asked to change anything. */
async function refused(name: string, input: JsonObject, words: string, answers: Answers = {}): Promise<void> {
  const mine = parts(input, answers)
  await expect(RUN[name]!(mine)).rejects.toThrow(new BadInput(words))
  expect(mine.asked.filter(({ method }) => method !== 'GET')).toEqual([])
}

describe('partners', () => {
  test('a word is looked for as it is written in the name, and in capitals where SAP writes capitals', async () => {
    const mine = parts({ words: "Müller o'neil" }, { '/A_BusinessPartner': rows({ BusinessPartner: '10' }) })
    await RUN['find-partners']!(mine)
    expect(mine.asked[0]!.query.$filter).toBe("(substringof('Müller',BusinessPartnerFullName) or substringof('MÜLLER',SearchTerm1)) and (substringof('o''neil',BusinessPartnerFullName) or substringof('O''NEIL',SearchTerm1))")
  })

  test('a tax number is found however somebody writes it, and one that nobody has is nobody', async () => {
    const mine = parts({ taxNumber: 'DE 123-456.789' }, { '/A_BusinessPartnerTaxNumber': rows({ BusinessPartner: '10' }, { BusinessPartner: '11' }, { BusinessPartner: '10' }), '/A_BusinessPartner': rows({ BusinessPartner: '10' }, { BusinessPartner: '11' }) })
    expect(await RUN['find-partners']!(mine)).toMatchObject({ partners: [{ partner: '10' }, { partner: '11' }] })
    expect(mine.asked.map(({ query }) => query.$filter)).toEqual(["BPTaxNumber eq 'DE123456789'", "(BusinessPartner eq '10' or BusinessPartner eq '11')"])
    const none = parts({ taxNumber: 'DE1' }, { '/A_BusinessPartnerTaxNumber': rows() })
    expect(await RUN['find-partners']!(none)).toEqual({ partners: [] })
    expect(none.asked).toHaveLength(1)
  })

  test('an address is not changed by nothing', () => refused('change-partner-address', { partner: '10', address: '22' }, 'Say what is to be changed.'))
})

test('amounts of an order are asked for as texts, because a number would lose its last places', async () => {
  const mine = parts({ order: '4500000001' }, { '/PurchaseOrder': { value: [{ PurchaseOrder: '4500000001', DocumentCurrency: 'EUR', _PurchaseOrderItem: [{ PurchaseOrderItem: '10', NetPriceAmount: '12345678901.23', OrderQuantity: '1.000', DocumentCurrency: 'EUR' }] }] } })
  expect(await RUN['read-purchase-order']!(mine)).toMatchObject({ items: [{ price: '12345678901.23', quantity: '1' }] })
  expect(mine.asked[0]!.headers).toEqual({ Accept: 'application/json;IEEE754Compatible=true' })
})

describe('goods', () => {
  const LINES = [{ orderItem: '20', quantity: '1', unit: 'EA' }]
  const DELIVERY = { order: '4500000001', deliveryNote: 'LS-1', lines: LINES }
  const movement = (item: string, more: JsonObject = {}): JsonObject => ({ MaterialDocument: `50000000${item}`, MaterialDocumentYear: '2027', MaterialDocumentItem: '1', PurchaseOrder: '4500000001', PurchaseOrderItem: item, GoodsMovementIsCancelled: false, ...more })

  test('that came with the same delivery note for another item of the order are other goods', async () => {
    const there = { '/A_MaterialDocumentItem': rows(movement('10'), movement('30')), '/A_MaterialDocumentHeader': { d: { MaterialDocument: '5000000099', MaterialDocumentYear: '2027' } } }
    expect(await RUN['goods-received']!(parts(DELIVERY, there))).toEqual({ found: [] })
    expect(await RUN['post-goods-receipt']!(parts(DELIVERY, there))).toEqual({ document: '5000000099', year: '2027' })
    const [both, answers] = [parts({ ...DELIVERY, lines: [{ ...LINES[0]!, orderItem: '00010' }] }, there), there]
    expect(await RUN['goods-received']!(both)).toEqual({ found: [{ document: '5000000010', year: '2027' }] })
    await refused('post-goods-receipt', { ...DELIVERY, lines: [{ ...LINES[0]!, orderItem: '30' }] }, 'The delivery note "LS-1" is posted for this item of the order already: material document 5000000030 of 2027. Nothing was posted.', answers)
  })

  test('nothing has not arrived, and a movement that is not there is not cancelled', async () => {
    await refused('post-goods-receipt', { ...DELIVERY, lines: [] }, '"lines" is empty: say what has arrived.')
    await refused('cancel-goods-movement', { document: '5000000001', year: '2027' }, 'SAP S/4HANA has no material document 5000000001 of 2027, or the account of the connection may not see it.', { '/A_MaterialDocumentItem': rows() })
  })
})

describe('an invoice of a supplier', () => {
  const INVOICE = { company: '1010', supplier: '10', number: 'R-1', invoicedOn: '2027-03-30', currency: 'eur', total: '119.00', lines: [{ order: '4500000001', orderItem: '10', quantity: '1', unit: 'EA', amount: '100' }] }
  const there = (more: JsonObject = {}): JsonObject => ({ SupplierInvoice: '5105600001', FiscalYear: '2027', DocumentDate: '/Date(1806364800000)/', DocumentCurrency: 'EUR', InvoiceGrossAmount: '119.00', SupplierInvoiceStatus: '5', SupplierInvoiceIsCreditMemo: '', IsReversed: false, IsReversal: false, ...more })
  const known = (...all: JsonObject[]): Answers => ({ '/A_SupplierInvoice': rows(...all) })
  const found = async (input: JsonObject, ...all: JsonObject[]) => ((await RUN['invoice-made']!(parts(input, known(...all)))) as { found: JsonObject[] }).found

  test('is this one when the day, the amount and the currency are the same, and not what cancels another', async () => {
    expect(await found(INVOICE, there())).toEqual([{ invoice: '5105600001', year: '2027' }])
    expect(await found({ ...INVOICE, total: '119' }, there())).toHaveLength(1)
    for (const other of [{ InvoiceGrossAmount: '119.01' }, { InvoiceGrossAmount: null }, { DocumentCurrency: 'USD' }, { DocumentDate: '/Date(1806451200000)/' }, { IsReversal: true }, { IsReversed: true }, { SupplierInvoiceStatus: '2' }, { SupplierInvoiceIsCreditMemo: 'X' }] as JsonObject[]) expect(await found(INVOICE, there(other))).toEqual([])
  })

  test('is a credit note when somebody says so, with the accounts on the other side, and has the number of one beside the invoice', async () => {
    const made = async (input: JsonObject) => {
      const mine = parts(input, { 'GET /A_SupplierInvoice': rows(there()), 'POST /A_SupplierInvoice': { d: { SupplierInvoice: '5105600002', FiscalYear: '2027' } } })
      expect(await RUN['post-supplier-invoice']!(mine)).toEqual({ invoice: '5105600002', year: '2027' })
      return mine.asked[1]!.body as { SupplierInvoiceIsCreditMemo?: string; to_SupplierInvoiceItemGLAcct?: { results?: JsonObject[] } & JsonObject[] }
    }
    const { lines: _, ...head } = INVOICE
    const accounts = [{ account: '65000000', amount: '100' }]
    const [credit, other] = [await made({ ...head, accounts, isCreditNote: true }), await made({ ...head, accounts, number: 'R-1', allowSameNumber: true, total: '10' })]
    expect(credit.SupplierInvoiceIsCreditMemo).toBe('X')
    expect(other).not.toHaveProperty('SupplierInvoiceIsCreditMemo')
    expect([credit, other].map((one) => JSON.stringify(one.to_SupplierInvoiceItemGLAcct).includes('"DebitCreditCode":"H"'))).toEqual([true, false])
    await refused('post-supplier-invoice', INVOICE, 'SAP S/4HANA has an invoice "R-1" of this supplier already: 5105600001 of 2027 (posted). Nothing was made. When the supplier uses a number again each year, say "allowSameNumber".', known(there()))
  })

  test('is released only when it is posted, and a cancel that did nothing says so', async () => {
    const KEY = "/A_SupplierInvoice(SupplierInvoice='{invoice}',FiscalYear='{year}')"
    const [one, posted] = [{ invoice: '5105600001', year: '2027' }, { [KEY]: { d: there() } }]
    await refused('release-supplier-invoice', one, 'The invoice 5105600001 of 2027 is parked in SAP S/4HANA, so there is no block to take away.', { [KEY]: { d: there({ SupplierInvoiceStatus: 'A' }) } })
    await expect(RUN['cancel-supplier-invoice']!(parts(one, { ...posted, '/Cancel': { d: { Cancel: { Success: false } } } }))).rejects.toThrow(new NotDone('SAP S/4HANA did not cancel the invoice, and did not say why.'))
    expect(await RUN['cancel-supplier-invoice']!(parts(one, { ...posted, '/Cancel': { d: { Success: true, ReverseDocument: '5105600009', FiscalYear: '2027' } } }))).toEqual({ ...one, cancelledBy: '5105600009', cancelledYear: '2027' })
  })
})

test('a customer who orders nothing has no order, and an invoice that was never printed has no file', async () => {
  await refused('make-sales-order', { customer: '10', organization: '1010', channel: '10', division: '00', lines: [] }, '"lines" is empty: say what the customer orders.')
  for (const d of [{ GetPDF: { BillingDocumentBinary: '' } }, { GetPDF: { BillingDocument: '90000001' } }, { BillingDocumentBinary: null }] as JsonObject[]) await refused('read-customer-invoice-file', { invoice: '90000001' }, 'SAP S/4HANA has no file of the invoice 90000001: it was not printed or sent yet.', { '/GetPDF': { d } })
})
