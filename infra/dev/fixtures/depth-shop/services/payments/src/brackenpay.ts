import type { Cents } from '../../../packages/common/src/money.ts'
import { wrongInput } from '../../../packages/common/src/refused.ts'

export interface Charge {
  /** The same reference twice is charged once. */
  reference: string
  token: string
  amount: Cents
}

/** Brackenpay, the company that charges the cards. */
export interface Brackenpay {
  keepCard(card: { number: string; expires: string; code: string }): Promise<{ token: string; lastFour: string }>
  charge(charge: Charge): Promise<{ paid: boolean; reason: string | null }>
  refund(refund: Charge): Promise<void>
}

/** Nobody knows whether the card was charged. */
export class NoAnswer extends Error {}

const LONGEST_WAIT_MS = 10_000

export function brackenpay(address: string, key: string, call: typeof fetch = fetch): Brackenpay {
  const post = async (path: string, body: unknown): Promise<Response> => {
    const answer = await call(`${address}${path}`, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(LONGEST_WAIT_MS) })
      .catch((error: unknown) => { throw new NoAnswer(String(error)) })
    if (answer.status >= 500) throw new NoAnswer(`Brackenpay answered ${answer.status}`)
    return answer
  }
  return {
    async keepCard(card) {
      const answer = await post('/cards', card)
      if (!answer.ok) throw wrongInput('This is not the number of a card. Please check it.')
      return await answer.json() as { token: string; lastFour: string }
    },
    async charge(charge) {
      const answer = await post('/charges', charge)
      return answer.ok ? { paid: true, reason: null } : { paid: false, reason: (await answer.json() as { reason: string }).reason }
    },
    async refund(refund) {
      const answer = await post('/refunds', refund)
      if (!answer.ok) throw new Error(`Brackenpay refused the refund ${refund.reference}`)
    },
  }
}
