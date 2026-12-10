/**
 * One form's submissions (SPC-16 step 6a): at most one request at a time (a double click sends one), and one
 * `Idempotency-Key` (PLT-13's `client.call` option) per submission: sending the same values again after a failure (a
 * network drop, a 503, Retry) reuses the key, so the server creates one project or spec however often it is sent;
 * changed values, or a success, start a new key.
 */
import { createIdempotencyKey } from '@nexgile/platform-client'

export type SubmitOutcome<R> = { kind: 'done'; value: R } | { kind: 'busy' } | { kind: 'failed'; error: unknown }

export class Submitter<B, R> {
  private inFlight = false
  private last: { body: string; key: string } | null = null

  constructor(
    private readonly send: (body: B, idempotencyKey: string) => Promise<R>,
    private readonly newKey: () => string = createIdempotencyKey,
  ) {}

  get busy(): boolean {
    return this.inFlight
  }

  async submit(body: B): Promise<SubmitOutcome<R>> {
    if (this.inFlight) return { kind: 'busy' }
    const text = JSON.stringify(body)
    const key = this.last && this.last.body === text ? this.last.key : this.newKey()
    this.last = { body: text, key }
    this.inFlight = true
    try {
      const value = await this.send(body, key)
      this.last = null
      return { kind: 'done', value }
    } catch (error) {
      return { kind: 'failed', error }
    } finally {
      this.inFlight = false
    }
  }
}
