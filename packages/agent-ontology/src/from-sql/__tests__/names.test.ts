import { describe, expect, test } from 'bun:test'
import { Names, columnPrefix, isShortFor, sameName, sameWord, titleFrom, wordsOf, type NameStrength } from '../names.ts'

describe('the words of a name', () => {
  test.each([
    ['tbl_SalesOrders2', ['tbl', 'sales', 'orders', '2']],
    ['customerID', ['customer', 'id']],
    ['HTTPServerName', ['http', 'server', 'name']],
    ['Ship-To Address', ['ship', 'to', 'address']],
    ['Größe (cm)', ['grosse', 'cm']],
    ['KUNNR', ['kunnr']],
    ['客户编号', ['客户编号']],
    ['__', []],
  ])('%s', (name, words) => { expect(wordsOf(name)).toEqual(words) })

  test('one word in singular and plural, in English and German', () => {
    for (const [a, b] of [['customer', 'customers'], ['category', 'categories'], ['address', 'addresses'], ['box', 'boxes'], ['kunde', 'kunden'], ['auftrag', 'auftrage'], ['auftraege', 'auftrag'], ['rechnung', 'rechnungen'], ['mitglied', 'mitglieder'], ['status', 'status']] as const) expect([a, b, sameWord(a, b)]).toEqual([a, b, true])
    for (const [a, b] of [['order', 'border'], ['item', 'items_x'], ['user', 'usage'], ['bus', 'bu'], ['cat', 'category'], ['orders', 'orderer'], ['trains', 'trainer']] as const) expect([a, b, sameWord(a, b)]).toEqual([a, b, false])
  })

  test('a short form has the same first letter and its letters in the same order', () => {
    for (const [a, b] of [['cust', 'customer'], ['prod', 'product'], ['whs', 'warehouse'], ['dept', 'department'], ['inv', 'invoice'], ['org', 'organizations']] as const) expect([a, isShortFor(a, b)]).toEqual([a, true])
    for (const [a, b] of [['cu', 'customer'], ['tom', 'customer'], ['sale', 'surveillance'], ['customer', 'customers'], ['ord', 'border'], ['12a', '12abc']] as const) expect([a, isShortFor(a, b)]).toEqual([a, false])
  })

  test('the same name with other letters and marks', () => {
    expect(sameName('Order No', 'ORDER_NO')).toBe(true)
    expect(sameName('orderNo', 'order_nr')).toBe(false)
  })

  test('a prefix that all columns have', () => {
    expect(columnPrefix(['cus_id', 'cus_name', 'cus_city'])).toBe('cus')
    expect(columnPrefix(['cus_id', 'cus_name', 'cus_city', 'cus_zip', 'created'])).toBe('cus')
    expect(columnPrefix(['id', 'name', 'city'])).toBeNull()
    expect(columnPrefix(['a_id', 'a_b'])).toBeNull()
  })

  test('a title for people', () => {
    expect(titleFrom(['sales', 'orders'], 'SalesOrders')).toBe('Sales order')
    expect(titleFrom(['kna', '1'], 'KNA1')).toBe('Kna 1')
    expect(titleFrom(['vbak'], 'VBAK')).toBe('VBAK')
    expect(titleFrom(['status'], 'status')).toBe('Status')
    expect(titleFrom([], '__')).toBe('__')
  })
})

describe('how a column names a table', () => {
  const names = new Names(['stk_customers', 'stk_sales_orders', 'stk_order_items', 'stk_products', 'stk_users', 'stk_categories'].map((name) => ({ schema: 'public', name })))
  const strength = (column: string, table: string, own = false): NameStrength => names.match(names.subject(column), names.tableWords({ schema: 'public', name: table }), own).strength

  test.each<[string, string, NameStrength]>([
    ['customer_id', 'stk_customers', 'same'],
    ['CustomerNo', 'stk_customers', 'same'],
    ['customernr', 'stk_customers', 'same'],
    ['fk_customer', 'stk_customers', 'same'],
    ['billing_customer_id', 'stk_customers', 'role'],
    ['order_id', 'stk_sales_orders', 'part'],
    ['cust_no', 'stk_customers', 'short'],
    ['so_id', 'stk_sales_orders', 'short'],
    ['client_id', 'stk_customers', 'meaning'],
    ['kunden_nr', 'stk_customers', 'meaning'],
    ['article_no', 'stk_products', 'meaning'],
    ['created_by', 'stk_users', 'meaning'],
    ['created_by', 'stk_customers', 'none'],
    ['created_by', 'stk_saved_report_users', 'none'],
    ['team_lead', 'stk_users', 'person'],
    ['approver_id', 'stk_users', 'person'],
    ['approver_id', 'stk_customers', 'none'],
    // An order is not the item of an order, and the time at which something starts is no token of an API
    ['order_id', 'stk_order_items', 'none'],
    ['starts_at', 'stk_users', 'none'],
    ['status', 'stk_customers', 'none'],
    ['id', 'stk_customers', 'none'],
  ])('%s and %s: %s', (column, table, expected) => { expect(strength(column, table)).toBe(expected) })

  test('the role is what stands before', () => {
    expect(names.match(['billing', 'customer'], ['customers'], false)).toEqual({ strength: 'role', role: 'billing' })
  })

  test('a row can point to another one of its own table', () => {
    expect(strength('parent_id', 'stk_categories', true)).toBe('self')
    expect(strength('replaces_order_id', 'stk_sales_orders', true)).toBe('self')
    expect(strength('category_id', 'stk_categories', true)).toBe('none')
    expect(strength('customer_id', 'stk_categories', true)).toBe('none')
    expect(strength('approver_id', 'stk_users', true)).toBe('self')
    expect(strength('approver_id', 'stk_categories', true)).toBe('none')
  })

  test('a prefix counts only when most tables have it', () => {
    expect(names.tableWords({ schema: 'public', name: 'stk_customers' })).toEqual(['customers'])
    const few = new Names(['stk_customers', 'orders', 'items', 'users'].map((name) => ({ schema: 'public', name })))
    expect(few.tableWords({ schema: 'public', name: 'stk_customers' })).toEqual(['stk', 'customers'])
    expect(few.tableWords({ schema: 'public', name: 'tbl_order_header' })).toEqual(['order'])
  })

  test('a telling name says of what it is the number', () => {
    for (const name of ['KUNNR', 'customer_no', 'order_no', 'status_code']) expect([name, names.isTelling(name)]).toEqual([name, true])
    for (const name of ['id', 'code', 'name', 'status', 'position', 'version', 'NR']) expect([name, names.isTelling(name)]).toEqual([name, false])
  })
})
