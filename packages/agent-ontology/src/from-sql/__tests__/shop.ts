/** A made-up company with 260 orders, for the tests: names of three habits, and no link that the database declares. */
import { rows, table, type MadeTable } from './memory-database.ts'

export const shop = (): MadeTable[] => [
  table('sales.customers', { customer_no: 'text(12)', name: 'text(80)', email: 'text(200)?', segment: 'text(20)?', updated_at: 'moment' }, {
    primaryKey: ['customer_no'],
    comment: 'Who buys from us',
    data: rows(40, (n) => ({ customer_no: `C-${1000 + n}`, name: `Made-up customer ${n}`, email: `buyer${n}@shop.test`, segment: ['small', 'large'][n % 2], updated_at: '2026-01-01' })),
  }),
  table('sales.orders', { order_id: 'integer', customer_no: 'text(12)', billing_customer_no: 'text(12)?', parent_order_id: 'integer?', partner_id: 'integer?', partner_type: 'integer?', total: 'decimal', currency: 'text(3)' }, {
    primaryKey: ['order_id'],
    comments: { partner_type: '1 = person, 2 = company' },
    data: rows(260, (n) => ({
      order_id: n,
      customer_no: `C-${1001 + (n % 40)}`,
      billing_customer_no: n % 3 === 0 ? `C-${1001 + (n % 20)}` : null,
      parent_order_id: n > 50 && n % 5 === 0 ? n - 50 : null,
      partner_id: n % 2 === 1 ? (n % 30) + 1 : (n % 12) + 101,
      partner_type: n % 2 === 1 ? 1 : 2,
      total: String(n),
      currency: 'EUR',
    })),
  }),
  table('sales.order_lines', { order_id: 'integer', line_no: 'integer', article: 'text(20)', quantity: 'integer', price: 'decimal' }, {
    primaryKey: ['order_id', 'line_no'],
    data: rows(520, (n) => ({ order_id: Math.ceil(n / 2), line_no: ((n - 1) % 2) + 1, article: `A${(n % 25) + 1}`, quantity: n % 9, price: '1.5' })),
  }),
  table('sales.deliveries', { id: 'uuid', order_id: 'integer', line_no: 'integer', shipped_at: 'moment?' }, {
    primaryKey: ['id'],
    data: rows(100, (n) => ({ id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, order_id: n, line_no: 1, shipped_at: null })),
  }),
  table('stock.Artikel', { ArtNr: 'text(20)', Bezeichnung: 'text(200)', Bild: 'binary?' }, { primaryKey: ['ArtNr'], data: rows(30, (n) => ({ ArtNr: `A${n}`, Bezeichnung: `Teil ${n}`, Bild: null })) }),
  table('people.persons', { person_id: 'integer', last_name: 'text(80)' }, { primaryKey: ['person_id'], data: rows(35, (n) => ({ person_id: n, last_name: `Name ${n}` })) }),
  table('people.companies', { company_id: 'integer', name: 'text(80)' }, { primaryKey: ['company_id'], data: rows(20, (n) => ({ company_id: 100 + n, name: `Firm ${n}` })) }),
  // Declares no key at all
  table('sales.tickets', { ticket_no: 'integer', customer_no: 'text(12)', opened_by: 'text(80)?' }, { data: rows(60, (n) => ({ ticket_no: 5000 + n, customer_no: `C-${1001 + (n % 40)}`, opened_by: null })) }),
]
