import type { Invoice } from './invoice.ts'

export interface CardProvider {
  charge(accountId: string, amountCents: number): Promise<'paid' | 'declined'>
}

export type ChargeResult = { status: 'paid'; attempts: number } | { status: 'failed'; attempts: number }

/** Charges an invoice to the account's card on file; a declined card is tried twice more, then the charge fails. */
export async function chargeInvoice(invoice: Invoice, provider: CardProvider): Promise<ChargeResult> {
  if (invoice.totalCents <= 0) return { status: 'paid', attempts: 0 }
  for (let attempt = 1; attempt <= 3; attempt++) {
    if ((await provider.charge(invoice.accountId, invoice.totalCents)) === 'paid') return { status: 'paid', attempts: attempt }
  }
  return { status: 'failed', attempts: 3 }
}
