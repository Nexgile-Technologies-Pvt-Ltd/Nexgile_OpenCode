import { Refused } from './refused.ts'

/** Another service of the shop, asked over HTTP. What it refuses is refused here in the same words. */
export interface Neighbour {
  ask<T>(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<T>
}

const LONGEST_WAIT_MS = 10_000

export function neighbour(name: string, address: string, call: typeof fetch = fetch): Neighbour {
  return {
    async ask<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
      const answer = await call(`${address}${path}`, {
        method,
        headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(LONGEST_WAIT_MS),
      }).catch(() => { throw new Refused('no_answer', `A part of the shop (${name}) does not answer at the moment. Please try again in a minute.`, 503) })
      const said = await answer.json() as { code: string; message: string }
      if (!answer.ok) throw new Refused(said.code, said.message, answer.status)
      return said as T
    },
  }
}
