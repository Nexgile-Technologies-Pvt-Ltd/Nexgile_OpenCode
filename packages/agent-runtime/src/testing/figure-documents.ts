/**
 * The figures of `figures.ts` as documents of MongoDB (KNW-6): once with a collection for each table, and once as a program keeps them after some years: the lines of an
 * order inside of the order, a number as one of four sorts, a day as a text in one document and as a time in the next, and what is empty in every way in which it can be.
 */
import { Decimal128, Double, Int32, Long, type Document } from 'mongodb'
import { FIGURE_TABLES, figureMap, type figureRows, type FigureRow, type FigureTable, type FigureValue } from './figures.ts'

export interface FigureDocuments {
  /** By the collection. */
  documents: Record<string, Document[]>
  /** Which collection and which list the rows of a table lie in, and where each field is. */
  places: Record<FigureTable, { of: string; list?: string; paths?: Record<string, string>; keys: string[][] }>
  indexes: Record<string, string[]>
}

const MAP = figureMap()
interface FieldType { type: string; format?: string }
const typeOf = (table: FigureTable, name: string): FieldType => MAP.objects[table]!.fields[name] as FieldType

const fitsInt32 = (of: FigureValue): boolean => Math.abs(Number(of)) < 2 ** 31
/** A floating number has 15 digits for certain, and no program that keeps more of them in one can have them back. */
const asDouble = (of: FigureValue): Double | Decimal128 => (String(of).replace(/\D/g, '').length > 15 ? Decimal128.fromString(String(of)) : new Double(Number(of)))

/** As a program should keep it. */
export function flatValue({ type, format }: FieldType, of: FigureValue): unknown {
  if (of === null) return null
  if (type === 'integer') return fitsInt32(of) ? new Int32(Number(of)) : Long.fromString(String(of))
  if (format === 'decimal') return Decimal128.fromString(String(of))
  return format === 'date-time' || format === 'date' ? new Date(String(of)) : of
}
/** As it is kept after some years, in one of several ways each time. `undefined`: the field is not there. */
export function grownValues(): (type: FieldType, of: FigureValue) => unknown {
  let turn = 0
  const next = (count: number): number => (turn = (turn * 31 + 7) % 9973) % count
  return ({ type, format }, of) => {
    if (of === null) return [null, undefined, '', ' '][next(format === undefined && type === 'string' ? 4 : 2)]
    if (type === 'integer') return [fitsInt32(of) ? new Int32(Number(of)) : Long.fromString(String(of)), Long.fromString(String(of)), asDouble(of), String(of)][next(4)]
    if (type === 'boolean') return [of, of ? new Int32(1) : new Int32(0)][next(2)]
    if (format === 'decimal') return [Decimal128.fromString(String(of)), asDouble(of), String(of), asDouble(of)][next(4)]
    if (format === 'date') return [new Date(String(of)), String(of), `${String(of)}T00:00:00Z`][next(3)]
    if (format === 'date-time') return [new Date(String(of)), new Date(String(of)), String(of), String(of).replace('Z', '+00:00')][next(4)]
    return of
  }
}

/** One collection for each table, and every value as a program should keep it. */
export function flatDocuments(rows: ReturnType<typeof figureRows>): FigureDocuments {
  const value = (table: FigureTable, name: string, of: FigureValue): unknown => flatValue(typeOf(table, name), of)
  return {
    documents: Object.fromEntries(FIGURE_TABLES.map((table) => [`flat_${table}`, rows[table].map((row) => Object.fromEntries(Object.entries(row).map(([name, of]) => [name, value(table, name, of)])))])),
    places: Object.fromEntries(FIGURE_TABLES.map((table) => [table, { of: `flat_${table}`, keys: [['_id']] }])) as unknown as FigureDocuments['places'],
    indexes: { flat_customer: ['customer_no'], flat_product: ['product_no'], flat_order: ['order_no'], 'flat_order-line': ['order_no'] },
  }
}

/** As documents grow over the years: nested, with lists, and with several sorts of values in one field. */
export function grownDocuments(rows: ReturnType<typeof figureRows>): FigureDocuments {
  const kept = grownValues()
  const documentOf = (table: FigureTable, row: FigureRow, paths: Record<string, string>): Document => {
    const document: Document = {}
    for (const [name, of] of Object.entries(row)) {
      const made = kept(typeOf(table, name), of)
      if (made === undefined) continue
      const [last, ...before] = (paths[name] ?? name).split('.').reverse() as [string, ...string[]]
      let inside = document
      for (const part of before.reverse()) inside = inside[part] ??= {}
      inside[last] = made
    }
    return document
  }
  const orderPaths = { order_no: 'no', customer: 'customer.no', region: 'customer.region', bank_account: 'payment.account', promised_day: 'days.promised', shipped_day: 'days.shipped' }
  const linePaths = { line_no: 'at', product: 'item.no', pieces: 'count', line_amount: 'amount' }
  const lines = Map.groupBy(rows['order-line'], ({ order_no: no }) => no)
  return {
    documents: {
      orders: rows.order.map((row) => ({ ...documentOf('order', row, orderPaths), lines: (lines.get(row.order_no!) ?? []).map(({ order_no: _, ...line }) => documentOf('order-line', line, linePaths)), notes: [] })),
      customers: rows.customer.map((row) => documentOf('customer', row, { customer_no: '_id', name: 'name.full' })),
      products: rows.product.map((row) => documentOf('product', row, {})),
      // each kind of product holds a list of what is in it
      invoices: [...Map.groupBy(rows.invoice, ({ customer }) => customer)].map(([customer, all]) => ({ _id: customer, years: [{ year: 1, invoices: all.slice(0, 3).map(({ customer: _, ...row }) => documentOf('invoice', row, {})) }, { year: 2, invoices: [] }, { year: 3 }, null, { year: 4, invoices: all.slice(3).map(({ customer: _, ...row }) => documentOf('invoice', row, {})) }] })),
      complaints: rows.complaint.map((row) => documentOf('complaint', row, { about: 'about.kind', about_no: 'about.no' })),
    },
    places: {
      order: { of: 'orders', paths: orderPaths, keys: [['_id'], ['no']] },
      'order-line': { of: 'orders', list: 'lines[]', paths: { order_no: 'no', line_no: 'lines[].at', product: 'lines[].item.no', pieces: 'lines[].count', line_amount: 'lines[].amount' }, keys: [['_id'], ['no']] },
      customer: { of: 'customers', paths: { customer_no: '_id', name: 'name.full' }, keys: [['_id']] },
      product: { of: 'products', keys: [['_id']] },
      invoice: { of: 'invoices', list: 'years[].invoices[]', paths: Object.fromEntries(Object.keys(rows.invoice[0]!).map((name) => [name, name === 'customer' ? '_id' : `years[].invoices[].${name}`])), keys: [['_id']] },
      complaint: { of: 'complaints', paths: { about: 'about.kind', about_no: 'about.no' }, keys: [['_id']] },
    },
    indexes: { orders: ['no', 'customer.no', 'order_day'] },
  }
}
