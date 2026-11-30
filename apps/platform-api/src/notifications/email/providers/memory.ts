/**
 * The `memory` email provider (tests): keeps every message it accepted. A message whose idempotency key it already
 * accepted is answered with the same id and not kept twice, as a real provider's idempotency key does. `failWith`
 * makes the next sends throw, to test retries and bounces.
 */
import type { EmailMessage, EmailProvider } from '../provider.ts'

export class MemoryEmailProvider implements EmailProvider {
  readonly name = 'memory'
  readonly messages: EmailMessage[] = []
  /** Every call to `send`, also the failed and repeated ones. */
  attempts = 0
  private readonly byKey = new Map<string, string>()
  private failures: Array<() => Error> = []
  private afterSend: ((msg: EmailMessage) => void | Promise<void>) | null = null

  async send(msg: EmailMessage, signal: AbortSignal): Promise<{ providerMessageId: string }> {
    this.attempts += 1
    signal.throwIfAborted()
    const failure = this.failures.shift()
    if (failure) throw failure()
    let id = this.byKey.get(msg.idempotencyKey)
    if (!id) {
      id = `memory:${this.messages.length + 1}`
      this.byKey.set(msg.idempotencyKey, id)
      this.messages.push(msg)
    }
    if (this.afterSend) await this.afterSend(msg)
    return { providerMessageId: id }
  }

  /** The next `times` sends throw what `make` returns. */
  failWith(make: () => Error, times = 1): void {
    for (let i = 0; i < times; i += 1) this.failures.push(make)
  }

  /** Called after a message was accepted, before `send` returns (a hook that throws simulates a crash after sending). */
  onAfterSend(fn: ((msg: EmailMessage) => void | Promise<void>) | null): void {
    this.afterSend = fn
  }

  /** The messages to one address. */
  to(address: string): EmailMessage[] {
    return this.messages.filter((m) => m.to.toLowerCase() === address.toLowerCase())
  }

  clear(): void {
    this.messages.length = 0
    this.byKey.clear()
    this.failures = []
    this.afterSend = null
    this.attempts = 0
  }
}
