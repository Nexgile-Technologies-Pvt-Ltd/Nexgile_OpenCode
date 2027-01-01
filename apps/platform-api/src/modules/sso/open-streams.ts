/**
 * The event streams that are open when an organisation makes its own sign-in a must, or verifies the domain of somebody (LST-3): each request is refused from
 * then on, and a stream that was let in before would go on telling what happens in the organisation. The line to a workspace is asked by the gateway, a document
 * that several people write in by `specs/collab/service.ts`.
 */
import type { Db } from '@nexgile/db'
import { hasToSignInThere, memberIdOf } from '../../authz/authorize.ts'
import type { Principal } from '../../http/context.ts'
import type { Logger } from '../../observability/logger.ts'
import type { StreamEnd } from '../address-lists/streams.ts'
import { MEMBERSHIP_CHANGED_CHANNEL, parseMembershipChange } from '../orgs/store.ts'

interface Open {
  orgId: string
  userId: string
  principal: Principal
  end: () => void
}

export class OpenStreams {
  private readonly open = new Set<Open>()
  private listening: Promise<{ unlisten(): Promise<void> } | null> | null = null

  constructor(private readonly deps: { db: Pick<Db, 'withOrg' | 'listen'>; logger: Logger; ssoEnforcementOff?: boolean }) {}

  /** Ends the stream of this caller once they have to sign in through the organisation. */
  onceToSignIn(principal: Principal, orgId: string): StreamEnd {
    return (end) => {
      const userId = memberIdOf(principal)
      if (userId === null || this.deps.ssoEnforcementOff) return () => undefined
      const one = { orgId, userId, principal, end }
      this.open.add(one)
      void this.listen()
      return () => void this.open.delete(one)
    }
  }

  /** `userId` null: everybody of the organisation. */
  async look(orgId?: string, userId: string | null = null): Promise<void> {
    await Promise.all(
      [...this.open]
        .filter((one) => (orgId === undefined || one.orgId === orgId) && (userId === null || one.userId === userId))
        .map(async (one) => {
          try {
            const has = await this.deps.db.withOrg(one.orgId, (tx) => hasToSignInThere(tx, one.principal), { userId: one.userId, name: 'sso.open_streams' })
            if (has) one.end()
          } catch (err) {
            this.deps.logger.warn('Whether an open stream may go on could not be read', { event: 'sso_open_stream_failed', org_id: one.orgId, error_message: err instanceof Error ? err.message.slice(0, 300) : 'error' })
          }
        }),
    )
  }

  async stop(): Promise<void> {
    const listening = this.listening
    this.listening = null
    await (await listening)?.unlisten()
  }

  private listen(): Promise<unknown> {
    this.listening ??= this.startsListening()
    return this.listening
  }

  private async startsListening(): Promise<{ unlisten(): Promise<void> } | null> {
    // after `listening` is set, so that a failure below can take it back
    await Promise.resolve()
    try {
      return await this.deps.db.listen(
        MEMBERSHIP_CHANGED_CHANNEL,
        (payload) => {
          const of = parseMembershipChange(payload)
          if (of) void this.look(of.orgId, of.userId)
        },
        // what came while the listener was away nobody knows
        { onListen: () => void this.look() },
      )
    } catch (err) {
      this.deps.logger.warn('Open streams cannot hear of a new sign-in', { event: 'sso_open_streams_listen_failed', error_message: err instanceof Error ? err.message.slice(0, 300) : 'error' })
      // the next stream tries again
      this.listening = null
      return null
    }
  }
}
