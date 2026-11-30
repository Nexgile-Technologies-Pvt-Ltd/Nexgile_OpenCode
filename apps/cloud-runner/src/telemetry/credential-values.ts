/**
 * Every credential value the engine reads from or saves to its store (provider keys, OAuth access, refresh and id
 * tokens, OAuth client secrets) is registered with the log redaction (RUN-12 step 2, `registerSecretValue`), so a key
 * with no known shape never reaches a log line, even quoted inside an error from a provider.
 *
 * Wraps the credential manager's `get` and `set` in place: every helper (`getLlmApiKey`, `getLlmOAuth`, …) goes
 * through them. Load it only after the engine (it reads the shared credential manager).
 */
import { registerSecretValue } from './redact.ts'

interface StoredLike {
  value?: unknown
  refreshToken?: unknown
  clientSecret?: unknown
  idToken?: unknown
}

interface ManagerLike {
  get(id: never): Promise<unknown>
  set(id: never, credential: never): Promise<void>
}

const WRAPPED = Symbol.for('nexgile.runner.credentialValuesRegistered')

function keep(credential: unknown): void {
  if (!credential || typeof credential !== 'object') return
  const c = credential as StoredLike
  for (const value of [c.value, c.refreshToken, c.clientSecret, c.idToken]) if (typeof value === 'string') registerSecretValue(value)
}

export function registerCredentialValues(manager: ManagerLike): void {
  const target = manager as ManagerLike & { [WRAPPED]?: true }
  if (target[WRAPPED]) return
  target[WRAPPED] = true
  const get = manager.get.bind(manager)
  const set = manager.set.bind(manager)
  target.get = (async (id: never) => {
    const credential = await get(id)
    keep(credential)
    return credential
  }) as ManagerLike['get']
  target.set = (async (id: never, credential: never) => {
    keep(credential)
    return set(id, credential)
  }) as ManagerLike['set']
}
