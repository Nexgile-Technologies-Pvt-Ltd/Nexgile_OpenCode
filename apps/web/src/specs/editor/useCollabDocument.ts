/**
 * One open spec document, live (SPC-03 step 2): a ticket from SPC-02 (`POST …/documents/:id/collab-ticket`), SPC-02's
 * `createCollabProvider` with the person's offline copy, and what the page shows from it: the provider's status, why
 * it is read-only, the local edits not sent yet and the text the server would not take. A new document (the tab
 * changed) gets a new provider; the old one is destroyed.
 *
 * - The ticket comes from its own platform client, whose 401 does not sign the tab out: the page stays, says
 *   `signedOut` with a link to sign in again, and keeps the edits typed meanwhile in the offline copy (sent once the
 *   same person is back). The first request of that client fetches its CSRF token through `GET /api/v1/me`.
 * - When the provider starts again from the server's copy (rights lost with edits unsent, close 4409), `generation`
 *   changes and the editor binds to the new `doc`.
 * - Ticket requests still failing after 5 tries, and offline copies that cannot be opened, are reported through
 *   WEB-01's `CrashReporter` with the document id and the error's name only.
 * - When the browser says the network is gone (`offline`), the socket is closed and the provider told at once: an
 *   open WebSocket may otherwise wait minutes before it notices (its closing handshake too), and the status line would
 *   still say "Saved" while nothing is sent.
 * - The first ticket is asked for as the document opens, while the offline copy loads (`earlyTicket`): SPC-02's
 *   provider asks only once that copy is read, which takes about a second for a 512 KB document (SPC-03 AC16).
 */
import { useEffect, useRef, useState } from 'react'
import type { Doc as YDoc } from 'yjs'
import { createCollabProvider, yjsAdapter, type CollabProvider, type CollabReadOnlyReason, type CollabSocket, type CollabStatus, type CollabTicket, type SpecDocumentKind } from '@nexgile/spec-editor'
import type { PlatformClient } from '@nexgile/platform-client'
import { createWebPlatformClient } from '../../shell/platform'
import { listenForSignOut, noteSpecsPerson } from './offline-copies'
import { reportEditorProblem } from './report'

/**
 * The ticket's own client: a 401 here is the editor's `signedOut`, not the tab's sign-out. Its CSRF token comes from
 * its own `GET /api/v1/me` before its first ticket (a POST without one would be refused once first).
 */
let ticketClient: PlatformClient | null = null
let ticketClientToken: Promise<void> | null = null
async function collabTicket(orgId: string, documentId: string): Promise<CollabTicket> {
  ticketClient ??= createWebPlatformClient({ onUnauthorized: () => undefined })
  const client = ticketClient
  ticketClientToken ??= client.call('me.get', {}).then(
    me => client.setCsrfToken(me.csrfToken),
    error => {
      // asked again before the next ticket
      ticketClientToken = null
      throw error
    },
  )
  await ticketClientToken
  return client.call('specs.collab.ticket', { params: { orgId, documentId } })
}

/** How long an early ticket may wait for the provider's first ask (tickets last 60 s; SPC-02's `ticketTtlSeconds`). */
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

/**
 * The browser's WebSocket, closed when the window goes `offline`: the provider then says `offline`, keeps the edits
 * and tries again (its ticket requests fail until the network is back). The provider is told at once (close code 1006):
 * the closing handshake needs the network, so the socket's own `close` event can come much later, or only once the
 * network is back; the provider ignores a close of a socket it has already let go.
 */
export function closingWhenOffline(url: string, target: Pick<Window, 'addEventListener' | 'removeEventListener'> = window, open: (url: string) => WebSocket = u => new WebSocket(u)): CollabSocket {
  const socket = open(url)
  const collab = socket as unknown as CollabSocket
  const stopListening = () => target.removeEventListener('offline', onOffline)
  function onOffline() {
    stopListening()
    socket.close()
    collab.onclose?.({ code: 1006, reason: 'offline' })
  }
  target.addEventListener('offline', onOffline)
  socket.addEventListener('close', stopListening)
  return collab
}

/** After this many ticket requests failed in a row, the failure is reported (once per document). */
export const TICKET_FAILURES_REPORTED_AFTER = 5

export interface CollabDocumentState {
  provider: CollabProvider | null
  /** The document the editor binds to (a new one after the provider started again from the server's copy). */
  doc: YDoc | null
  /** Increases each time `doc` is replaced: the editor is created again. */
  generation: number
  status: CollabStatus
  readOnlyReason: CollabReadOnlyReason | null
  /** The last ticket's `access`, then what the socket says (null before the first ticket). */
  access: 'write' | 'read' | null
  /** Local edits the server has not been sent yet. */
  pending: number
  /** The person's text the server would not take, kept for **Copy my unsent text**. */
  unsentText: string | null
  /** What the person typed while offline in a part that somebody else took away meanwhile, for **Copy my words**. */
  removedText: string | null
  /** While `offline-stale`: when the oldest edit not sent was made (ISO), which the status line names. */
  staleSince: string | null
}

const INITIAL: CollabDocumentState = { provider: null, doc: null, generation: 0, status: 'connecting', readOnlyReason: null, access: null, pending: 0, unsentText: null, removedText: null, staleSince: null }

export interface UseCollabDocumentOptions {
  orgId: string
  documentId: string
  kind: SpecDocumentKind
  userId: string
  /** Tests and the perf page pass their own; default the ticket client above. */
  client?: Pick<PlatformClient, 'call'>
}

export function useCollabDocument({ orgId, documentId, kind, userId, client }: UseCollabDocumentOptions): CollabDocumentState {
  const [state, setState] = useState<CollabDocumentState>(INITIAL)
  const clientRef = useRef(client)
  clientRef.current = client

  useEffect(() => {
    let cancelled = false
    let provider: CollabProvider | null = null
    let failures = 0
    let reported = false
    let detachDoc: (() => void) | null = null
    setState(INITIAL)

    const read = (p: CollabProvider): Pick<CollabDocumentState, 'status' | 'readOnlyReason' | 'pending' | 'unsentText' | 'removedText' | 'staleSince'> => {
      const oldest = p.status() === 'offline-stale' ? p.oldestUnsentAt() : null
      return {
        status: p.status(),
        readOnlyReason: p.readOnlyReason(),
        pending: p.pendingUpdates(),
        unsentText: p.unsentText(),
        removedText: p.removedText(),
        staleSince: oldest === null ? null : new Date(oldest).toISOString(),
      }
    }

    // Local edits move `pending` (the status line says "Saving…" while the server lacks some)
    const watchDoc = (p: CollabProvider, doc: YDoc) => {
      detachDoc?.()
      const onUpdate = () => {
        if (cancelled) return
        // after the provider counted the update
        queueMicrotask(() => {
          if (cancelled) return
          setState(s => (s.pending === p.pendingUpdates() ? s : { ...s, pending: p.pendingUpdates() }))
        })
      }
      doc.on('update', onUpdate)
      detachDoc = () => doc.off('update', onUpdate)
    }

    const getTicket = async (): Promise<CollabTicket> => {
      try {
        const ticket = clientRef.current ? await clientRef.current.call('specs.collab.ticket', { params: { orgId, documentId } }) : await collabTicket(orgId, documentId)
        failures = 0
        if (!cancelled) setState(s => ({ ...s, access: ticket.access }))
        return ticket
      } catch (error) {
        failures++
        const status = (error as { status?: number } | null)?.status
        if (failures >= TICKET_FAILURES_REPORTED_AFTER && !reported && status !== 401 && status !== 403 && status !== 404) {
          reported = true
          reportEditorProblem(error, 'ticket', documentId)
        }
        throw error
      }
    }

    void (async () => {
      listenForSignOut()
      await noteSpecsPerson(userId)
      if (cancelled) return
      const doc = yjsAdapter.createDoc()
      try {
        provider = createCollabProvider({
          documentId,
          doc,
          kind,
          getTicket: earlyTicket(getTicket),
          createSocket: url => closingWhenOffline(url),
          offline: { storage: 'indexeddb', userId },
          onStatus: () => {
            if (cancelled || !provider) return
            const p = provider
            // after the first ticket, what the socket says: a document opened while approved can be written once it is
            // reopened (SPC-07), and one locked while open is read-only
            setState(s => ({ ...s, ...read(p), ...(s.access !== null ? { access: p.access() } : {}) }))
          },
          onDocReplaced: fresh => {
            if (cancelled || !provider) return
            const p = provider
            watchDoc(p, fresh)
            setState(s => ({ ...s, ...read(p), doc: fresh, generation: s.generation + 1 }))
          },
        })
      } catch (error) {
        reportEditorProblem(error, 'offlineCopy', documentId)
        return
      }
      const p = provider
      watchDoc(p, doc)
      setState(s => ({ ...s, ...read(p), provider: p, doc, generation: s.generation + 1 }))
      p.whenLoaded().catch(error => reportEditorProblem(error, 'offlineCopy', documentId))
    })()

    return () => {
      cancelled = true
      detachDoc?.()
      provider?.destroy()
    }
  }, [orgId, documentId, kind, userId])

  return state
}
