import { describe, expect, test } from 'bun:test'
import { aboutOf, fieldOf, nameOfThing, pointsTo, sameAbout, sameField } from '../words.ts'

const alike = (left: string, right: string) => sameAbout(aboutOf(left), aboutOf(right))

describe('what tables are about', () => {
  test.each([
    ['accounts', 'KNA1'], ['accounts', 'Kundenstamm'], ['customers', 'clientes'], ['dim_customer', 'tbl_cust_mst'], ['vendors', 'LFA1'], ['proveedores', 'Lieferanten'], ['products', 'MARA'], ['artikelstamm', 'articulos'],
    ['orders', 'VBAK'], ['pedidos', 'Auftragskopf'], ['invoices', 'VBRK'], ['employees', 'PA0001'], ['order_lines', 'VBAP'], ['orderlines', 'Auftragspositionen'],
  ])('%s and %s are the same', (left, right) => { expect(alike(left, right)).toBeGreaterThanOrEqual(0.9); expect(alike(right, left)).toBe(alike(left, right)) })
  test.each([['customers', 'vendors'], ['KNA1', 'LFA1'], ['orders', 'order_lines'], ['customers', 'customer_notes'], ['products', 'employees'], ['orders', 'invoices'], ['VBAK', 'VBRK'], ['accounts', 'bluebird']])('%s and %s are not', (left, right) => expect(alike(left, right)).toBeLessThanOrEqual(0.4))

  test('two names that nobody knows are the same when their words are', () => {
    expect(alike('zpm_gadgets', 'gadgets')).toBeGreaterThanOrEqual(0.5)
    expect(alike('T_0815', 'F_4711')).toBeLessThan(0.5)
  })
  test('a comment says it when the name does not', () => {
    expect(aboutOf('ZRUECK', 'Erstattungen').things).toEqual(aboutOf('refunds').things)
    // a whole sentence says many things, and is no name
    expect(aboutOf('T_0815', 'One row for each time that a customer, an order or a product was looked at by somebody').things).toEqual([])
  })
  test('a name that warns', () => {
    for (const [name, word] of [['customers_test', 'test'], ['old_PA0001', 'old'], ['orders_export', 'export'], ['stg_orders', 'stg'], ['customers', null], ['KNA1', null], ['contests', null]] as const) expect([name, aboutOf(name).notReal]).toEqual([name, word])
  })
  test('the English name of a thing for a proposal without a model', () => {
    expect(['KNA1', 'Artikelstamm', 'pedidos', 'bluebird'].map((name) => nameOfThing(aboutOf(name)))).toEqual(['customer', 'product', 'order', null])
  })
})

describe('what columns say', () => {
  test.each([['name', 'NAME1'], ['company', 'NAME1'], ['postal_code', 'PSTLZ'], ['zip', 'Postleitzahl'], ['country', 'LAND1'], ['phone_number', 'TELF1'], ['created_at', 'ERDAT'], ['updated_at', 'GeaendertAm'], ['total', 'NETWR'], ['list_price', 'Verkaufspreis'], ['Straße', 'street']])('%s and %s are the same', (left, right) => expect(sameField(left, right)).toBe(1))
  test.each([['name', 'city'], ['created_at', 'updated_at'], ['price', 'cost'], ['first_name', 'last_name']])('%s and %s are not', (left, right) => expect(sameField(left, right)).toBe(0))
  test('a name with two meanings says it only nearly', () => expect(sameField('state', 'status')).toBe(0.8))
  test('a name that nobody knows is the same as itself only', () => { expect(sameField('lamp_colour', 'LampColour')).toBe(1); expect(sameField('lamp_colour', 'weight_class')).toBeLessThan(0.5); expect(fieldOf('lamp_colour')).toBeNull() })
  test('which thing the number of another table names', () => {
    const named = (column: string) => pointsTo(column).map((group) => ['accounts', 'vendors', 'products', 'orders', 'invoices', 'purchase_orders'].find((table) => aboutOf(table).things[0] === group)).filter((name) => name !== undefined)
    for (const [column, things] of [['customer_no', ['accounts']], ['KundenNr', ['accounts']], ['codigo_cliente', ['accounts']], ['KUNNR', ['accounts']], ['bill_to_customer_id', ['accounts']], ['purchase_order_no', ['purchase_orders']], ['customer_order_id', ['orders']], ['VBELN', ['orders', 'invoices']], ['status_id', []], ['parent_id', []]] as const) expect([column, named(column)]).toEqual([column, [...things]])
  })
})
