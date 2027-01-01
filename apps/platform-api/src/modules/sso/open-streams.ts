/**
 * The event streams that are open when their caller may not ask any more. Each request is refused from then on, and a stream that was let in before would go on
 * telling. It ends when its session is over (signed out, also from another device, taken back, or past its limits), and that of an organisation as well when the organisation is
 * deleted or suspended, or its own key was taken away, and when it makes its own sign-in a must or verifies the domain of somebody (LST-3). The line to a workspace is asked by
 * the gateway, a document that several people write in by `specs/collab/service.ts`.
 */
import type { Db } from '@nexgile/db'
import { hasToSignInThere, memberIdOf } from '../../authz/authorize.ts'
import { isOrgOpen } from '../../authz/halted.ts'
import type { Principal } from '../../http/context.ts'
import { Turns } from '../../http/turns.ts'
import type { Logger } from '../../observability/logger.ts'
import type { StreamEnd } from '../address-lists/streams.ts'
import { isStillSignedIn, revokedSession, SESSIONS_LOOK_MS, sessionsThatAreOver } from '../identity/still-signed-in.ts'
import { SESSION_REVOKED_CHANNEL } from '../identity/store.ts'
import { MEMBERSHIP_CHANGED_CHANNEL, parseMembershipChange } from '../orgs/store.ts'

interface Open {
  /** Null: a stream of the person alone, as that of their notifications. */
  orgId: string | null
  userId: string
  /** Null: a token, which is no session. */
  sessionId: string | null
  principal: Principal
  end: () => void
}

/** So many streams are asked about at the same moment: after the database was away all of them are, and whoever waits for a page must not wait behind that (LST-4). */
const LOOKS_AT_ONCE = 4

/** What is heard while a request is still on its way to its stream concerns that stream too: it is looked at when it opens as long after that. */
const HEARD_MS = 60_000

interface Listening {
  unlisten(): Promise<void>
}

export class OpenStreams {
  private readonly open = new Set<Open>()
  private readonly turns = new Turns(LOOKS_AT_ONCE)
  /** When something was heard about a session or an organisation last, the oldest first. */
  private readonly heard = new Map<string, number>()
  private listening: Promise<Listening | null> | null = null
  private looksAgain: ReturnType<typeof setInterval> | null = null

  constructor(private readonly deps: { db: Pick<Db, 'withOrg' | 'withUser' | 'system' | 'listen'>; logger: Logger; ssoEnforcementOff?: boolean }) {}

  /** Ends the stream of this caller once a request of theirs would be refused. */
  onceRefused(principal: Principal, orgId: string | null): StreamEnd {
    return (end) => {
      const userId = memberIdOf(principal)
      if (userId === null) return () => undefined
      const one = { orgId, userId, sessionId: principal.kind === 'user' ? principal.sessionId : null, principal, end }
      this.open.add(one)
      void this.listen()
      this.looksAgain ??= setInterval(() => void this.endsWhatRanOut(), SESSIONS_LOOK_MS)
      if (this.wasHeard(one.sessionId) || this.wasHeard(orgId)) void this.lookAt(one, true)
      return () => void this.open.delete(one)
    }
  }

  private async isRefused({ orgId, principal, sessionId, userId }: Open, withSession: boolean): Promise<boolean> {
    if (withSession && sessionId !== null && !(await isStillSignedIn(this.deps.db, userId, sessionId))) return true
    if (orgId === null) return false
    return this.deps.db.withOrg(
      orgId,
      async (tx) => !(await isOrgOpen(tx)) || (await hasToSignInThere(tx, principal, this.deps.ssoEnforcementOff ? { ssoEnforcementOff: true } : {})),
      { userId, name: 'sso.open_streams' },
    )
  }

  private hear(id: string): void {
    const now = Date.now()
    this.heard.delete(id)
    this.heard.set(id, now)
    for (const [old, at] of this.heard) {
      if (now - at <= HEARD_MS) break
      this.heard.delete(old)
    }
  }

  private wasHeard(id: string | null): boolean {
    const at = id === null ? undefined : this.heard.get(id)
    return at !== undefined && Date.now() - at <= HEARD_MS
  }

  /** Looks at the streams of an organisation (`userId` null: of everybody there), or at all of them, and then at their sessions too. */
  async look(orgId?: string, userId: string | null = null): Promise<void> {
    await Promise.all([...this.open].filter((one) => (orgId === undefined || one.orgId === orgId) && (userId === null || one.userId === userId)).map((one) => this.lookAt(one, orgId === undefined)))
  }

  private async lookAt(one: Open, withSession: boolean): Promise<void> {
    try {
      if (await this.turns.run(async () => this.open.has(one) && (await this.isRefused(one, withSession)))) one.end()
    } catch (err) {
      this.deps.logger.warn('Whether an open stream may go on could not be read', { event: 'sso_open_stream_failed', org_id: one.orgId, error_message: err instanceof Error ? err.message.slice(0, 300) : 'error' })
    }
  }

  /** Ends the streams whose session ran into one of its limits since. */
  async endsWhatRanOut(now = new Date()): Promise<void> {
    try {
      const over = await sessionsThatAreOver(this.deps.db, [...this.open].flatMap(({ sessionId }) => sessionId ?? []), now)
      for (const one of [...this.open]) if (one.sessionId !== null && over.has(one.sessionId)) one.end()
    } catch (err) {
      this.deps.logger.warn('Whether the sessions of open streams go on could not be read', { event: 'sso_open_stream_failed', error_message: err instanceof Error ? err.message.slice(0, 300) : 'error' })
    }
  }

  async stop(): Promise<void> {
    if (this.looksAgain) clearInterval(this.looksAgain)
    this.looksAgain = null
    const listening = this.listening
    this.listening = null
    await (await listening)?.unlisten()
  }

  private listen(): Promise<unknown> {
    this.listening ??= this.startsListening()
    return this.listening
  }

  private async startsListening(): Promise<Listening | null> {
    // after `listening` is set, so that a failure below can take it back
    await Promise.resolve()
    const heard: Listening[] = []
    try {
      heard.push(
        await this.deps.db.listen(SESSION_REVOKED_CHANNEL, (payload) => {
          const sessionId = revokedSession(payload)
          if (sessionId === null) return
          this.hear(sessionId)
          for (const one of [...this.open]) if (one.sessionId === sessionId) one.end()
        }),
      )
      heard.push(
        await this.deps.db.listen(
          MEMBERSHIP_CHANGED_CHANNEL,
          (payload) => {
            const of = parseMembershipChange(payload)
            if (!of) return
            this.hear(of.orgId)
            void this.look(of.orgId, of.userId)
          },
          // what came while the listener was away nobody knows
          { onListen: () => void this.look() },
        ),
      )
      return { unlisten: async () => void (await Promise.all(heard.map((one) => one.unlisten()))) }
    } catch (err) {
      this.deps.logger.warn('Open streams cannot hear that their caller is refused by now', { event: 'sso_open_streams_listen_failed', error_message: err instanceof Error ? err.message.slice(0, 300) : 'error' })
      // the next stream tries again
      this.listening = null
      await Promise.all(heard.map((one) => one.unlisten().catch(() => undefined)))
      return null
    }
  }
}
