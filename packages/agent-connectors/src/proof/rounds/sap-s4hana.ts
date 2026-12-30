import type { Round } from '../round.ts'
import { always, has } from './help.ts'

/**
 * Nothing that is posted in SAP goes away again, it is cancelled by another document. So this is for a system for tests, and works with an order and a customer that somebody has named.
 * The invoice comes before the goods, because then the check of invoices blocks it, and it can be released.
 */
export const sapS4hana: Round = {
  asks: {
    order: { title: { en: 'The number of an order to a supplier that is only for tests, for goods that have not all arrived', de: 'Die Nummer einer Bestellung, die nur für Tests da ist und deren Ware noch nicht ganz da ist' }, example: '4500000001', pattern: '^\\d{1,10}$' },
    customer: { title: { en: 'The number of a customer that is only for tests and has ordered before', de: 'Die Nummer eines Kunden, der nur für Tests da ist und schon bestellt hat' }, example: '17100001', pattern: '^\\w{1,10}$' },
    taxCode: { title: { en: 'A tax code for an invoice without tax', de: 'Ein Steuerkennzeichen für eine Rechnung ohne Steuer' }, example: 'V0', pattern: '^\\w{1,2}$' },
  },
  back: {
    'post-goods-receipt': ({ document, year }) => ['cancel-goods-movement', { document, year }],
    'post-supplier-invoice': ({ invoice, year }) => ['cancel-supplier-invoice', { invoice, year }],
    'park-supplier-invoice': ({ invoice, year }) => ['delete-parked-invoice', { invoice, year }],
    'make-sales-order': ({ order }) => ['delete-sales-order', { order }],
  },
  async run({ given, read, make, change, gone, start, part, pick, name, mark, day }) {
    // SAP has 16 characters for the number of an invoice
    const number = (index: number) => `NX-${mark.replace(/\D/g, '')}-${index}`

    await part(async () => {
      const order = given('order')
      const { supplier, company, currency, items } = await read('read-purchase-order', { order })
      await read('find-purchase-orders', { supplier }, { has: has('order', order) })
      const item = pick(items, (one: any) => one.needsGoodsReceipt && !one.isCompletelyDelivered && !one.isDeleted, 'an item whose goods are still to come')
      const line = { order, orderItem: item.item, quantity: '1', unit: item.unit, amount: '1', taxCode: given('taxCode') }
      const invoice = { supplier, company, invoicedOn: day(0), currency, total: '1', lines: [line], text: mark }
      const posted = await make('post-supplier-invoice', { ...invoice, number: number(1) })
      await read('read-supplier-invoice', posted, { has: { number: number(1), state: 'posted' } })
      await read('find-supplier-invoices', { number: number(1) }, { has: has('invoice', posted.invoice) })
      await change('release-supplier-invoice', posted)
      await change('cancel-supplier-invoice', posted)
      await gone(posted)
      const parked = await make('park-supplier-invoice', { ...invoice, number: number(2) })
      await change('delete-parked-invoice', parked)
      await gone(parked)
      const receipt = await make('post-goods-receipt', { order, deliveryNote: number(3), lines: [{ orderItem: item.item, quantity: '1', unit: item.unit }], text: mark })
      await read('find-goods-movements', { order }, { has: has('document', receipt.document) })
      await read('read-stock', { material: item.material, plant: item.plant })
      await change('cancel-goods-movement', receipt)
      await gone(receipt)
      await start('purchase-order-changed', { supplier }, null)
    })

    const customer = given('customer')
    await part(async () => {
      const { partner } = pick(await read('find-partners', { customer }), always, 'a business partner for the customer')
      const { addresses } = await read('read-partner', { partner })
      const { address, street, city } = pick(addresses, always, 'an address of the customer')
      // what stands there already, so that nothing is lost whenever this ends
      await change('change-partner-address', { partner, address, street, city })
    })
    await part(async () => {
      const { order: earlier } = pick(await read('find-sales-orders', { customer }), always, 'an order of the customer')
      const { organization, channel, division, items } = await read('read-sales-order', { order: earlier })
      const { material, unit } = pick(items, (one: any) => one.material, 'an order with a material')
      const { order } = await make('make-sales-order', { customer, customerOrder: name('a sale'), organization, channel, division, wantedOn: day(30), lines: [{ material, quantity: '1', unit }] })
      await change('change-sales-order', { order, customerOrder: name('changed') })
      await read('read-sales-order', { order }, { has: { customerOrder: name('changed') } })
      await start('sales-order-changed', { customer }, { order })
    })
    await part(async () => {
      const { invoice } = pick(await read('find-customer-invoices', { customer }), always, 'an invoice to the customer')
      await read('read-customer-invoice', { invoice })
      await read('read-customer-invoice-file', { invoice })
    })
  },
}
