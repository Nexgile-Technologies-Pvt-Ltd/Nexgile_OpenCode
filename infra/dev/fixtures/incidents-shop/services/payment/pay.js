/** Asks the payment provider. It answers within 0.9 to 1.6 seconds, and takes up to 6 on a busy day. */
import settings from '../../config/payment.json' with { type: 'json' }

export class TookTooLong extends Error {}

export async function pay(provider, payment, { answerWithinMs = settings.answerWithinMs } = {}) {
  let timer
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new TookTooLong(`the provider did not answer within ${answerWithinMs} ms`)), answerWithinMs)
  })
  try {
    return await Promise.race([provider.charge(payment), late])
  } finally {
    clearTimeout(timer)
  }
}
