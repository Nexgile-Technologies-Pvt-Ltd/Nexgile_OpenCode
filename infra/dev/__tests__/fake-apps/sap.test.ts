/** The made-up SAP S/4HANA (CNX-9, #2017). Each refusal of its guide has a test here; the documents are named in `infra/dev/fake-apps/sap.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { startFakeApps, type FakeApps } from '../../fake-apps.ts'
import { deskToken } from '../../fake-apps/desk.ts'
import { DEV_SAP } from '../../fake-apps/sap.ts'
import { SERVICES, START, TABLES } from '../../fake-apps/sap/tables.ts'
import { ask } from './help.ts'

let apps: FakeApps
let time = new Date('2027-03-31T09:00:00Z')
const later = (ms: number) => void (time = new Date(time.getTime() + ms))
beforeAll(async () => { apps = await startFakeApps({ port: 0, now: () => time }) })
afterAll(() => apps.stop())
beforeEach(() => {
  time = new Date('2027-03-31T09:00:00Z')
  apps.reset()
})

const signed = (user: string = DEV_SAP.user, person = 'adam', client = '100') => ({ authorization: `Basic ${Buffer.from(`${user}:${deskToken('sap', person)}`).toString('base64')}`, 'sap-client': client, accept: 'application/json' })
const at = (service: string, path = '/') => `${apps.at(DEV_SAP.host)}${SERVICES[service]}${path}`
const PARTNERS = 'API_BUSINESS_PARTNER', ORDERS = 'API_PURCHASEORDER_2', OLDER = 'API_PURCHASEORDER_PROCESS_SRV', GOODS = 'API_MATERIAL_DOCUMENT_SRV', INVOICES = 'API_SUPPLIERINVOICE_PROCESS_SRV', SALES = 'API_SALES_ORDER_SRV', BILLING = 'API_BILLING_DOCUMENT_SRV'
const get = (service: string, path: string, headers: Record<string, string> = signed()) => ask(at(service, path), 'GET', undefined, headers)
/** A token and the cookie of its session. */
const token = async (service: string, headers = signed()) => {
  const { headers: said } = await get(service, '/', { ...headers, 'x-csrf-token': 'Fetch' })
  return { ...headers, 'x-csrf-token': said.get('x-csrf-token')!, cookie: said.get('set-cookie')!.split(';')[0]! }
}
const change = async (service: string, method: string, path: string, body?: unknown, more: Record<string, string> = {}) => ask(at(service, path), method, body, { ...(await token(service)), ...more })
const state = () => apps.state('sap')
const etag = async (service: string, path: string): Promise<string> => (await get(service, path)).body.d.__metadata.etag
const said = ({ body }: { body: any }) => body.error.message.value as string

const KEY = "/A_SupplierInvoice(SupplierInvoice='5105600101',FiscalYear='2027')"
const LINE = { SupplierInvoiceItem: '1', PurchaseOrder: '4500000001', PurchaseOrderItem: '10', QuantityInPurchaseOrderUnit: '8', PurchaseOrderQuantityUnit: 'PC', DocumentCurrency: 'EUR', SupplierInvoiceItemAmount: '100.00', TaxCode: 'V1' }
const INVOICE = { CompanyCode: '1010', InvoicingParty: '17300001', SupplierInvoiceIDByInvcgParty: 'RE-1', DocumentDate: '2027-03-28T00:00:00', PostingDate: '2027-03-31T00:00:00', DocumentCurrency: 'EUR', InvoiceGrossAmount: '119.00', TaxIsCalculatedAutomatically: true, to_SuplrInvcItemPurOrdRef: [LINE] }
const GOODS_LINE = { GoodsMovementType: '101', GoodsMovementRefDocType: 'B', PurchaseOrder: '4500000001', PurchaseOrderItem: '10', QuantityInEntryUnit: '8', EntryUnit: 'PC' }
const RECEIPT = { GoodsMovementCode: '01', PostingDate: '2027-03-31T00:00:00', DocumentDate: '2027-03-31T00:00:00', ReferenceDocument: 'LS-1', to_MaterialDocumentItem: [GOODS_LINE] }
const SALE = { SalesOrderType: 'OR', SalesOrganization: '1010', DistributionChannel: '10', OrganizationDivision: '00', SoldToParty: '17100001', to_Item: [{ Material: 'TG11', RequestedQuantity: '2', RequestedQuantityUnit: 'PC' }] }

describe('signing in', () => {
  it('knows a user with the password and the client, and nobody else', async () => {
    expect((await get(PARTNERS, '/')).body).toMatchObject({ d: { EntitySets: expect.arrayContaining(['A_BusinessPartner']) } })
    for (const headers of [signed('NOBODY'), signed(DEV_SAP.user, 'mia'), signed(DEV_SAP.user, 'adam', '200'), { accept: 'application/json' }]) expect((await get(PARTNERS, '/', headers as never)).status).toBe(401)
    await apps.do('sap', 'revoke', { user: 'NEXGILE_AGENTS' })
    expect((await get(PARTNERS, '/')).status).toBe(401)
  })
  it('a change needs the token and the cookie of one session, of the same user, and not of one that has ended', async () => {
    const post = (headers: Record<string, string>) => ask(at(SALES, '/A_SalesOrder'), 'POST', SALE, headers)
    const refused = { status: 403, body: 'CSRF token validation failed' }
    const mine = await token(SALES)
    const { cookie: _, ...without } = mine
    for (const headers of [signed(), { ...signed(), 'x-csrf-token': 'Fetch' }, without, { ...mine, 'x-csrf-token': 'x' }, { ...mine, ...signed('MIA', 'mia') }]) {
      const answer = await post(headers)
      expect(answer).toMatchObject(refused)
      expect(answer.headers.get('x-csrf-token')).toBe('Required')
    }
    expect((await post(mine)).status).toBe(201)
    later(29 * 60_000)
    expect((await post(mine)).status).toBe(201)
    later(31 * 60_000)
    expect(await post(mine)).toMatchObject(refused)
    const next = await token(SALES)
    await apps.do('sap', 'end_sessions')
    expect(await post(next)).toMatchObject(refused)
    expect(state().sales).toHaveLength(4)
  })
  it('a service that is switched off, or not given to a user, is refused in the form of its version', async () => {
    await apps.do('sap', 'service', { name: SALES, on: false })
    expect(await get(SALES, '/A_SalesOrder')).toMatchObject({ status: 403, body: { error: { code: '/IWFND/MED/170', message: { value: expect.stringContaining(SALES) } } } })
    await apps.do('sap', 'service', { name: SALES, on: true })
    await apps.do('sap', 'service', { name: ORDERS, on: false, user: 'MIA' })
    expect(await get(ORDERS, '/PurchaseOrder', signed('MIA', 'mia'))).toMatchObject({ status: 403, body: { error: { code: '/IWFND/MED/170', message: expect.stringContaining(ORDERS) } } })
    expect([(await get(SALES, '/A_SalesOrder')).status, (await get(ORDERS, '/PurchaseOrder')).status]).toEqual([200, 200])
  })
  it('a user who may only look changes nothing', async () => {
    const headers = await token(SALES, signed('VICTOR', 'victor'))
    expect(await ask(at(SALES, '/A_SalesOrder'), 'POST', SALE, headers)).toMatchObject({ status: 403 })
    expect(state().sales).toHaveLength(2)
  })
})

describe('questions', () => {
  it('days, amounts and numbers have the form of their version', async () => {
    const [older] = (await get(OLDER, "/A_PurchaseOrder?$filter=PurchaseOrder eq '4500000002'&$expand=to_PurchaseOrderItem")).body.d.results
    expect(older).toMatchObject({ PurchaseOrderDate: '/Date(1804204800000)/', LastChangeDateTime: '/Date(1804212000000+0000)/', to_PurchaseOrderItem: { results: [{ NetPriceAmount: '1200', OrderQuantity: '100.000', PurchaseOrderItem: '00010' }] } })
    const newer = "/PurchaseOrder?$filter=PurchaseOrder eq '4500000003'&$expand=_PurchaseOrderItem"
    expect((await get(ORDERS, newer)).body.value).toMatchObject([{ PurchaseOrderDate: null, _PurchaseOrderItem: [{ NetPriceAmount: 45.125, OrderQuantity: 3 }] }])
    expect((await get(ORDERS, newer, { ...signed(), accept: 'application/json;IEEE754Compatible=true' })).body.value).toMatchObject([{ _PurchaseOrderItem: [{ NetPriceAmount: '45.125', OrderQuantity: '3.000' }] }])
    expect((await get(PARTNERS, "/A_BusinessPartner('17300002')")).body.d.LastChangeDate).toBe('00000000')
    // who does not ask for JSON gets something else
    expect((await get(PARTNERS, '/A_BusinessPartner', { ...signed(), accept: '*/*' })).headers.get('content-type')).toContain('atom+xml')
  })
  it('a field that is not there, a literal of another kind and a filter that nobody understands are refused', async () => {
    for (const query of [
      '$filter=Nobody eq 1', "$filter=SalesOrderDate ge '2027-03-01'", '$filter=SalesOrderDate ge 2027-03-01', "$filter=SalesOrder eq '1' or", "$filter=(SalesOrder eq '1'", "$filter=SalesOrder like '1'", "$filter=to_Item/Material eq 'TG11'", "$filter=SalesOrder eq '12345678901'", '$select=Nobody', '$expand=to_Nobody', '$orderby=Nobody', '$orderby=SalesOrder up', '$top=many', 'filter=x',
      "$filter=LastChangeDateTime ge datetime'2027-03-01T00:00:00'",
    ]) expect([query, (await get(SALES, `/A_SalesOrder?${query}`)).status]).toEqual([query, 400])
    expect((await get(ORDERS, "/PurchaseOrder?$filter=PurchaseOrderDate ge datetime'2027-03-01T00:00:00'")).status).toBe(400)
    expect((await get(ORDERS, '/PurchaseOrder?$filter=PurchaseOrderDate ge 2027-03-05')).body.value).toHaveLength(1)
    for (const path of ['/A_Nobody', "/A_SalesOrder('9')", '/A_BusinessPartner', '/../x']) expect([path, (await get(SALES, path)).status]).toEqual([path, 404])
    expect((await get(INVOICES, "/A_SupplierInvoice('5105600101')")).status).toBe(400)
  })
  it('capitals count in a filter, and "and" binds more than "or"', async () => {
    const names = async (filter: string) => (await get(PARTNERS, `/A_BusinessPartner?$select=BusinessPartner&$filter=${encodeURIComponent(filter)}`)).body.d.results.map((one: any) => one.BusinessPartner)
    expect(await names("substringof('kern',BusinessPartnerFullName)")).toEqual([])
    expect(await names("substringof('Kern',BusinessPartnerFullName)")).toEqual(['17300001'])
    expect(await names("substringof('O''Hara',BusinessPartnerFullName)")).toEqual(['17300003'])
    expect(await names("SearchTerm1 eq 'KERN' or SearchTerm1 eq 'KANDA' and Customer eq 'x'")).toEqual(['17300001'])
    expect(await names("(SearchTerm1 eq 'KERN' or SearchTerm1 eq 'KANDA') and BusinessPartnerIsBlocked eq false")).toEqual(['17300001', '17300002'])
    expect(await names("LastChangeDate ge datetime'2027-02-01T00:00:00'")).toEqual(['17300001', '17100001'])
    expect(await names("Customer ne ''")).toEqual(['17100001', '9980000001'])
  })
  it('a long list comes in pages, with the address of the next one', async () => {
    apps.fault({ fault: 'small_pages', size: 2, times: 10, service: 'sap' })
    const first = await get(PARTNERS, '/A_BusinessPartner?$orderby=BusinessPartner desc')
    expect(first.body.d.results).toHaveLength(2)
    const rest = await ask(first.body.d.__next, 'GET', undefined, signed())
    expect(rest.body.d.results.map((one: any) => one.BusinessPartner)).toEqual(['17300002', '17300001'])
  })
})

describe('changes', () => {
  it('a record with a version is changed only with it, and an old one is refused', async () => {
    const path = "/A_SalesOrder('2')"
    const old = await etag(SALES, path)
    expect((await change(SALES, 'PATCH', path, { DeliveryBlockReason: '' })).status).toBe(428)
    expect((await change(SALES, 'PATCH', path, { DeliveryBlockReason: '' }, { 'if-match': old })).status).toBe(204)
    expect((await change(SALES, 'PATCH', path, { DeliveryBlockReason: '02' }, { 'if-match': old })).status).toBe(412)
    expect((await change(SALES, 'DELETE', path, undefined, { 'if-match': old })).status).toBe(412)
    expect(await change(SALES, 'PATCH', path, { TotalNetAmount: '1' }, { 'if-match': '*' })).toMatchObject({ status: 400 })
    expect(await change(SALES, 'PATCH', path, { DeliveryBlockReason: 'ZZ' }, { 'if-match': '*' })).toMatchObject({ status: 400 })
    expect((await change(SALES, 'DELETE', path, undefined, { 'if-match': '*' })).status).toBe(204)
    expect(state().sales_items.every((one: any) => one.SalesOrder === '1')).toBeTrue()
    expect((await change(SALES, 'DELETE', "/A_SalesOrder('1')", undefined, { 'if-match': '*' })).body.error.message.value).toContain('subsequent documents')
  })
  it('an address is checked, and no invoice is changed by its fields', async () => {
    const path = "/A_BusinessPartnerAddress(BusinessPartner='17300001',AddressID='26001')"
    expect(said(await change(PARTNERS, 'PATCH', path, { PostalCode: '123' }, { 'if-match': '*' }))).toContain('must have the length 5')
    expect(said(await change(PARTNERS, 'PATCH', path, { Country: 'XX' }, { 'if-match': '*' }))).toContain('not defined')
    expect((await change(PARTNERS, 'PATCH', path, { CityName: 'Köln' }, { 'if-match': '*' })).status).toBe(204)
    expect(state().partners[0].LastChangeDate).toBe('2027-03-31')
    expect((await change(INVOICES, 'PATCH', KEY, { PaymentBlockingReason: '' }, { 'if-match': '*' })).status).toBe(405)
  })
  it('an amount is a text with the places of its currency, and an invoice adds up', async () => {
    const post = (more: Record<string, unknown>) => change(INVOICES, 'POST', '/A_SupplierInvoice', { ...INVOICE, ...more })
    for (const [more, words] of [
      [{ InvoiceGrossAmount: 119 }, "'InvoiceGrossAmount'"], [{ InvoiceGrossAmount: '119.01' }, 'Balance not zero: 0.01 EUR'], [{ InvoiceGrossAmount: '119.001' }, 'too many decimal places'], [{ PostingDate: '2025-01-31T00:00:00' }, 'is not open'], [{ PostingDate: '2027-03-31' }, "'PostingDate'"], [{ InvoicingParty: '17100001' }, 'Supplier 17100001 is not defined'],
      [{ CompanyCode: '9' }, 'Company code 9'], [{ DocumentCurrency: 'JPY' }, 'currency'], [{ Nobody: 'x' }, 'Nobody not found'], [{ SupplierInvoiceIDByInvcgParty: 'x'.repeat(17) }, '16 are the most'], [{ to_SuplrInvcItemPurOrdRef: [{ ...LINE, PurchaseOrderItem: '30' }] }, 'does not exist'], [{ to_SuplrInvcItemPurOrdRef: [{ ...LINE, PurchaseOrderQuantityUnit: 'KG' }] }, 'Unit KG'], [{ to_SuplrInvcItemPurOrdRef: [{ ...LINE, TaxCode: 'ZZ' }] }, 'Tax code ZZ'],
    ] as const) {
      const answer = await post(more)
      expect([answer.status, said(answer)]).toEqual([400, expect.stringContaining(words)])
    }
    expect(state().invoices).toHaveLength(1)
    // one that is parked may be wrong
    expect((await post({ InvoiceGrossAmount: '119.01', SupplierInvoiceStatus: 'A' })).body.d).toMatchObject({ SupplierInvoiceStatus: 'A', InvoiceGrossAmount: '119.01' })
  })
  it('SAP posts an invoice that is there already a second time', async () => {
    for (let count = 0; count < 2; count++) expect((await change(INVOICES, 'POST', '/A_SupplierInvoice', INVOICE)).status).toBe(201)
    expect(state().invoices.filter((one: any) => one.SupplierInvoiceIDByInvcgParty === 'RE-1')).toHaveLength(2)
  })
  it('an invoice is cancelled once, with a second document, and only a parked one is deleted', async () => {
    const query = "SupplierInvoice='5105600101'&FiscalYear='2027'"
    expect((await change(INVOICES, 'POST', `/Cancel?${query}&ReversalReason='01'`)).status).toBe(428)
    expect(said(await change(INVOICES, 'POST', `/Cancel?${query}&ReversalReason='77'`, undefined, { 'if-match': '*' }))).toContain('Reversal reason 77')
    expect((await change(INVOICES, 'POST', `/Cancel?${query}`, undefined, { 'if-match': '*' })).status).toBe(400)
    expect((await change(INVOICES, 'POST', '/Cancel?SupplierInvoice=5105600101', undefined, { 'if-match': '*' })).status).toBe(400)
    expect(said(await change(INVOICES, 'DELETE', KEY, undefined, { 'if-match': '*' }))).toContain('Only an invoice that is parked')
    const { body } = await change(INVOICES, 'POST', `/Cancel?${query}&ReversalReason='01'&PostingDate=datetime'2027-03-31T00:00:00'`, undefined, { 'if-match': await etag(INVOICES, KEY) })
    expect(body.d.Cancel).toMatchObject({ Success: true, FiscalYear: '2027', ReverseDocument: expect.any(String) })
    expect(state().invoices.map((one: any) => [one.IsReversed, one.IsReversal, one.SupplierInvoiceIsCreditMemo])).toEqual([[true, false, ''], [false, true, 'X']])
    expect(said(await change(INVOICES, 'POST', `/Cancel?${query}&ReversalReason='01'`, undefined, { 'if-match': '*' }))).toContain('already been cancelled')
  })
  it('only a block of the check itself is released, and the answer is a good one in both cases', async () => {
    const release = async () => (await change(INVOICES, 'POST', "/Release?SupplierInvoice='5105600101'&FiscalYear='2027'&DiscountDaysHaveToBeShifted=false", undefined, { 'if-match': '*' })).body.d.Release.Success
    await apps.do('sap', 'invoice', { invoice: 'RE-2027-0042', block: 'A' })
    expect(await release()).toBeFalse()
    await apps.do('sap', 'invoice', { invoice: '5105600101', blocked_by_the_check: true })
    expect([await release(), await release()]).toEqual([true, false])
  })
  it('goods fit their order, change the stock, and are cancelled once', async () => {
    const post = (line: Record<string, unknown>, more: Record<string, unknown> = {}) => change(GOODS, 'POST', '/A_MaterialDocumentHeader', { ...RECEIPT, ...more, to_MaterialDocumentItem: [{ ...GOODS_LINE, ...line }] })
    for (const [line, words] of [[{ QuantityInEntryUnit: '10.5' }, 'exceeded by 0.5 PC'], [{ PurchaseOrderItem: '20', EntryUnit: 'H' }, 'No goods receipt is possible'], [{ PurchaseOrder: '4500000003' }, 'No goods receipt is possible'], [{ Material: '4711' }, 'not the one of the order'], [{ EntryUnit: 'KG' }, 'Unit KG'], [{ QuantityInEntryUnit: '0' }, 'Enter a quantity'], [{ GoodsMovementType: '561' }, 'movement type 101']] as const) expect(said(await post(line))).toContain(words)
    const { MaterialDocument: document } = (await post({})).body.d
    const free = () => state().stock[0].MatlWrhsStkQtyInMatlBaseUnit
    expect(free()).toBe('50')
    const cancel = () => change(GOODS, 'POST', `/Cancel?MaterialDocumentYear='2027'&MaterialDocument='${document}'`)
    expect((await cancel()).body.d).toMatchObject({ MaterialDocument: expect.not.stringMatching(document) })
    expect([free(), state().goods.map((one: any) => [one.GoodsMovementType, one.GoodsMovementIsCancelled])]).toEqual(['42', [['101', true], ['102', false]]])
    expect(said(await cancel())).toContain('already been cancelled')
  })
  it('a colleague posts goods too, and hears the same refusals', async () => {
    expect(await apps.do('sap', 'receive', { order: '4500000001', item: '10', quantity: '8', note: 'LS-1' })).toEqual({ document: expect.any(String) })
    expect(state().goods).toMatchObject([{ GoodsMovementType: '101', QuantityInEntryUnit: '8' }])
    await expect(Promise.resolve().then(() => apps.do('sap', 'receive', { order: '4500000001', item: '10', quantity: '8', note: 'LS-2' }))).rejects.toThrow('exceeded by 6 PC')
  })
  it('an order of a customer gets its number and its prices from SAP', async () => {
    const post = (more: Record<string, unknown>) => change(SALES, 'POST', '/A_SalesOrder', { ...SALE, ...more })
    for (const [more, words] of [[{ SalesOrganization: '9' }, 'Sales area 9 10 00'], [{ SoldToParty: '1' }, 'Sold-to party 1'], [{ SalesOrderType: 'ZZ' }, 'type ZZ'], [{ TotalNetAmount: '1' }, 'display only'], [{ to_Item: [{ Material: '000000000000000001', RequestedQuantity: '1', RequestedQuantityUnit: 'PC' }] }, 'Material 000000000000000001'], [{ ExternalDocumentID: 'x'.repeat(41) }, '40 are the most']] as const) expect(said(await post(more))).toContain(words)
    expect((await post({})).body.d).toMatchObject({ SalesOrder: '3', TotalNetAmount: '35.60', OverallSDProcessStatus: 'A', LastChangeDateTime: `/Date(${Date.parse('2027-03-31T09:00:00Z')}+0000)/` })
  })
  it('there is a file of an invoice only when it was printed', async () => {
    const file = (bill: string) => get(BILLING, `/GetPDF?BillingDocument='${bill}'`)
    expect(Buffer.from((await file('90000001')).body.d.GetPDF.BillingDocumentBinary, 'base64').toString()).toStartWith('%PDF-1.4')
    expect(said(await file('90000002'))).toContain('No output was found')
    await apps.do('sap', 'print', { invoice: '90000002' })
    expect((await file('90000002')).status).toBe(200)
    expect((await file('1')).status).toBe(404)
  })
})

it('each row that it starts with has the fields, the keys and the lengths of its set', () => {
  for (const [set, rows] of Object.entries(START)) {
    const { fields, keys } = TABLES[set]!
    for (const row of rows) {
      for (const [name, value] of Object.entries(row)) {
        expect([set, name, Object.hasOwn(fields, name)]).toEqual([set, name, true])
        if (typeof fields[name] === 'number' && typeof value === 'string') expect([set, name, value.length <= fields[name]]).toEqual([set, name, true])
      }
      for (const key of keys) expect([set, key, typeof row[key]]).toEqual([set, key, 'string'])
    }
  }
})

it('begins with the rows of a test, and refuses a field that nobody knows', () => {
  const world = apps.openWorld({ sap: { A_SalesOrder: [{ SalesOrder: '77', SoldToParty: '17100001' }] } })
  expect(world.state('sap').sales).toMatchObject([{ SalesOrder: '77' }])
  expect(world.state('sap').orders).toHaveLength(3)
  for (const start of [{ Nobody: [] }, { A_SalesOrder: {} }, { A_SalesOrder: [{ SalesOrder: '1', Nobody: 'x' }] }, { A_SalesOrder: [{ SoldToParty: '1' }] }]) expect(() => apps.openWorld({ sap: start })).toThrow()
})
