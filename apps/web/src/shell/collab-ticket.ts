/**
 * The tickets of a document's live connection (SPC-02's `POST …/documents/:id/collab-ticket`;
 * `specs/editor/useCollabDocument.ts` opens the connection).
 *
 * - They come from a platform client of their own, whose 401 does not sign the tab out: the document stays, with a link
 *   to sign in again, and keeps what is typed meanwhile.
 * - That client begins with the CSRF token that the tab's session has: both send the same cookie, and the token belongs
 *   to the session. Only without one it asks `GET /api/v1/me` itself first. An old token (the person signed in again in
 *   another tab) is refused once; the client then gets the new one by itself and keeps it.
 * - The ticket is asked for as soon as it is known which document opens (`askTicketSoon`): with the document's details,
 *   by `read-ahead.ts` while the page's code is still on the way, or by the page. The page around the text asks for
 *   some forty answers of its own; a ticket behind them lets the whole text wait, 0.6 s for a 512 KB document
 *   (SPC-03 AC16).
 * - The provider asks for its first ticket only once the offline copy is read, about a second for such a document;
 *   `earlyTicket` asks as the document opens.
 */
import type { CollabTicket } from '@nexgile/spec-editor'
import type { PlatformClient } from '@nexgile/platform-client'
import { createWebPlatformClient, isSamePerson, tabCsrfToken } from './platform'

/** How long a ticket that came early may wait for each of its two takers (tickets last 60 s; SPC-02's `ticketTtlSeconds`). */
export const EARLY_TICKET_MS = 10_000

/**
 * `ask`, called once at once: the first call of the function returned gets that ticket if it came at most `fresh` ms
 * before (by this browser's clock, never the server's `expiresAt`); later calls, a failed early ask and an older
 * ticket ask again.
 */
export function earlyTicket<T>(ask: () => Promise<T>, now: () => number = () => Date.now(), fresh = EARLY_TICKET_MS): () => Promise<T> {
  let early: Promise<{ ticket: T; at: number } | null> | null = ask().then(
    ticket => ({ ticket, at: now() }),
    () => null,
  )
  return async () => {
    const first = early
    early = null
    const got = first ? await first : null
    if (got && now() - got.at <= fresh) return got.ticket
    return ask()
  }
}

type Client = Pick<PlatformClient, 'call' | 'setCsrfToken'>

export class CollabTickets {
  private made: Client | null = null
  /** The tab's token that the client was given last: the same one is not given twice, since the client may have a newer one. */
  private given: string | null = null
  private ownToken: Promise<void> | null = null
  private soon: { key: string; take: () => Promise<CollabTicket> } | null = null

  constructor(private readonly deps: { client: () => Client; tabToken: () => string | null; now?: () => number }) {}

  private async request(orgId: string, documentId: string): Promise<CollabTicket> {
    const client = (this.made ??= this.deps.client())
    const token = this.deps.tabToken()
    if (token !== null) {
      if (token !== this.given) client.setCsrfToken((this.given = token))
    } else {
      this.ownToken ??= client.call('me.get', {}).then(
        me => client.setCsrfToken(me.csrfToken),
        error => {
          // asked again before the next ticket
          this.ownToken = null
          throw error
        },
      )
      await this.ownToken
    }
    return client.call('specs.collab.ticket', { params: { orgId, documentId } })
  }

  /** Asks now for the ticket that `ticket` gives for this document next. Another document's early ticket is forgotten. */
  askSoon(orgId: string, documentId: string): void {
    const key = `${orgId}:${documentId}`
    if (this.soon?.key !== key) this.soon = { key, take: earlyTicket(() => this.request(orgId, documentId), this.deps.now) }
  }

  /** Signed out: the ticket of the person before is nobody's. */
  forget(): void {
    this.soon = null
  }

  /** A ticket for one connection: the one asked for early while it is fresh, once, else a new one. */
  ticket(orgId: string, documentId: string): Promise<CollabTicket> {
    const { soon } = this
    if (soon?.key !== `${orgId}:${documentId}`) return this.request(orgId, documentId)
    this.soon = null
    return soon.take()
  }
}

const tickets = new CollabTickets({ client: () => createWebPlatformClient({ onUnauthorized: () => undefined, isSamePerson }), tabToken: () => tabCsrfToken() })

/** The person opens this document next: its ticket is asked for now, if that has not been done yet. */
export const askTicketSoon = (orgId: string, documentId: string): void => tickets.askSoon(orgId, documentId)

export const forgetTickets = (): void => tickets.forget()

export const collabTicket = (orgId: string, documentId: string): Promise<CollabTicket> => tickets.ticket(orgId, documentId)
