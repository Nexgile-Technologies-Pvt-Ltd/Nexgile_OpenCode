/** RPO-16: names of tables and routes in lines of code. */
import { describe, expect, test } from 'bun:test'
import { namesInCode } from '../code-names.ts'

describe('namesInCode', () => {
  test.each([
    ['select * from orders o join order_lines l on l.order_id = o.id', ['orders', 'order_lines']],
    ['INSERT INTO "SALES"."ORDER_LINES" (ID) VALUES (1)', ['ORDER_LINES']],
    ['UPDATE [dbo].[Refunds] SET State = 1', ['Refunds']],
    ['create table if not exists credit_notes (id int)', ['credit_notes']],
    ['delete from `invoices` where id = ?', ['invoices']],
    ['@Table(name = "sales_order")', ['sales_order']],
    ["__tablename__ = 'refunds'", ['refunds']],
    ['create_table :refunds do |t|', ['refunds']],
    ["Schema::create('refunds', function", ['refunds']],
    ["export const refunds = pgTable('refund_requests', {", ['refund_requests']],
    ['select bestellung from Bestellungen_für_Filialen', ['Bestellungen_für_Filialen']],
  ])('tables in %s', (lines, names) => {
    expect(namesInCode(lines)).toEqual(names)
  })

  test.each([
    ["app.post('/api/v2/orders/:id/refunds', refund)", ['/orders/refunds']],
    ['@PostMapping("/sales-orders/{id}")', ['/sales-orders']],
    ["router.put('/steps/<int:id>')", ['/steps']],
  ])('routes in %s', (lines, names) => {
    expect(namesInCode(lines)).toEqual(names)
  })

  test('a name once, whatever way it is written', () => {
    expect(namesInCode("select * from order_lines;\nselect * from ORDER_LINES;\nfetch('/order-lines')")).toEqual(['order_lines'])
  })

  test.each(['// the money comes from the bank, and we update the customer', "import x from './orders.ts'", "readFile('/etc/passwd')", "href='/style.css'", "fetch('/api/v1')", "get('/:id')", '', 'select 1 from dual'])('nothing in %s', (lines) => {
    expect(namesInCode(lines)).toEqual([])
  })
})
