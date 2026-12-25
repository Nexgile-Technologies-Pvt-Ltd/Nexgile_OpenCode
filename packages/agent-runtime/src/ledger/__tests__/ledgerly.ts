/** The refund of the made-up finance system Ledgerly (AFD-5) over HTTP, as the gateway will call it: with a key, or on the old route that knows none. */
import { DEV_LEDGERLY } from '../../../../../infra/dev/fake-business.ts'
import type { AttemptTools } from '../resolve.ts'
import type { Evidence, LedgerAttempt } from '../types.ts'

const headers = { 'x-api-key': DEV_LEDGERLY.apiKeys.clerk, 'content-type': 'application/json' }

/** A paid invoice of its own. Returns its id. */
export async function addInvoice(url: string, total = '1000.00'): Promise<string> {
  const response = await fetch(`${url}/invoices`, { method: 'POST', headers, body: JSON.stringify({ customerId: 'cus-1001', total, currency: 'EUR' }) })
  if (response.status !== 201) throw new Error(`Ledgerly: HTTP ${response.status}`)
  return ((await response.json()) as { id: string }).id
}

export async function refundsOf(url: string, invoiceId: string, signal?: AbortSignal): Promise<Array<{ id: string; amount: string }>> {
  const response = await fetch(`${url}/refunds?invoiceId=${encodeURIComponent(invoiceId)}`, { headers, ...(signal ? { signal } : {}) })
  if (response.status !== 200) throw new Error(`HTTP ${response.status}`)
  const body = (await response.json()) as { items?: unknown }
  // an answer of another shape is not "there is none"
  if (!Array.isArray(body.items)) throw new Error('the answer has another shape')
  return body.items as Array<{ id: string; amount: string }>
}

export const ledgerlyTools = (url: string): AttemptTools => ({
  async call(a: LedgerAttempt, signal: AbortSignal): Promise<Evidence> {
    const { invoiceId, amount } = a.input as { invoiceId: string; amount: string }
    const response = a.keyIsSent
      ? await fetch(`${url}/refunds`, { method: 'POST', headers: { ...headers, 'idempotency-key': a.sentKey }, body: JSON.stringify({ invoiceId, amount, currency: 'EUR' }), signal })
      : await fetch(`${url}/invoices/${invoiceId}/refund`, { method: 'POST', headers, body: JSON.stringify({ amount }), signal })
    if (response.status >= 500 || response.status === 429) return { saw: 'unclear', code: `http_${response.status}`, message: `HTTP ${response.status}` }
    const body = (await response.json()) as { id?: string; ok?: boolean; refund?: { id: string }; message?: string; error?: { code: string; message: string } }
    const id = body.id ?? body.refund?.id
    if (response.ok && id !== undefined) return { saw: 'happened', output: { refund: id } }
    if (body.ok === false || body.error) return { saw: 'not_happened', code: `http_${response.status}`, message: body.message ?? body.error?.message ?? '' }
    return { saw: 'unclear', code: 'wrong_shape', message: 'The answer has another shape.' }
  },
  async look(a: LedgerAttempt, signal: AbortSignal): Promise<Evidence> {
    const found = await refundsOf(url, String(a.input.invoiceId), signal)
    return found.length === 0 ? { saw: 'not_happened', code: 'not_there', message: 'There is no refund for this invoice.' } : { saw: 'happened', output: { refund: found[0]!.id }, times: found.length }
  },
})
