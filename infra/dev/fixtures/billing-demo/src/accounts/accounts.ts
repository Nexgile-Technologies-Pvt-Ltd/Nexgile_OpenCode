import { createInvoice, type InvoiceLine } from '../billing/index.ts'

export interface Account {
  id: string
  country: string
  closedAt: string | null
}

/** Closes an account: its last month is billed at once. */
export function closeAccount(account: Account, month: string, usage: InvoiceLine[]) {
  account.closedAt = new Date().toISOString()
  return usage.length > 0 ? createInvoice(account.id, month, usage, account.country) : null
}
