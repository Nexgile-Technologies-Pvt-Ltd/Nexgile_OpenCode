import type { Round } from '../round.ts'
import { always, has } from './help.ts'

/** Money moves only in the test mode of Stripe, so the key has to be one of the test mode (`rk_test_…`). A person makes a payment there. */
export const stripe: Round = {
  back: { 'make-customer': ({ customer }) => ['delete-customer', { customer }] },
  ownNames: ['metadata'],
  async run({ read, make, change, start, pick, part, person, brought, name, mail, mark }) {
    const { customer } = await make('make-customer', { name: name('a customer'), mail: mail('customer'), about: 'Made by a check.', city: 'Testville', country: 'DE' })
    await read('read-customer', { customer }, { has: { name: name('a customer'), mail: mail('customer') } })
    await change('change-customer', { customer, name: name('a customer, changed') })
    await read('find-customers', { mail: mail('customer') }, { within: '2m', has: has('customer', customer) })

    const words = {
      en: `In the test mode of Stripe, make a payment of 12 euros with the card 4242 4242 4242 4242 and "${mark}" as its description.`,
      de: `Machen Sie im Testmodus von Stripe eine Zahlung über 12 Euro, mit der Karte 4242 4242 4242 4242 und der Beschreibung „${mark}“.`,
    }
    const made = await person({ words, link: 'https://dashboard.stripe.com/test/payments/new' }, async () => ((await read('find-payments', {}, { limit: 100 })) as any[]).find((one) => one.about === mark && one.state === 'done'))
    const { payment, currency } = made
    await brought('payment', made)
    await read('read-payment', { payment }, { has: { state: 'done' } })
    await change('change-payment', { payment, about: name('a payment') })
    await start('payment-received', {}, { payment }, { within: '1m' })
    const { refund } = await change('make-refund', { payment, amount: '1.00', currency, reason: 'requested_by_customer' })
    await read('read-refund', { refund }, { has: { payment } })
    await read('find-refunds', { payment }, { has: has('refund', refund) })
    await part(async () => {
      // only a refund that goes back by bank transfer waits for the customer: https://docs.stripe.com/payments/customer-balance/refunding
      const words = {
        en: `Make a second payment in the test mode of Stripe, now by bank transfer, with "${mark}, transfer" as its description. Go on without it when your account takes no bank transfers.`,
        de: `Machen Sie im Testmodus von Stripe eine zweite Zahlung, diesmal per Überweisung, mit der Beschreibung „${mark}, transfer“. Machen Sie ohne sie weiter, wenn Ihr Konto keine Überweisungen annimmt.`,
      }
      const other = await person({ words, link: 'https://docs.stripe.com/payments/bank-transfers' }, async () => ((await read('find-payments', {}, { limit: 100 })) as any[]).find((one) => one.about?.includes(`${mark}, transfer`) && one.state === 'done'))
      await brought('payment', other)
      const waits = await change('make-refund', { payment: other.payment, amount: '1.00', currency: other.currency })
      await read('find-refunds', { state: 'needs_customer' }, { has: has('refund', waits.refund) })
      await change('cancel-refund', { refund: waits.refund })
    })
    await start('refund-failed', {}, null)
    await start('dispute-opened', {}, null)
  },
}
