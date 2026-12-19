import { taxRateOf } from './tax.ts'

export interface InvoiceLine {
  description: string
  amountCents: number
}

export interface Invoice {
  /** `INV-<year>-<month>-<n>`: numbered per month, from 1. */
  number: string
  accountId: string
  month: string
  lines: InvoiceLine[]
  taxCents: number
  totalCents: number
}

const issued = new Map<string, number>()

/** The month's invoice for an account: one line per usage record, tax by the account's country. */
export function createInvoice(accountId: string, month: string, usage: InvoiceLine[], country: string): Invoice {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error('month_invalid')
  if (usage.length === 0) throw new Error('nothing_to_bill')
  const n = (issued.get(month) ?? 0) + 1
  issued.set(month, n)
  const subtotal = usage.reduce((sum, line) => sum + line.amountCents, 0)
  const taxCents = Math.round(subtotal * taxRateOf(country))
  return { number: `INV-${month}-${n}`, accountId, month, lines: usage, taxCents, totalCents: subtotal + taxCents }
}
