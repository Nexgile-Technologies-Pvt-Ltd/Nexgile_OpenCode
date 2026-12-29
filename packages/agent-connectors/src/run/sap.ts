/**
 * SAP S/4HANA over its OData services: partners, orders to suppliers, goods, invoices of suppliers, stock, orders of customers and invoices to them.
 *
 * - The services, each with its page: https://api.sap.com/products/SAPS4HANACloud/apis/ODATA
 * - Orders to suppliers have a new service (version 4 of OData), and systems of before have only the one of version 2:
 *   https://userapps.support.sap.com/sap/support/knowledge/en/3365110. The new one is asked first.
 * - SAP takes no key of ours that would make a second call harmless, unless an administrator has set that up. What it recommends is a number of the
 *   caller in the record: https://userapps.support.sap.com/sap/support/knowledge/en/2931385
 *
 * So everything that is made here has a number that comes from outside, and is looked for by it before it is made and after a lost answer: an invoice by
 * its number at the supplier, a goods receipt by its delivery note, and an order of a customer by the number of our attempt.
 *
 * Three traps, and what is done about them:
 *
 * - Amounts have the places of their currency: none in yen, three in dinar. One that does not fit is refused here, and nothing is rounded.
 * - A number such as "0004711" is a text. Only numbers of items lose their zeros, because SAP itself writes "00010" here and "10" there.
 * - A day that nobody has entered comes as "00000000", as null or not at all. Here it is always nothing.
 */
import { BadInput, ChangedThere } from '../calls/fill.ts'
import type { Json, JsonObject } from '../json.ts'
import { got, refusalIn, sent, textsIn } from './asking.ts'
import { isText } from './common.ts'
import { bytesOfBase64 } from './files.ts'
import type { AppFunction, FunctionParts } from './index.ts'
import { amountOf, compared, currencyOf, quantityOf } from './money.ts'
import { asDay, below, columnsOf, dayIn, dayLiteral, quoted, recordIn, rowsOf, type Shape, shaped, timeLiteral, versionOf } from './odata.ts'

const [INVOICES, ORDERS, OLDER_ORDERS, GOODS, STOCK, SALES, BILLING] = ['invoices', 'orders', 'older-orders', 'goods', 'stock', 'sales', 'billing'] as const

/** A number over there. It stands in an address between quotes, so it has no sign that could end them. */
function numberOf(value: Json | undefined, name: string, most = 10): string {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!new RegExp(`^[A-Za-z0-9_.-]{1,${most}}$`).test(text) || /^\.+$/.test(text)) throw new BadInput(`"${name}" has to be a number of SAP with at most ${most} signs, such as "4500001234".`)
  return text
}
const equal = (input: JsonObject, names: Readonly<Record<string, string>>): string[] => Object.entries(names).flatMap(([ours, theirs]) => (isText(input[ours]) ? [`${theirs} eq ${quoted(String(input[ours]).trim())}`] : []))
const flag = (input: JsonObject, ours: string, theirs: string): string[] => (typeof input[ours] === 'boolean' ? [`${theirs} eq ${input[ours]}`] : [])
const days = (input: JsonObject, theirs: string, [from, to]: readonly [string, string]): string[] => [
  ...(isText(input[from]) ? [`${theirs} ge ${dayLiteral(dayIn(input[from], from))}`] : []),
  ...(isText(input[to]) ? [`${theirs} le ${dayLiteral(dayIn(input[to], to))}`] : []),
]
function narrowed(filter: string[]): string[] {
  if (filter.length === 0) throw new BadInput('Say what to look for: nothing here narrows the search.')
  return filter
}
const some = (name: string, values: readonly string[]): string => `(${values.map((one) => `${name} eq ${quoted(one)}`).join(' or ')})`
/** So many numbers fit into one address. */
const AT_ONCE = 50
const inGroups = <T>(all: readonly T[]): T[][] => Array.from({ length: Math.ceil(all.length / AT_ONCE) }, (_, at) => all.slice(at * AT_ONCE, (at + 1) * AT_ONCE))

/** The record as it is now. A change rests on the version that somebody has read, and SAP is told the one that we have just seen. */
async function present({ ask, run }: FunctionParts, at: string, path: string, values: JsonObject): Promise<{ row: JsonObject; how: { ifVersion?: string } }> {
  const row = recordIn(await ask({ method: 'GET', at, path }, values))
  const version = versionOf(row)
  if (isText(run.version ?? undefined) && version !== null && run.version !== version) throw new ChangedThere('The record in SAP S/4HANA has changed since it was read.')
  return { row, how: version === null ? {} : { ifVersion: version } }
}
/** What a function of SAP gives back, such as "Cancel". Some releases name it, and some do not. */
const givenBy = (value: Json | undefined, name: string): JsonObject => { const d = recordIn({ value }); return typeof d[name] === 'object' && d[name] !== null ? (d[name] as JsonObject) : d }

// ── Partners ────────────────────────────────────────────────────────────────────────────────

const PARTNER: Shape = { partner: 'BusinessPartner', name: 'BusinessPartnerFullName', category: 'BusinessPartnerCategory', supplier: 'Supplier', customer: 'Customer', searchTerm: 'SearchTerm1', isBlocked: 'BusinessPartnerIsBlocked:yes', madeOn: 'CreationDate:day', changedOn: 'LastChangeDate:day' }
const ADDRESS: Shape = { address: 'AddressID', street: 'StreetName', houseNumber: 'HouseNumber', postalCode: 'PostalCode', city: 'CityName', region: 'Region', country: 'Country' }
const BANK: Shape = { iban: 'IBAN', account: 'BankAccount', bank: 'BankNumber', bankName: 'BankName', bankCountry: 'BankCountryKey', holder: 'BankAccountHolderName' }
const TAX: Shape = { type: 'BPTaxType', number: 'BPTaxNumber' }

const findPartners: AppFunction = async (parts) => {
  const { input } = parts
  const words = isText(input.words) ? input.words.split(/[\s\p{Cc}]+/u).filter((one) => one !== '') : []
  if (words.length > 10) throw new BadInput('These are more than 10 words.')
  const filter = [
    // SAP minds capitals in a name, and writes the search term in capitals
    ...words.map((one) => `(substringof(${quoted(one)},BusinessPartnerFullName) or substringof(${quoted(one.toUpperCase())},SearchTerm1))`),
    ...equal(input, { supplier: 'Supplier', customer: 'Customer' }),
    ...flag(input, 'isBlocked', 'BusinessPartnerIsBlocked'),
    ...(input.only === 'suppliers' ? ["Supplier ne ''"] : input.only === 'customers' ? ["Customer ne ''"] : []),
    ...(isText(input.changedSince) ? [`LastChangeDate ge ${dayLiteral(dayIn(input.changedSince, 'changedSince'))}`] : []),
  ]
  if (isText(input.taxNumber)) {
    // people write it with spaces and points, and SAP keeps it without
    const rows = await rowsOf(parts, { set: 'A_BusinessPartnerTaxNumber', select: ['BusinessPartner'], filter: [`BPTaxNumber eq ${quoted(input.taxNumber.replace(/[\s.-]/g, ''))}`] }, AT_ONCE)
    const numbers = [...new Set(rows.map((one) => String(one.BusinessPartner)))].slice(0, AT_ONCE)
    if (numbers.length === 0) return { partners: [] }
    filter.push(some('BusinessPartner', numbers))
  }
  const rows = await rowsOf(parts, { set: 'A_BusinessPartner', select: columnsOf(PARTNER), filter: narrowed(filter), order: 'BusinessPartner' }, parts.limit)
  return { partners: rows.map((row) => shaped(row, PARTNER)) }
}

const readPartner: AppFunction = async (parts) => {
  const value = await got(parts, "/A_BusinessPartner('{partner}')", { values: { partner: numberOf(parts.input.partner, 'partner') }, query: { $expand: 'to_BusinessPartnerAddress/to_EmailAddress,to_BusinessPartnerAddress/to_PhoneNumber,to_BusinessPartnerTax,to_BusinessPartnerBank' } })
  const row = recordIn({ value })
  return {
    ...shaped(row, PARTNER), version: versionOf(row),
    addresses: below(row, 'to_BusinessPartnerAddress').map((one) => ({ ...shaped(one, ADDRESS), mails: textsIn(below(one, 'to_EmailAddress').map((each) => each.EmailAddress!)), phones: textsIn(below(one, 'to_PhoneNumber').map((each) => each.InternationalPhoneNumber ?? each.PhoneNumber!)) })),
    taxNumbers: below(row, 'to_BusinessPartnerTax').map((one) => shaped(one, TAX)),
    banks: below(row, 'to_BusinessPartnerBank').map((one) => shaped(one, BANK)),
  }
}

/** What an input says of a record, by the names of SAP. `null` empties a field. */
const written = (input: JsonObject, shape: Shape): JsonObject => Object.fromEntries(Object.entries(shape).flatMap(([ours, theirs]): Array<[string, Json]> => {
  const [name, kind] = theirs.split(':') as [string, string?]
  const value = input[ours]
  return value === undefined ? [] : [[name, kind === 'day' ? (value === null ? null : asDay(dayIn(value, ours))) : (value ?? '')]]
}))
/** Whether the record says what was written. */
const isWritten = (row: JsonObject, input: JsonObject, shape: Shape): boolean => {
  const there = shaped(row, shape)
  return Object.keys(shape).every((name) => input[name] === undefined || (there[name] ?? null) === (input[name] === '' ? null : input[name]))
}
/** A change of the fields of one record, and whether it was made. */
function changing(at: string | undefined, path: string, keys: Readonly<Record<string, string>>, one: string, shape: Shape): { change: AppFunction; changed: AppFunction } {
  const keysOf = (input: JsonObject): JsonObject => Object.fromEntries(Object.entries(keys).map(([ours]) => [ours, numberOf(input[ours], ours)]))
  const place = { ...(at !== undefined && { at }) }
  return {
    change: async (parts) => {
      const values = written(parts.input, shape)
      if (Object.keys(values).length === 0) throw new BadInput('Say what is to be changed.')
      const { how } = await present(parts, at ?? 'api', path, keysOf(parts.input))
      await sent(parts, 'PATCH', path, { ...place, values: keysOf(parts.input), body: values, how })
      return keysOf(parts.input)
    },
    changed: async (parts) => {
      const row = recordIn(await parts.ask({ method: 'GET', ...place, path }, keysOf(parts.input)))
      return { found: isWritten(row, parts.input, shape) ? [{ [one]: parts.input[one]! }] : [] }
    },
  }
}
const { address: _, ...IN_ADDRESS } = ADDRESS
const partnerAddress = changing(undefined, "/A_BusinessPartnerAddress(BusinessPartner='{partner}',AddressID='{address}')", { partner: 'BusinessPartner', address: 'AddressID' }, 'address', IN_ADDRESS)

// ── Orders to suppliers ─────────────────────────────────────────────────────────────────────

const ORDER: Shape = { order: 'PurchaseOrder', type: 'PurchaseOrderType', company: 'CompanyCode', supplier: 'Supplier', organization: 'PurchasingOrganization', group: 'PurchasingGroup', orderedOn: 'PurchaseOrderDate:day', currency: 'DocumentCurrency', paymentTerms: 'PaymentTerms', changedAt: 'LastChangeDateTime:time' }
const ORDER_ITEM: Shape = {
  item: 'PurchaseOrderItem:item', text: 'PurchaseOrderItemText', material: 'Material', supplierMaterial: 'SupplierMaterialNumber', plant: 'Plant', storageLocation: 'StorageLocation', quantity: 'OrderQuantity:number', unit: 'PurchaseOrderQuantityUnit', price: 'NetPriceAmount:amount', priceFor: 'NetPriceQuantity:number', priceUnit: 'OrderPriceUnit',
  taxCode: 'TaxCode', isCompletelyDelivered: 'IsCompletelyDelivered:yes', isFinallyInvoiced: 'IsFinallyInvoiced:yes', needsGoodsReceipt: 'GoodsReceiptIsExpected:yes', invoiceNeedsGoodsReceipt: 'InvoiceIsGoodsReceiptBased:yes',
}
const ordered = (row: JsonObject, items?: string): JsonObject => ({
  ...shaped(row, ORDER), isDeleted: isText(row.PurchasingDocumentDeletionCode), needsApproval: row.ReleaseIsNotCompleted === true,
  ...(items !== undefined && { items: below(row, items).map((one) => ({ ...shaped(one, ORDER_ITEM, one.DocumentCurrency ?? row.DocumentCurrency), isDeleted: isText(one.PurchasingDocumentDeletionCode) })) }),
})
/** Systems of before do not have the new service, and say it with one of these. Nothing else is asked by a number alone, so it can mean nothing else. */
const isNoService = (error: unknown): boolean => ['not_found', 'not_allowed'].includes(refusalIn(error) ?? '')
interface OrderQuestion { filter: string[]; since?: string; withItems?: boolean; order?: string }
async function ordersOf(parts: FunctionParts, { filter, since, withItems = false, order = 'PurchaseOrder desc' }: OrderQuestion, most: number): Promise<JsonObject[]> {
  try {
    const found: JsonObject[] = []
    const all = [...filter.map((one) => one.replace(/datetime'(\d{4}-\d\d-\d\d)T00:00:00'/g, '$1')), ...(since === undefined ? [] : [`LastChangeDateTime ge ${new Date(since).toISOString().replace(/\.\d{3}Z$/, 'Z')}`])]
    const query = { $filter: all.join(' and '), $orderby: order, $top: String(most + 1), ...(withItems && { $expand: '_PurchaseOrderItem' }) }
    for (let link: string | undefined; ; ) {
      const { value } = link === undefined
        ? await parts.ask({ method: 'GET', at: ORDERS, path: '/PurchaseOrder', query: Object.fromEntries(Object.keys(query).map((name) => [name, `\${input.${name.slice(1)}}`])), headers: EXACT }, Object.fromEntries(Object.entries(query).map(([name, one]) => [name.slice(1), one])))
        : await parts.ask({ method: 'GET', at: ORDERS, path: '/PurchaseOrder', headers: EXACT }, {}, { link })
      const { value: rows, '@odata.nextLink': next } = value as { value: JsonObject[]; '@odata.nextLink'?: string }
      if (!Array.isArray(rows)) throw new TypeError('no orders')
      found.push(...rows)
      if (!isText(next) || rows.length === 0 || found.length > most) return found.map((row) => ordered(row, withItems ? '_PurchaseOrderItem' : undefined))
      link = next
    }
  } catch (error) {
    if (!isNoService(error)) throw error
  }
  const columns = [...columnsOf(ORDER), 'PurchasingDocumentDeletionCode', 'ReleaseIsNotCompleted']
  const rows = await rowsOf(parts, { at: OLDER_ORDERS, set: 'A_PurchaseOrder', ...(withItems ? { expand: 'to_PurchaseOrderItem' } : { select: columns }), filter: [...filter, ...(since === undefined ? [] : [`LastChangeDateTime ge ${timeLiteral(since)}`])], order }, most)
  return rows.map((row) => ordered(row, withItems ? 'to_PurchaseOrderItem' : undefined))
}
/** Version 4 of OData writes an amount as a number, unless it is asked for a text. */
const EXACT = { Accept: 'application/json;IEEE754Compatible=true' }

const findOrders: AppFunction = async (parts) => {
  const { input } = parts
  const filter = [...equal(input, { supplier: 'Supplier', company: 'CompanyCode', organization: 'PurchasingOrganization', group: 'PurchasingGroup' }), ...days(input, 'PurchaseOrderDate', ['orderedFrom', 'orderedTo'])]
  const since = isText(input.changedSince) ? input.changedSince : undefined
  if (since === undefined) narrowed(filter)
  return { orders: await ordersOf(parts, { filter, ...(since !== undefined && { since }) }, parts.limit) }
}
const readOrder: AppFunction = async (parts) => {
  const order = numberOf(parts.input.order, 'order')
  const [found] = await ordersOf(parts, { filter: [`PurchaseOrder eq ${quoted(order)}`], withItems: true }, 1)
  if (!found) throw new BadInput(`SAP S/4HANA has no order "${order}", or the account of the connection may not see it.`)
  return found
}

// ── Goods ───────────────────────────────────────────────────────────────────────────────────

const MOVEMENT: Shape = {
  document: 'MaterialDocument', year: 'MaterialDocumentYear', item: 'MaterialDocumentItem:item', type: 'GoodsMovementType', material: 'Material', plant: 'Plant', storageLocation: 'StorageLocation', batch: 'Batch', quantity: 'QuantityInEntryUnit:number', unit: 'EntryUnit', supplier: 'Supplier', order: 'PurchaseOrder', orderItem: 'PurchaseOrderItem:item',
  isCancelled: 'GoodsMovementIsCancelled:yes', cancels: 'ReversedMaterialDocument',
}
const HEADER = 'to_MaterialDocumentHeader'
const movements = (parts: FunctionParts, filter: string[], most: number): Promise<JsonObject[]> => rowsOf(parts, { at: GOODS, set: 'A_MaterialDocumentItem', select: [...columnsOf(MOVEMENT), ...['PostingDate', 'ReferenceDocument'].map((one) => `${HEADER}/${one}`)], expand: HEADER, filter, order: 'MaterialDocumentYear desc,MaterialDocument desc,MaterialDocumentItem asc' }, most)
const moved = (row: JsonObject): JsonObject => ({ ...shaped(row, MOVEMENT), ...shaped((row[HEADER] ?? {}) as JsonObject, { postedOn: 'PostingDate:day', deliveryNote: 'ReferenceDocument' }) })
const findMovements: AppFunction = async (parts) => {
  const { input } = parts
  const filter = [...equal(input, { order: 'PurchaseOrder', document: 'MaterialDocument', year: 'MaterialDocumentYear', material: 'Material', plant: 'Plant', type: 'GoodsMovementType', deliveryNote: `${HEADER}/ReferenceDocument` }), ...days(input, `${HEADER}/PostingDate`, ['postedFrom', 'postedTo'])]
  return { movements: (await movements(parts, narrowed(filter), parts.limit)).map(moved) }
}

interface Line extends JsonObject { quantity: string; unit: string }
const linesOf = (input: JsonObject, name = 'lines'): Line[] => (Array.isArray(input[name]) ? (input[name] as Line[]) : [])
/** The items of an order that this delivery note has brought already. What was cancelled does not count. */
async function received(parts: FunctionParts): Promise<JsonObject[]> {
  const { input } = parts
  const [order, note] = [numberOf(input.order, 'order'), String(input.deliveryNote).trim()]
  const rows = (await movements(parts, [`PurchaseOrder eq ${quoted(order)}`, `${HEADER}/ReferenceDocument eq ${quoted(note)}`, "GoodsMovementType eq '101'"], 1_000)).map(moved)
  const wanted = new Set(linesOf(input).map(({ orderItem }) => String(orderItem).replace(/^0+(?=.)/, '')))
  return rows.filter((one) => one.isCancelled !== true && wanted.has(String(one.orderItem)))
}
const receive: AppFunction = async (parts) => {
  const { input, now } = parts
  const lines = linesOf(input)
  if (lines.length === 0) throw new BadInput('"lines" is empty: say what has arrived.')
  const today = now().toISOString().slice(0, 10)
  const [first] = await received(parts)
  if (first) throw new BadInput(`The delivery note "${String(input.deliveryNote)}" is posted for this item of the order already: material document ${String(first.document)} of ${String(first.year)}. Nothing was posted.`)
  const body: JsonObject = {
    // 01: goods receipt for an order to a supplier
    GoodsMovementCode: '01', PostingDate: asDay(isText(input.postedOn) ? dayIn(input.postedOn, 'postedOn') : today), DocumentDate: asDay(isText(input.deliveredOn) ? dayIn(input.deliveredOn, 'deliveredOn') : today), ReferenceDocument: String(input.deliveryNote).trim(),
    ...(isText(input.text) && { MaterialDocumentHeaderText: input.text }),
    to_MaterialDocumentItem: lines.map((one) => ({
      GoodsMovementType: '101', GoodsMovementRefDocType: 'B', PurchaseOrder: numberOf(input.order, 'order'), PurchaseOrderItem: numberOf(one.orderItem, 'orderItem', 5), QuantityInEntryUnit: quantityOf(one.quantity, 'quantity'), EntryUnit: one.unit,
      ...Object.fromEntries(Object.entries({ material: 'Material', plant: 'Plant', storageLocation: 'StorageLocation', batch: 'Batch', text: 'MaterialDocumentItemText' }).flatMap(([ours, theirs]) => (isText(one[ours]) ? [[theirs, one[ours]]] : []))),
      ...(one.isLast === true && { IsCompletelyDelivered: true }),
    })),
  }
  return shaped(recordIn(await sent(parts, 'POST', '/A_MaterialDocumentHeader', { at: GOODS, body })), { document: 'MaterialDocument', year: 'MaterialDocumentYear' })
}
const goodsReceived: AppFunction = async (parts) => {
  const found = await received(parts)
  const documents = [...new Map(found.map((one) => [`${String(one.document)}/${String(one.year)}`, { document: one.document!, year: one.year! }])).values()]
  return { found: documents }
}
const cancelMovement: AppFunction = async (parts) => {
  const [document, year] = [numberOf(parts.input.document, 'document'), numberOf(parts.input.year, 'year', 4)]
  const rows = await movements(parts, [`MaterialDocument eq ${quoted(document)}`, `MaterialDocumentYear eq ${quoted(year)}`], 1_000)
  if (rows.length === 0) throw new BadInput(`SAP S/4HANA has no material document ${document} of ${year}, or the account of the connection may not see it.`)
  if (rows.every((one) => one.GoodsMovementIsCancelled === true)) throw new BadInput(`The material document ${document} of ${year} is cancelled already.`)
  const { value } = await sent(parts, 'POST', '/Cancel', { at: GOODS, query: { MaterialDocument: quoted(document), MaterialDocumentYear: quoted(year), ...(isText(parts.input.postedOn) && { PostingDate: dayLiteral(dayIn(parts.input.postedOn, 'postedOn')) }) } })
  return { document, year, ...shaped(givenBy(value, 'Cancel'), { cancelledBy: 'MaterialDocument', cancelledYear: 'MaterialDocumentYear' }) }
}
const movementCancelled: AppFunction = async (parts) => {
  const [document, year] = [numberOf(parts.input.document, 'document'), numberOf(parts.input.year, 'year', 4)]
  const [one] = await movements(parts, [`ReversedMaterialDocument eq ${quoted(document)}`, `ReversedMaterialDocumentYear eq ${quoted(year)}`], 1)
  return { found: one ? [{ document, year, cancelledBy: one.MaterialDocument!, cancelledYear: one.MaterialDocumentYear! }] : [] }
}

const IN_STOCK: Shape = { material: 'Material', plant: 'Plant', storageLocation: 'StorageLocation', batch: 'Batch', kind: 'InventoryStockType', quantity: 'MatlWrhsStkQtyInMatlBaseUnit:number', unit: 'MaterialBaseUnit', supplier: 'Supplier', customer: 'Customer', salesOrder: 'SDDocument', salesOrderItem: 'SDDocumentItem:item' }
const readStock: AppFunction = async (parts) => {
  const filter = equal(parts.input, { material: 'Material', plant: 'Plant', storageLocation: 'StorageLocation', batch: 'Batch' })
  const rows = await rowsOf(parts, { at: STOCK, set: 'A_MatlStkInAcctMod', select: columnsOf(IN_STOCK), filter: narrowed(filter), order: 'Material,Plant,StorageLocation,Batch,InventoryStockType' }, parts.limit)
  return { stock: rows.map((row) => shaped(row, IN_STOCK)) }
}

// ── Invoices of suppliers ───────────────────────────────────────────────────────────────────

const INVOICE: Shape = {
  invoice: 'SupplierInvoice', year: 'FiscalYear', company: 'CompanyCode', supplier: 'InvoicingParty', number: 'SupplierInvoiceIDByInvcgParty', invoicedOn: 'DocumentDate:day', postedOn: 'PostingDate:day', currency: 'DocumentCurrency', total: 'InvoiceGrossAmount:amount', text: 'DocumentHeaderText', paymentTerms: 'PaymentTerms', dueFrom: 'DueCalculationBaseDate:day',
  paymentBlock: 'PaymentBlockingReason', paymentReference: 'PaymentReference', cancelledBy: 'ReverseDocument',
}
const INVOICE_ITEM: Shape = { item: 'SupplierInvoiceItem:item', order: 'PurchaseOrder', orderItem: 'PurchaseOrderItem:item', plant: 'Plant', text: 'SupplierInvoiceItemText', quantity: 'QuantityInPurchaseOrderUnit:number', unit: 'PurchaseOrderQuantityUnit', amount: 'SupplierInvoiceItemAmount:amount', taxCode: 'TaxCode' }
const ACCOUNT_ITEM: Shape = { item: 'SupplierInvoiceItem:item', account: 'GLAccount', costCenter: 'CostCenter', profitCenter: 'ProfitCenter', text: 'SupplierInvoiceItemText', amount: 'SupplierInvoiceItemAmount:amount', taxCode: 'TaxCode' }
const INVOICE_TAX: Shape = { taxCode: 'TaxCode', amount: 'TaxAmount:amount' }
/** https://api.sap.com/api/API_SUPPLIERINVOICE_PROCESS_SRV/schema, `SupplierInvoiceStatus`. */
const [POSTED, PARKED] = [['', '4', '5'], ['A', 'B', 'C', 'E']]
const stateOf = (row: JsonObject): string => {
  if (row.IsReversed === true) return 'cancelled'
  const code = String(row.SupplierInvoiceStatus ?? '').trim()
  return POSTED.includes(code) ? 'posted' : PARKED.includes(code) ? 'parked' : code === '2' ? 'deleted' : code === '3' ? 'has_errors' : 'entered'
}
const isCredit = (row: JsonObject): boolean => ['X', 'true'].includes(String(row.SupplierInvoiceIsCreditMemo))
const MORE = ['SupplierInvoiceStatus', 'SupplierInvoiceIsCreditMemo', 'IsReversed', 'IsReversal']
const invoiced = (row: JsonObject): JsonObject => ({ ...shaped(row, INVOICE, row.DocumentCurrency), state: stateOf(row), isCreditNote: isCredit(row) })
const KEY = "/A_SupplierInvoice(SupplierInvoice='{invoice}',FiscalYear='{year}')"
const keyOf = (input: JsonObject): { invoice: string; year: string } => ({ invoice: numberOf(input.invoice, 'invoice'), year: numberOf(input.year, 'year', 4) })
const invoiceRows = (parts: FunctionParts, filter: string[], most: number): Promise<JsonObject[]> => rowsOf(parts, { at: INVOICES, set: 'A_SupplierInvoice', select: [...columnsOf(INVOICE), ...MORE], filter, order: 'FiscalYear desc,SupplierInvoice desc' }, most)

const findInvoices: AppFunction = async (parts) => {
  const { input } = parts
  const filter = [...equal(input, { supplier: 'InvoicingParty', number: 'SupplierInvoiceIDByInvcgParty', company: 'CompanyCode' }), ...days(input, 'DocumentDate', ['invoicedFrom', 'invoicedTo']), ...days(input, 'PostingDate', ['postedFrom', 'postedTo'])]
  if (isText(input.state)) filter.push(some('SupplierInvoiceStatus', input.state === 'parked' ? PARKED : POSTED))
  // whether one is cancelled stands beside its state, and SAP does not say that somebody can ask for it
  const wanted = (rows: JsonObject[]) => rows.filter((row) => !isText(input.state) || stateOf(row) === input.state).map(invoiced)
  if (!isText(input.order)) {
    const rows = await invoiceRows(parts, narrowed(filter), parts.limit)
    return { invoices: wanted(rows), more: rows.length > parts.limit }
  }
  const rows = await rowsOf(parts, { at: INVOICES, set: 'A_SuplrInvcItemPurOrdRef', select: ['SupplierInvoice', 'FiscalYear'], filter: [`PurchaseOrder eq ${quoted(numberOf(input.order, 'order'))}`] }, 1_000)
  const keys = [...new Map(rows.map((one) => [`${String(one.FiscalYear)}/${String(one.SupplierInvoice)}`, one])).values()]
  const found: JsonObject[] = []
  for (const group of inGroups(keys)) found.push(...(await invoiceRows(parts, [...filter, `(${group.map((one) => `(SupplierInvoice eq ${quoted(String(one.SupplierInvoice))} and FiscalYear eq ${quoted(String(one.FiscalYear))})`).join(' or ')})`], AT_ONCE)))
  return { invoices: wanted(found) }
}
const readInvoice: AppFunction = async (parts) => {
  const row = recordIn({ value: await got(parts, KEY, { at: INVOICES, values: keyOf(parts.input), query: { $expand: 'to_SuplrInvcItemPurOrdRef,to_SupplierInvoiceItemGLAcct,to_SupplierInvoiceTax' } }) })
  const all = (name: string, shape: Shape) => below(row, name).map((one) => shaped(one, shape, one.DocumentCurrency ?? row.DocumentCurrency))
  return { ...invoiced(row), version: versionOf(row), lines: all('to_SuplrInvcItemPurOrdRef', INVOICE_ITEM), accounts: all('to_SupplierInvoiceItemGLAcct', ACCOUNT_ITEM), taxes: all('to_SupplierInvoiceTax', INVOICE_TAX) }
}

/** Those with the same number of this supplier that count: not the cancelled ones, and not what cancels one. */
async function sameNumber(parts: FunctionParts): Promise<JsonObject[]> {
  const { input } = parts
  const rows = await invoiceRows(parts, [`InvoicingParty eq ${quoted(numberOf(input.supplier, 'supplier'))}`, `SupplierInvoiceIDByInvcgParty eq ${quoted(String(input.number).trim())}`, `CompanyCode eq ${quoted(numberOf(input.company, 'company', 4))}`], 100)
  return rows.filter((row) => !['cancelled', 'deleted'].includes(stateOf(row)) && row.IsReversal !== true && isCredit(row) === (input.isCreditNote === true))
}
/** The same day and the same amount: this one, and no other with a number that the supplier uses each year. */
const isThis = (input: JsonObject) => (row: JsonObject): boolean => {
  const { invoicedOn, currency, total } = invoiced(row)
  return invoicedOn === input.invoicedOn && currency === String(input.currency).toUpperCase() && isText(total) && compared(total, String(input.total)) === 0
}
const post = (isParked: boolean): AppFunction => async (parts) => {
  const { input, now } = parts
  const currency = currencyOf(input.currency)
  const [lines, accounts, taxes] = [linesOf(input), linesOf(input, 'accounts'), linesOf(input, 'taxes')]
  if (lines.length + accounts.length === 0) throw new BadInput('Say what the invoice is for: "lines" for items of an order, "accounts" for what has none.')
  const company = numberOf(input.company, 'company', 4)
  const money = (value: Json | undefined, name: string) => ({ DocumentCurrency: currency, SupplierInvoiceItemAmount: amountOf(value, currency, name) })
  const common = (one: JsonObject, at: number) => ({ SupplierInvoiceItem: String(at + 1), ...(isText(one.taxCode) && { TaxCode: one.taxCode }), ...(isText(one.text) && { SupplierInvoiceItemText: one.text }) })
  const body: JsonObject = {
    CompanyCode: company, InvoicingParty: numberOf(input.supplier, 'supplier'), SupplierInvoiceIDByInvcgParty: String(input.number).trim(), DocumentDate: asDay(dayIn(input.invoicedOn, 'invoicedOn')), PostingDate: asDay(isText(input.postedOn) ? dayIn(input.postedOn, 'postedOn') : now().toISOString().slice(0, 10)),
    DocumentCurrency: currency, InvoiceGrossAmount: amountOf(input.total, currency, 'total'), ...(isParked && { SupplierInvoiceStatus: 'A' }), ...(input.isCreditNote === true && { SupplierInvoiceIsCreditMemo: 'X' }),
    ...Object.fromEntries(Object.entries({ text: 'DocumentHeaderText', paymentTerms: 'PaymentTerms', paymentBlock: 'PaymentBlockingReason', paymentReference: 'PaymentReference' }).flatMap(([ours, theirs]) => (isText(input[ours]) ? [[theirs, input[ours]]] : []))),
    ...(isText(input.dueFrom) && { DueCalculationBaseDate: asDay(dayIn(input.dueFrom, 'dueFrom')) }),
    // who names no tax wants SAP to work it out from the codes
    ...(taxes.length === 0 ? { TaxIsCalculatedAutomatically: true } : { to_SupplierInvoiceTax: taxes.map((one) => ({ TaxCode: String(one.taxCode), DocumentCurrency: currency, TaxAmount: amountOf(one.amount, currency, 'taxes.amount') })) }),
    ...(lines.length > 0 && { to_SuplrInvcItemPurOrdRef: lines.map((one, at) => ({ ...common(one, at), PurchaseOrder: numberOf(one.order, 'lines.order'), PurchaseOrderItem: numberOf(one.orderItem, 'lines.orderItem', 5), QuantityInPurchaseOrderUnit: quantityOf(one.quantity, 'lines.quantity'), PurchaseOrderQuantityUnit: one.unit, ...money(one.amount, 'lines.amount') })) }),
    ...(accounts.length > 0 && { to_SupplierInvoiceItemGLAcct: accounts.map((one, at) => ({ ...common(one, at), CompanyCode: company, GLAccount: numberOf(one.account, 'accounts.account'), ...(isText(one.costCenter) && { CostCenter: one.costCenter }), DebitCreditCode: input.isCreditNote === true ? 'H' : 'S', ...money(one.amount, 'accounts.amount') })) }),
  }
  const same = await sameNumber(parts)
  const twin = input.allowSameNumber === true ? same.find(isThis(input)) : same[0]
  if (twin) throw new BadInput(`SAP S/4HANA has an invoice "${String(input.number)}" of this supplier already: ${String(twin.SupplierInvoice)} of ${String(twin.FiscalYear)} (${stateOf(twin)}). Nothing was made.${input.allowSameNumber === true ? '' : ' When the supplier uses a number again each year, say "allowSameNumber".'}`)
  return shaped(recordIn(await sent(parts, 'POST', '/A_SupplierInvoice', { at: INVOICES, body })), { invoice: 'SupplierInvoice', year: 'FiscalYear' })
}
const posted: AppFunction = async (parts) => ({ found: (await sameNumber(parts)).filter(isThis(parts.input)).map((row) => shaped(row, { invoice: 'SupplierInvoice', year: 'FiscalYear' })) })

const release: AppFunction = async (parts) => {
  const { invoice, year } = keyOf(parts.input)
  const { row, how } = await present(parts, INVOICES, KEY, { invoice, year })
  if (stateOf(row) !== 'posted') throw new BadInput(`The invoice ${invoice} of ${year} is ${stateOf(row).replace('_', ' ')} in SAP S/4HANA, so there is no block to take away.`)
  const { value } = await sent(parts, 'POST', '/Release', { at: INVOICES, query: { SupplierInvoice: quoted(invoice), FiscalYear: quoted(year), DiscountDaysHaveToBeShifted: parts.input.shiftDiscount === true ? 'true' : 'false' }, how })
  if (givenBy(value, 'Release').Success !== true) throw new BadInput('SAP S/4HANA did not release the invoice, and did not say why. Only a block of the check of invoices can be taken away here, and not one that somebody has set in the accounts.')
  return { invoice, year }
}
/** 01 is "wrong posting in this period" in the settings that SAP delivers. */
const USUAL_REASON = '01'
const cancelInvoice: AppFunction = async (parts) => {
  const { invoice, year } = keyOf(parts.input)
  const { row, how } = await present(parts, INVOICES, KEY, { invoice, year })
  if (stateOf(row) !== 'posted') throw new BadInput(`The invoice ${invoice} of ${year} is ${stateOf(row).replace('_', ' ')} in SAP S/4HANA${stateOf(row) === 'cancelled' && isText(row.ReverseDocument) ? ` by ${row.ReverseDocument}` : ''}, and only a posted one can be cancelled.`)
  const { value } = await sent(parts, 'POST', '/Cancel', {
    at: INVOICES, how,
    query: { SupplierInvoice: quoted(invoice), FiscalYear: quoted(year), ReversalReason: quoted(isText(parts.input.reason) ? numberOf(parts.input.reason, 'reason', 2) : USUAL_REASON), PostingDate: dayLiteral(isText(parts.input.postedOn) ? dayIn(parts.input.postedOn, 'postedOn') : parts.now().toISOString().slice(0, 10)) },
  })
  const { Success: isDone, ReverseDocument: by, FiscalYear: byYear } = givenBy(value, 'Cancel')
  if (isDone === false) throw new BadInput('SAP S/4HANA did not cancel the invoice, and did not say why.')
  return { invoice, year, cancelledBy: by ?? null, cancelledYear: byYear ?? null }
}
const invoiceCancelled: AppFunction = async (parts) => {
  const { invoice, year } = keyOf(parts.input)
  const row = recordIn(await parts.ask({ method: 'GET', at: INVOICES, path: KEY }, { invoice, year }))
  return { found: row.IsReversed === true ? [{ invoice, year, cancelledBy: row.ReverseDocument ?? null, cancelledYear: row.ReverseDocumentFiscalYear ?? null }] : [] }
}
const deleteParked: AppFunction = async (parts) => {
  const { invoice, year } = keyOf(parts.input)
  const { row, how } = await present(parts, INVOICES, KEY, { invoice, year })
  if (stateOf(row) !== 'parked') throw new BadInput(`The invoice ${invoice} of ${year} is ${stateOf(row).replace('_', ' ')} in SAP S/4HANA, and only a parked one can be deleted. Cancel a posted one.`)
  await sent(parts, 'DELETE', KEY, { at: INVOICES, values: { invoice, year }, how })
  return { invoice, year }
}
const parkedDeleted: AppFunction = async (parts) => {
  const key = keyOf(parts.input)
  const { status, value } = await parts.ask({ method: 'GET', at: INVOICES, path: KEY }, key, { takes: [404] })
  return { found: status === 404 || stateOf(recordIn({ value })) === 'deleted' ? [key] : [] }
}

// ── Orders of customers, and invoices to them ───────────────────────────────────────────────

const SALE: Shape = {
  order: 'SalesOrder', type: 'SalesOrderType', organization: 'SalesOrganization', channel: 'DistributionChannel', division: 'OrganizationDivision', customer: 'SoldToParty', customerOrder: 'PurchaseOrderByCustomer', orderedOn: 'SalesOrderDate:day', wantedOn: 'RequestedDeliveryDate:day', currency: 'TransactionCurrency', net: 'TotalNetAmount:amount',
  state: 'OverallSDProcessStatus', deliveryState: 'OverallDeliveryStatus', deliveryBlock: 'DeliveryBlockReason', billingBlock: 'HeaderBillingBlockReason', madeOn: 'CreationDate:day', changedAt: 'LastChangeDateTime:time',
}
const SALE_ITEM: Shape = { item: 'SalesOrderItem:item', text: 'SalesOrderItemText', material: 'Material', customerMaterial: 'MaterialByCustomer', plant: 'ProductionPlant', quantity: 'RequestedQuantity:number', confirmed: 'ConfdDelivQtyInOrderQtyUnit:number', unit: 'RequestedQuantityUnit', net: 'NetAmount:amount', rejected: 'SalesDocumentRjcnReason', deliveryState: 'DeliveryStatus' }
const sale = (row: JsonObject): JsonObject => shaped(row, SALE, row.TransactionCurrency)
const salesRows = (parts: FunctionParts, filter: string[], most: number, order = 'SalesOrder desc'): Promise<JsonObject[]> => rowsOf(parts, { at: SALES, set: 'A_SalesOrder', select: columnsOf(SALE), filter, order }, most)
const findSales: AppFunction = async (parts) => {
  const { input } = parts
  const filter = [
    ...equal(input, { customer: 'SoldToParty', customerOrder: 'PurchaseOrderByCustomer', organization: 'SalesOrganization', state: 'OverallSDProcessStatus' }), ...days(input, 'SalesOrderDate', ['orderedFrom', 'orderedTo']),
    ...(isText(input.changedSince) ? [`LastChangeDateTime ge ${timeLiteral(input.changedSince)}`] : []),
  ]
  return { orders: (await salesRows(parts, narrowed(filter), parts.limit)).map(sale) }
}
const readSale: AppFunction = async (parts) => {
  const row = recordIn({ value: await got(parts, "/A_SalesOrder('{order}')", { at: SALES, values: { order: numberOf(parts.input.order, 'order') }, query: { $expand: 'to_Item' } }) })
  return { ...sale(row), version: versionOf(row), items: below(row, 'to_Item').map((one) => shaped(one, SALE_ITEM, one.TransactionCurrency ?? row.TransactionCurrency)) }
}
const IN_SALE: Shape = { customerOrder: 'PurchaseOrderByCustomer', wantedOn: 'RequestedDeliveryDate:day', deliveryBlock: 'DeliveryBlockReason', billingBlock: 'HeaderBillingBlockReason' }
/** Which sender a number of ours belongs to. */
const SENDER = 'NEXGILE'
const makeSale: AppFunction = async (parts) => {
  const { input, run } = parts
  const lines = linesOf(input)
  if (lines.length === 0) throw new BadInput('"lines" is empty: say what the customer orders.')
  const customer = numberOf(input.customer, 'customer')
  if (isText(input.customerOrder) && input.allowDouble !== true) {
    const [twin] = await salesRows(parts, [`SoldToParty eq ${quoted(customer)}`, `PurchaseOrderByCustomer eq ${quoted(input.customerOrder.trim())}`], 1)
    if (twin) throw new BadInput(`SAP S/4HANA has an order of this customer with the number "${input.customerOrder.trim()}" already: ${String(twin.SalesOrder)}. Nothing was made. When the customer orders with one number several times, say "allowDouble".`)
  }
  const body: JsonObject = {
    SalesOrderType: numberOf(input.type ?? 'OR', 'type', 4), SalesOrganization: numberOf(input.organization, 'organization', 4), DistributionChannel: numberOf(input.channel, 'channel', 2), OrganizationDivision: numberOf(input.division, 'division', 2), SoldToParty: customer,
    ...written(input, IN_SALE), SenderBusinessSystemName: SENDER, ExternalDocumentID: run.attempt!,
    to_Item: lines.map((one) => ({
      RequestedQuantity: quantityOf(one.quantity, 'lines.quantity'), RequestedQuantityUnit: one.unit,
      ...Object.fromEntries(Object.entries({ material: 'Material', customerMaterial: 'MaterialByCustomer', plant: 'ProductionPlant', text: 'SalesOrderItemText' }).flatMap(([ours, theirs]) => (isText(one[ours]) ? [[theirs, one[ours]]] : []))),
    })),
  }
  return sale(recordIn(await sent(parts, 'POST', '/A_SalesOrder', { at: SALES, body })))
}
const saleMade: AppFunction = async (parts) => ({ found: (await salesRows(parts, [`ExternalDocumentID eq ${quoted(parts.run.attempt!)}`], 10)).map(sale) })
const saleChange = changing(SALES, "/A_SalesOrder('{order}')", { order: 'SalesOrder' }, 'order', IN_SALE)
const deleteSale: AppFunction = async (parts) => {
  const order = numberOf(parts.input.order, 'order')
  const { how } = await present(parts, SALES, "/A_SalesOrder('{order}')", { order })
  await sent(parts, 'DELETE', "/A_SalesOrder('{order}')", { at: SALES, values: { order }, how })
  return { order }
}
const saleDeleted: AppFunction = async (parts) => {
  const order = numberOf(parts.input.order, 'order')
  const { status } = await parts.ask({ method: 'GET', at: SALES, path: "/A_SalesOrder('{order}')" }, { order }, { takes: [404] })
  return { found: status === 404 ? [{ order }] : [] }
}

const BILL: Shape = {
  invoice: 'BillingDocument', type: 'BillingDocumentType', organization: 'SalesOrganization', company: 'CompanyCode', customer: 'SoldToParty', payer: 'PayerParty', invoicedOn: 'BillingDocumentDate:day', currency: 'TransactionCurrency', net: 'TotalNetAmount:amount', tax: 'TaxAmount:amount', total: 'TotalGrossAmount:amount', customerOrder: 'PurchaseOrderByCustomer', paymentTerms: 'CustomerPaymentTerms',
  isCancelled: 'BillingDocumentIsCancelled:yes', cancels: 'CancelledBillingDocument', paid: 'InvoiceClearingStatus', madeOn: 'CreationDate:day',
}
const BILL_ITEM: Shape = { item: 'BillingDocumentItem:item', text: 'BillingDocumentItemText', material: 'Material', quantity: 'BillingQuantity:number', unit: 'BillingQuantityUnit', net: 'NetAmount:amount', tax: 'TaxAmount:amount', total: 'GrossAmount:amount', order: 'SalesDocument', orderItem: 'SalesDocumentItem:item' }
const bill = (row: JsonObject): JsonObject => shaped(row, BILL, row.TransactionCurrency)
const billRows = (parts: FunctionParts, filter: string[]): Promise<JsonObject[]> => rowsOf(parts, { at: BILLING, set: 'A_BillingDocument', select: columnsOf(BILL), filter, order: 'BillingDocument desc' }, parts.limit)
const findBills: AppFunction = async (parts) => {
  const { input } = parts
  const filter = [...equal(input, { customer: 'SoldToParty', payer: 'PayerParty', customerOrder: 'PurchaseOrderByCustomer', company: 'CompanyCode', paid: 'InvoiceClearingStatus' }), ...days(input, 'BillingDocumentDate', ['invoicedFrom', 'invoicedTo']), ...flag(input, 'isCancelled', 'BillingDocumentIsCancelled')]
  if (!isText(input.order)) return { invoices: (await billRows(parts, narrowed(filter))).map(bill) }
  const rows = await rowsOf(parts, { at: BILLING, set: 'A_BillingDocumentItem', select: ['BillingDocument'], filter: [`SalesDocument eq ${quoted(numberOf(input.order, 'order'))}`] }, 1_000)
  const found: JsonObject[] = []
  for (const group of inGroups([...new Set(rows.map((one) => String(one.BillingDocument)))])) found.push(...(await billRows(parts, [...filter, some('BillingDocument', group)])))
  return { invoices: found.map(bill) }
}
const readBill: AppFunction = async (parts) => {
  const row = recordIn({ value: await got(parts, "/A_BillingDocument('{invoice}')", { at: BILLING, values: { invoice: numberOf(parts.input.invoice, 'invoice') }, query: { $expand: 'to_Item' } }) })
  return { ...bill(row), items: below(row, 'to_Item').map((one) => shaped(one, BILL_ITEM, one.TransactionCurrency ?? row.TransactionCurrency)) }
}
/** Base64 of a file of 20 MB is a third longer. */
const MOST_FILE_BYTES = 20_000_000
const readBillFile: AppFunction = async (parts) => {
  const invoice = numberOf(parts.input.invoice, 'invoice')
  const { file } = await parts.ask({ method: 'GET', at: BILLING, path: '/GetPDF', query: { BillingDocument: '${input.quoted}' } }, { quoted: quoted(invoice) }, { asFile: Math.ceil(MOST_FILE_BYTES / 3) * 4 })
  const content = givenBy(JSON.parse(new TextDecoder().decode(file!.bytes)) as Json, 'GetPDF').BillingDocumentBinary
  if (!isText(content)) throw new BadInput(`SAP S/4HANA has no file of the invoice ${invoice}: it was not printed or sent yet.`)
  return { invoice, content: parts.keep({ name: `${invoice}.pdf`, type: 'application/pdf', bytes: bytesOfBase64(content) }) }
}

// ── What is new ─────────────────────────────────────────────────────────────────────────────

const newOrders: AppFunction = async (parts) => ({ orders: await ordersOf(parts, { filter: equal(parts.input, { supplier: 'Supplier', company: 'CompanyCode' }), since: parts.run.since!, order: 'LastChangeDateTime asc' }, parts.limit) })
const newSales: AppFunction = async (parts) => ({ orders: (await salesRows(parts, [`LastChangeDateTime ge ${timeLiteral(parts.run.since!)}`, ...equal(parts.input, { customer: 'SoldToParty', organization: 'SalesOrganization' })], parts.limit, 'LastChangeDateTime asc')).map(sale) })

export const RUN: Readonly<Record<string, AppFunction>> = {
  'find-partners': findPartners, 'read-partner': readPartner, 'change-partner-address': partnerAddress.change, 'partner-address-changed': partnerAddress.changed,
  'find-purchase-orders': findOrders, 'read-purchase-order': readOrder, 'find-goods-movements': findMovements, 'post-goods-receipt': receive, 'goods-received': goodsReceived, 'cancel-goods-movement': cancelMovement, 'movement-cancelled': movementCancelled, 'read-stock': readStock,
  'find-supplier-invoices': findInvoices, 'read-supplier-invoice': readInvoice, 'post-supplier-invoice': post(false), 'park-supplier-invoice': post(true), 'invoice-made': posted, 'release-supplier-invoice': release, 'cancel-supplier-invoice': cancelInvoice, 'invoice-cancelled': invoiceCancelled, 'delete-parked-invoice': deleteParked, 'parked-deleted': parkedDeleted,
  'find-sales-orders': findSales, 'read-sales-order': readSale, 'make-sales-order': makeSale, 'sales-order-made': saleMade, 'change-sales-order': saleChange.change, 'sales-order-changed': saleChange.changed, 'delete-sales-order': deleteSale, 'sales-order-deleted': saleDeleted,
  'find-customer-invoices': findBills, 'read-customer-invoice': readBill, 'read-customer-invoice-file': readBillFile, 'new-purchase-orders': newOrders, 'new-sales-orders': newSales,
}
