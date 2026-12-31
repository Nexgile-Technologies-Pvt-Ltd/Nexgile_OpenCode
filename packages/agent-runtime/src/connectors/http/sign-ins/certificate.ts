/**
 * The certificate that a connection shows on the line (mutual TLS), beside whatever else it signs in with.
 *
 * With TLS 1.3 a system refuses a certificate only after the first request has left, and a line that breaks says nothing about what became of a
 * write. So before a write goes over such a line for the first time, a question without any meaning goes over it. When that one comes back, the
 * certificate is good. When it does not, the write has never left, and nobody has to find out what became of it.
 */
import type { Fetch } from '../../../http/index.ts'
import { CallFailure, networkFailure } from '../../failure.ts'
import type { HttpSettings } from '../settings.ts'
import { digestOf } from '../tokens.ts'
import type { Certificate } from '../../../secrets/keys.ts'

const ASK_WITHIN_MS = 10_000
/** After so long without a write, a certificate may have been taken back meanwhile. */
const KNOWN_MS = 10 * 60_000

/** The same way to the outside, with this certificate on each line. Lines with different certificates are never the same one. */
export const showing = (fetch: Fetch, { cert, key }: Certificate): Fetch => (input, init) => fetch(input, { ...init, tls: { ...(init as { tls?: object } | undefined)?.tls, cert, key } } as RequestInit)

/** `trusted_at`: the hosts for which the authority speaks. Without it, the one of the address. A system can have several, or none of the company's own. */
export type Trust = Pick<HttpSettings, 'url' | 'ca'> & { trusted_at?: readonly string[] }

/** The same way, where the settings name the authority that has signed the certificate of the system. It speaks for no other host. */
export const trusting = (fetch: Fetch, { url, ca, trusted_at: hosts = [new URL(url).hostname] }: Trust): Fetch =>
  ca === undefined
    ? fetch
    : (input, init) => {
        const isSystem = hosts.includes(new URL(input instanceof Request ? input.url : input).hostname)
        return fetch(input, isSystem ? ({ ...init, tls: { ...(init as { tls?: object } | undefined)?.tls, ca } } as RequestInit) : init)
      }

/** What to repair where the system's own certificate is not trusted: here a connection can name the authority itself. */
export function trustFailure(failure: CallFailure, { ca, trusted_at: hosts }: Omit<Trust, 'url'>): CallFailure {
  if (failure.code !== 'not_trusted' || hosts?.length === 0) return failure
  const words = ca === undefined ? ' It can also stand in "ca" of this connection, for this system alone.' : ' The connection names the authority in "ca", and then no other one counts for this system.'
  return new CallFailure(failure.kind, failure.code, failure.message + words, failure.mayPass)
}

const day = (at: Date): string => `${at.toISOString().slice(0, 16).replace('T', ' ')} UTC`

/** Rejects one that holds not yet or no longer: no system would take it, and here it is certain that nothing has left. */
export function checkHolds({ startsAt, endsAt }: Certificate, now: Date, system: string): void {
  if (endsAt <= now) throw new CallFailure('not_sent', 'sign_in_needed', `The certificate with which the Runtime signs in to ${system} ended on ${day(endsAt)}. Put a new one into the secret of the connection.`)
  if (startsAt > now) throw new CallFailure('not_sent', 'sign_in_needed', `The certificate with which the Runtime signs in to ${system} holds from ${day(startsAt)}, and the clock of the Runtime says ${day(now)}.`)
}

/** What a broken line means where a certificate was shown. */
export function certificateFailure(error: unknown, system: string): CallFailure {
  const failure = networkFailure(error, system)
  if (failure.kind === 'not_sent') return failure
  return new CallFailure(failure.kind, failure.code, `The line to ${system} broke while the certificate was shown. The system may not accept the certificate of the connection, or it speaks neither TLS 1.2 nor TLS 1.3.`, failure.mayPass)
}

/** Whether the other side has ended a line on which a certificate was shown, before any answer. It does so with one that it does not take. */
export const breaksLine = (error: unknown): boolean => !(error instanceof Error && error.name === 'TimeoutError') && networkFailure(error, '').code === 'connection_lost'

export class KnownLines {
  private readonly known = new Map<string, number>()

  constructor(private readonly now: () => Date) {}

  private readonly keyOf = (url: string, { cert }: Certificate): string => digestOf(new URL(url).origin, cert)

  /** Before a write: whether the system lets this certificate in. Any answer at all says yes. */
  async check(url: string, certificate: Certificate, fetch: Fetch, signal: AbortSignal, system: string): Promise<void> {
    const key = this.keyOf(url, certificate)
    if ((this.known.get(key) ?? 0) > this.now().getTime()) return
    try {
      const response = await fetch(url, { method: 'HEAD', redirect: 'manual', keepalive: false, headers: { 'user-agent': 'Nexgile-Agents' }, signal: AbortSignal.any([signal, AbortSignal.timeout(ASK_WITHIN_MS)]) })
      await response.body?.cancel()
    } catch (error) {
      signal.throwIfAborted()
      const { code, message, mayPass, kind } = certificateFailure(error, system)
      throw kind === 'not_sent' ? new CallFailure(kind, code, message, mayPass) : new CallFailure('not_sent', 'sign_in_needed', message)
    }
    this.known.set(key, this.now().getTime() + KNOWN_MS)
  }

  /** After a line broke: the next write asks first again. */
  forget(url: string, certificate: Certificate): void {
    this.known.delete(this.keyOf(url, certificate))
  }
}
