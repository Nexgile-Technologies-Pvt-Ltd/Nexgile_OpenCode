import type { Round } from '../round.ts'
import { always, has } from './help.ts'

/** Only a customer orders, so a person does it in a shop for tests. Orders stay in a shop: Shopify deletes none that was paid. */
export const shopify: Round = {
  back: {},
  async run({ read, change, start, choices, pick, part, person, brought, name, mark }) {
    await choices('location')
    await read('find-locations', {})
    const products = await read('find-products', {})
    await read('read-stock', { variant: pick(products, always, 'a product').variant })
    const known = new Set<string>()
    const order = async (which: string) => {
      const words = {
        en: `Order something in your shop for tests, with "${mark}" as the note of the order, and pay with a card for tests. (${which})`,
        de: `Bestellen Sie etwas in Ihrem Testshop, mit „${mark}“ als Notiz der Bestellung, und bezahlen Sie mit einer Testkarte. (${which})`,
      }
      const found = await person({ words, link: 'https://help.shopify.com/en/manual/checkout-settings/test-orders' }, async () => ((await read('find-orders', {}, { limit: 50 })) as any[]).find((one) => one.note?.includes(mark) && !known.has(one.order)))
      known.add(found.order)
      await brought('order', found)
      return found.order
    }

    const one = await order('1/2')
    const there = await read('read-order', { order: one })
    await change('change-order', { order: one, note: name('a note'), addTags: [mark] })
    await read('read-order', { order: one }, { has: { note: name('a note') } })
    await start('order-made', {}, { order: one }, { within: '1m' })
    await part(async () => {
      await read('work-out-refund', { order: one, shipping: '0' })
      const { refund } = await change('make-refund', { order: one, amount: '1.00', currency: there.currency, reason: 'other', note: name('a refund'), notify: false })
      await read('read-refund', { refund }, { has: { order: one } })
      await read('find-refunds', { order: one }, { has: has('refund', refund) })
      await start('refund-made', {}, { refund }, { within: '1m' })
    })
    await part(async () => {
      const other = await order('2/2')
      await change('cancel-order', { order: other, reason: 'staff', restock: true, notify: false, note: name('cancelled') })
      await start('order-cancelled', {}, { order: other }, { within: '1m' })
    })
    await part(async () => {
      const words = { en: `Make a product with the name "${mark}" in your shop for tests, and switch on that its stock is counted.`, de: `Legen Sie in Ihrem Testshop ein Produkt mit dem Namen „${mark}“ an und schalten Sie ein, dass sein Bestand gezählt wird.` }
      const product = await person({ words, link: 'https://admin.shopify.com/' }, async () => ((await read('find-products', { words: mark })) as any[]).find((each) => each.isCounted && each.title.includes(mark)))
      const { variant } = product
      await brought('product', product)
      const { location } = pick(await read('read-stock', { variant }), always, 'a place with a stock')
      await change('change-stock', { variant, location, by: 1, reason: 'correction' })
      await change('change-stock', { variant, location, by: -1, reason: 'correction' })
    })
  },
}
