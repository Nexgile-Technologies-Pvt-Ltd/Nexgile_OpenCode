/** A hundred made-up invoices as an agent would have read them, twenty of them with a sum that is wrong (EVA-5). The same ones each time. */
export interface MadeInvoice {
  number: string
  lines: Array<{ text: string; amount: string }>
  total: string
}
export const INVOICES = 100
export const PLANTED = 20

const cents = (amount: number): string => `${amount < 0 ? '-' : ''}${Math.floor(Math.abs(amount) / 100)}.${String(Math.abs(amount) % 100).padStart(2, '0')}`
const TEXTS = ['Glühwein für Köln', 'Paper, A4 – 500 sheets', 'Repair 修理', 'Delivery 🚚', '"Quoted", with a comma', 'Discount']

/** What is wrong with it: a cent too much, digits that changed places, a line that was left out, a discount that was added. Null: nothing. */
export function madeInvoices(): Array<{ invoice: MadeInvoice; planted: string | null }> {
  let seed = 20_260_101
  const next = (below: number): number => (seed = (seed * 48_271) % 2_147_483_647) % below
  const wrong = new Set<number>()
  while (wrong.size < PLANTED) wrong.add(next(INVOICES))
  const HOW = ['two cents', 'digits', 'left out', 'discount'] as const
  let nth = 0
  return Array.from({ length: INVOICES }, (_, index) => {
    const amounts = Array.from({ length: 1 + next(12) }, () => 1 + next(250_000))
    // each fourth one has a discount, and that is no mistake
    const discount = index % 4 === 0 || wrong.has(index) ? 100 + next(2_000) : 0
    if (discount > 0) amounts.push(-discount)
    const sum = amounts.reduce((all, amount) => all + amount, 0)
    const lines = amounts.map((amount, line) => ({ text: amount < 0 ? TEXTS.at(-1)! : TEXTS[line % (TEXTS.length - 1)]!, amount: cents(amount) }))
    const planted = wrong.has(index) ? HOW[nth++ % HOW.length]! : null
    const total = { 'two cents': sum + 2, digits: sum + 90, 'left out': sum - amounts[0]!, discount: sum + 2 * discount }
    return { invoice: { number: `INV-${1000 + index}`, lines, total: cents(planted === null ? sum : total[planted]) }, planted }
  })
}
