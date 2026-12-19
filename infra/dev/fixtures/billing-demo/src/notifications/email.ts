import type { Invoice } from '../billing/index.ts'

/** The email that sends an invoice: its subject and text. */
export function invoiceEmail(invoice: Invoice): { subject: string; text: string } {
  const total = (invoice.totalCents / 100).toFixed(2)
  return { subject: `Invoice ${invoice.number}`, text: `Your invoice for ${invoice.month} is ${total}.` }
}
