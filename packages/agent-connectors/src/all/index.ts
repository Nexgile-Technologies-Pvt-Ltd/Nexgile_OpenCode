/** The whole catalogue at once, for a program on a server or a command. A page loads only the systems that it needs: `loadApp`, `factsFor`. */
import type { AppCatalogue } from '@nexgile/agent-spec/apps'
import { factsOf } from '../catalogue/facts.ts'
import APPS_FILE from '../catalogue/files/all.ts'
import type { AppDescription } from '../schema/index.ts'

export const APPS: Readonly<Record<string, AppDescription>> = APPS_FILE

/**
 * Whether the events of this system are signed with a secret that the connection has for nothing else: the system has one only for them, or the
 * connection signs in with a key, which says nothing about the program that sends them. `settings`: those of the connection, as they are written.
 */
export function needsEventSecret({ app, sign_in: signIn }: Readonly<Record<string, unknown>>): boolean {
  const starts = typeof app === 'string' && Object.hasOwn(APPS, app) ? Object.values(APPS[app]!.starts ?? {}) : []
  return starts.some(({ event }) => event !== undefined && (event.signature.secret === 'own' || signIn === 'key'))
}

/** What `checkPackage` takes as `apps`, so that a package with a ready connection can be checked. */
export const ALL_FACTS: AppCatalogue = Object.fromEntries(Object.entries(APPS).map(([id, app]) => [id, factsOf(app)]))
