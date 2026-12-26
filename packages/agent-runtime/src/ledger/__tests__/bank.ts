/**
 * A made-up business system with the faults of AFD-5's Ledgerly, in this process and on the clock of the test: it books
 * refunds, and knows the truth. `infra/dev/fake-business.ts` has the same over HTTP.
 */
import type { Clock } from '../../contracts/index.ts'
import type { AttemptTools } from '../resolve.ts'
import type { Evidence, LedgerAttempt } from '../types.ts'

export type Fault = 'none' | 'lost_answer' | 'late' | 'twice' | 'error_500' | 'refuses' | 'refuses_attempt' | 'down'

export class Bank {
  readonly refunds: Array<{ id: string; invoice: string; key: string | null }> = []
  /** For the next calls, one each. */
  faults: Fault[] = []
  /** Reading does not work. */
  isBlind = false
  lateBy = 5_000
  /** A yes is only a yes: how long it takes until a look shows it. Null: the answer itself is taken as proof. */
  showsAfter: number | null = null
  calls = 0
  looks = 0
  private readonly waiting: Array<{ at: number; work: () => void }> = []

  constructor(
    private readonly clock: Pick<Clock, 'now'>,
    /** It keeps keys, and does not book twice for one. */
    private readonly knowsKeys: boolean,
  ) {}

  private catchUp(): void {
    for (const one of this.waiting.splice(0)) {
      if (one.at <= this.clock.now().getTime()) one.work()
      else this.waiting.push(one)
    }
  }

  private book(invoice: string, key: string | null): string {
    const known = this.knowsKeys && key !== null ? this.refunds.find((r) => r.key === key) : undefined
    if (known) return known.id
    const id = `rf-${this.refunds.length + 1}`
    this.refunds.push({ id, invoice, key })
    return id
  }

  readonly tools: AttemptTools = {
    call: async (a: LedgerAttempt): Promise<Evidence> => {
      this.catchUp()
      this.calls++
      const invoice = String(a.input.invoiceId)
      const key = this.knowsKeys ? a.sentKey : null
      switch (this.faults.shift() ?? 'none') {
        case 'none':
          if (this.showsAfter !== null) {
            this.waiting.push({ at: this.clock.now().getTime() + this.showsAfter, work: () => this.book(invoice, key) })
            return { saw: 'said_done', output: { refund: 'rf-answer' } }
          }
          return { saw: 'happened', output: { refund: this.book(invoice, key) } }
        case 'lost_answer':
          this.book(invoice, key)
          throw new Error('the connection was closed')
        case 'late':
          this.waiting.push({ at: this.clock.now().getTime() + this.lateBy, work: () => this.book(invoice, key) })
          return { saw: 'unclear', code: 'http_504', message: 'HTTP 504' }
        case 'twice':
          this.refunds.push({ id: 'rf-first', invoice, key }, { id: 'rf-second', invoice, key })
          return { saw: 'happened', output: { refund: 'rf-first' } }
        case 'error_500':
          return { saw: 'unclear', code: 'http_500', message: 'HTTP 500' }
        case 'refuses':
          return { saw: 'not_happened', code: 'http_409', message: 'The invoice is locked.' }
        case 'refuses_attempt':
          return { saw: 'not_happened', code: 'no_worker', message: 'No call of this attempt did anything.', ofAttempt: true }
        case 'down':
          return { saw: 'not_happened', code: 'no_connection', message: 'The system cannot be reached.', notArrived: true }
      }
    },
    look: async (a: LedgerAttempt): Promise<Evidence> => {
      this.catchUp()
      this.looks++
      if (this.isBlind) throw new Error('HTTP 503')
      const found = this.refunds.filter((r) => r.invoice === a.input.invoiceId)
      return found.length === 0 ? { saw: 'not_happened', code: 'not_there', message: 'There is no refund for this invoice.' } : { saw: 'happened', output: { refund: found[0]!.id }, times: found.length }
    },
  }

  /** How often the invoice was really refunded, late ones included. */
  booked(a: LedgerAttempt): number {
    this.catchUp()
    return this.refunds.filter((r) => r.invoice === a.input.invoiceId).length
  }
}
