import { pause, systemClock } from '../clock/index.ts'
import type { Clock, ModelAnswer, ModelClient } from '../contracts/index.ts'

/**
 * Asks, and waits here until it has its turn at a vendor that takes only so many questions in a minute. For work whose clock is not that of the vendor: the time of a test goes forward by
 * itself when all of it waits, and the minute of the vendor does not.
 */
export async function callInItsTurn(client: Pick<ModelClient, 'call'>, [request, signal, watch]: Parameters<ModelClient['call']>, clock: Clock = systemClock): Promise<ModelAnswer> {
  for (const before: ModelAnswer['tries'] = []; ; ) {
    const answer = await client.call(request, signal, watch)
    const tries = [...before, ...answer.tries]
    if (answer.kind !== 'failed' || !answer.inLine) return { ...answer, tries }
    before.push(...answer.tries)
    request.waitsInLine?.(true)
    try {
      await pause(clock, answer.retryAfterMs ?? 0, signal)
    } catch (error) {
      if (!signal?.aborted || !request.tellsWhenCut) throw error
      const { inLine: _, ...failed } = answer
      return { ...failed, code: 'canceled', message: '', retryAfterMs: null, tries }
    } finally {
      request.waitsInLine?.(false)
    }
  }
}
