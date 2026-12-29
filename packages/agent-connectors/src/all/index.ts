/** The whole catalogue at once, for a program on a server or a command. A page loads only the systems that it needs: `loadApp`, `factsFor`. */
import type { AppCatalogue } from '@nexgile/agent-spec/apps'
import { factsOf } from '../catalogue/facts.ts'
import APPS_FILE from '../catalogue/files/all.ts'
import type { AppDescription } from '../schema/index.ts'

export const APPS: Readonly<Record<string, AppDescription>> = APPS_FILE

/**
 * Whether the events of this system are signed with a secret that the connection has for nothing else: the system has one only for them, or the
 * connection signs in with a key or a certificate, so it has no secret that the program knows too. It is asked with the settings of the connection, as they are
 * written: where they allow nothing to start work, nobody waits for an event. A system that sends a signed token has no secret to share, and one
 * that signs nothing brings the secret itself.
 */
export function needsEventSecret({ app, sign_in: signIn, actions, starts: allowed }: Readonly<Record<string, unknown>>): boolean {
  const starts = typeof app === 'string' && Object.hasOwn(APPS, app) ? Object.entries(APPS[app]!.starts ?? {}) : []
  const isAllowed = (id: string): boolean => (Array.isArray(allowed) ? allowed.includes(id) : actions === undefined)
  return starts.some(([id, { event }]) => isAllowed(id) && (event?.secret_in !== undefined || (event?.signature !== undefined && (event.signature.secret === 'own' || !hasClientSecret(signIn)))))
}
const hasClientSecret = (signIn: unknown): boolean => typeof signIn === 'object' && signIn !== null && !('certificate' in signIn) && !('service_account' in signIn)

/** What `checkPackage` takes as `apps`, so that a package with a ready connection can be checked. */
export const ALL_FACTS: AppCatalogue = Object.fromEntries(Object.entries(APPS).map(([id, app]) => [id, factsOf(app)]))
