/**
 * Asks the sign-in service again about people who are signed in, so that a group that somebody lost takes their role along within
 * 15 minutes. When the service does not answer, sessions go on, and it is asked again a minute later.
 */
import { deleteOldGroupRoles, deleteOldSignIns, endSignIn, renamePerson, setGroupRoles, takeSignInsToCheck, touchSignIn, type Store } from '@nexgile/agent-runtime/store'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { errorWords, type Log } from '../log.ts'
import type { Part } from '../parts.ts'
import type { Settings } from '../settings.ts'
import { rolesFromSettings } from './roles.ts'
import { open, seal } from './sealed.ts'
import { ServiceDown, SignInRefused, type Identity, type SignInService } from './service.ts'

const MINUTE = 60_000
const DAY = 1440 * MINUTE
/** A session is asked for when the last answer is this old. */
export const CHECK_AFTER_MS = 10 * MINUTE
/** From this age on a request waits for the answer: after a pause of the program, nobody works with roles from before it. */
export const TOO_OLD_MS = 14 * MINUTE
/** How often the program looks for sessions that are due. */
const LOOK_MS = 30_000
/** For how long a program holds a session while it asks, and how long it waits after a service that did not answer. */
const HOLD_MS = MINUTE
const AT_ONCE = 10
/** A request waits no longer than this for a service that does not answer. */
const REQUEST_WAITS_MS = 5000
/** Sessions stay in the database for this long after their end, to say who was here. */
const KEEP_SESSIONS_MS = 30 * DAY
/** Roles of the settings end for people who were not here for this long. They come back with the next sign-in. */
const KEEP_ROLES_MS = 90 * DAY

export const refreshPlace = (signInId: string): string => `refresh token of ${signInId}`

export class SessionChecks implements Part {
  readonly name = 'sign-in'
  private readonly stopped = new AbortController()
  private loop: Promise<void> = Promise.resolve()
  private cleanedAt = 0
  /** What is being taken from the database now, and what the service is being asked, by the id of the session. */
  private readonly taking = new Set<Promise<unknown>>()
  private readonly asking = new Map<string, Promise<void>>()

  constructor(private readonly base: { settings: Settings; store: Store; clock: Clock; log: Log; service: SignInService }) {}

  async start(): Promise<void> {
    this.loop = this.run()
  }

  async stop(): Promise<void> {
    this.stopped.abort()
    await this.loop
  }

  private async run(): Promise<void> {
    const { clock, log } = this.base
    const { signal } = this.stopped
    while (!signal.aborted) {
      try {
        while (!signal.aborted && (await this.look()) === AT_ONCE);
        await this.clean()
      } catch (err) {
        log.error('sign_in_check_failed', errorWords(err))
      }
      await clock.waitUntil(new Date(clock.now().getTime() + LOOK_MS), signal).catch(() => {})
    }
  }

  /** Asks for some sessions that are due, or for this one if it is. Returns how many there were. */
  private async look(id?: string): Promise<number> {
    const { store, clock } = this.base
    const now = clock.now()
    const taken = store.asAdministrator((tx) => takeSignInsToCheck(tx, { ...(id ? { id } : {}), before: new Date(now.getTime() - CHECK_AFTER_MS), now, until: new Date(now.getTime() + HOLD_MS), limit: AT_ONCE }), 'sign_in.due')
    this.taking.add(taken)
    try {
      for (const signIn of await taken) this.asking.set(signIn.id, this.askAgain(signIn).finally(() => this.asking.delete(signIn.id)))
    } finally {
      this.taking.delete(taken)
    }
    const due = await taken
    await Promise.all(due.map((signIn) => this.asking.get(signIn.id)))
    return due.length
  }

  /** Asks for one session now, unless it was asked for in the last minute, and waits a few seconds for the answer. */
  async lookNow(id: string): Promise<void> {
    const looked = (async () => {
      // the program may be about to ask for it already
      await Promise.allSettled(this.taking)
      await (this.asking.get(id) ?? this.look(id))
    })()
    looked.catch((err: unknown) => this.base.log.error('sign_in_check_failed', errorWords(err)))
    await Promise.race([looked, new Promise((resolve) => setTimeout(resolve, REQUEST_WAITS_MS))])
  }

  private async askAgain({ id, personId, subject, refreshToken }: { id: string; personId: string; subject: string; refreshToken: Uint8Array }): Promise<void> {
    const { settings, store, clock, log, service } = this.base
    const token = open(settings.encryptionKeys, refreshPlace(id), refreshToken)
    let person: Identity
    try {
      if (token === null) throw new SignInRefused('ended', 'The key that opens the refresh token is not in the settings any more.')
      person = await service.again(token, subject)
    } catch (err) {
      if (err instanceof SignInRefused && err.code !== 'wrong_client') {
        // their sessions end; what they may do elsewhere is found out there
        await store.asAdministrator((tx) => endSignIn(tx, id, clock.now()), 'sign_in.end')
        log.info('session_ended_by_service', { signIn: id, person: personId, code: err.code })
        return
      }
      // it is held until the minute is over, and asked for again then. A wrong client is a mistake of the settings, and no person's
      log.warn('sign_in_service_down', { signIn: id, ...(err instanceof ServiceDown || err instanceof SignInRefused ? {} : errorWords(err)), ...(err instanceof SignInRefused ? { code: err.code } : {}) })
      return
    }
    if (person.groupsLeftOut) log.warn('groups_left_out', { person: personId })
    const roles = rolesFromSettings(settings.areas, person)
    await store.asAdministrator(async (tx) => {
      const at = clock.now()
      const still = await touchSignIn(tx, id, { at, checked: { groups: person.groups, refreshToken: person.refreshToken === null ? null : seal(settings.encryptionKeys, refreshPlace(id), person.refreshToken) } })
      if (!still) return
      await renamePerson(tx, personId, person)
      await setGroupRoles(tx, personId, roles, at)
    }, 'sign_in.checked')
  }

  private async clean(): Promise<void> {
    const { store, clock } = this.base
    const now = clock.now().getTime()
    if (now - this.cleanedAt < DAY) return
    this.cleanedAt = now
    await store.asAdministrator(async (tx) => {
      await deleteOldSignIns(tx, new Date(now - KEEP_SESSIONS_MS))
      await deleteOldGroupRoles(tx, new Date(now - KEEP_ROLES_MS))
    }, 'sign_in.clean')
  }
}
