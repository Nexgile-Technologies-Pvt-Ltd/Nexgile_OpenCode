/**
 * The secrets that administrators give to the Runtime itself (`secret: stored`). A value goes in and never comes out again: what an
 * administrator sees is who gave it, and when.
 */
import type { Clock } from '../contracts/index.ts'
import { addAreaEvent } from '../record/index.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import { type AreaActor, type ConnectionRow, deleteStoredSecret, forgetConnectionLook, getConnection, getSecret, isOfPeople, listConnections, listSecrets, putSecret, type SecretSource, type SecretSummary, type Store } from '../store/index.ts'
import { clean } from './area-secrets.ts'
import { sealSecret } from './stored.ts'
import { MOST_BYTES, SecretUnreadable } from './unreadable.ts'

export interface KeptSecret {
  changedBy: string
  changedAt: Date
  /** Encrypted with a key that is not the current one. As long as there is such a secret, this key has to stay in the settings. */
  hasOldKey: boolean
}

export interface ShownConnection extends Pick<ConnectionRow, 'name' | 'kind' | 'pausedAt'> {
  /** Each person uses an account of their own there. */
  isOfPeople: boolean
  /** Null: it signs in with nothing. `kept` is null for a secret in another place, and for one that nobody has given yet. */
  secret: { source: SecretSource; kept: KeptSecret | null } | null
}

export type SecretKept = { kind: 'kept'; wasCut: boolean } | { kind: 'refused'; code: 'no_connection' | 'not_stored' | 'not_usable'; message: string }

/** What a person typed, as it is kept, or why it cannot be. */
export function usableAsSecret(text: string): { value: string; wasCut: boolean } | { problem: string } {
  try {
    const { value, wasCut } = clean(text)
    return Buffer.byteLength(value) > MOST_BYTES ? { problem: `has more than ${MOST_BYTES / 1024} KB` } : { value, wasCut }
  } catch (error) {
    if (!(error instanceof SecretUnreadable)) throw error
    return { problem: 'is empty' }
  }
}

export class KeptSecrets {
  constructor(private readonly deps: { store: Pick<Store, 'inArea'>; clock: Pick<Clock, 'now'>; keys: RuntimeKeys }) {}

  /** `unused`: a value that the Runtime still keeps for a connection that the settings do not name any more, or that needs none now. */
  async list(areaId: string): Promise<{ connections: ShownConnection[]; unused: Array<KeptSecret & { name: string }> }> {
    const [connections, secrets] = await this.deps.store.inArea(areaId, async (tx) => [await listConnections(tx), await listSecrets(tx)] as const, 'secrets.list')
    const byName = new Map(secrets.map((secret) => [secret.name, secret]))
    const used = new Set(connections.map(({ secret }) => secret))
    return {
      connections: connections.map((row) => ({ name: row.name, kind: row.kind, pausedAt: row.pausedAt, isOfPeople: isOfPeople(row), secret: row.secret === null ? null : this.shown(byName.get(row.secret)) })),
      unused: secrets.filter(({ name, source }) => source === 'stored' && !used.has(name)).map((secret) => ({ name: secret.name, ...this.keptOf(secret) })),
    }
  }

  /** Keeps the value for this connection in the place of the one before. The next call signs in with it. */
  async put(areaId: string, name: string, text: string, actor: AreaActor & { kind: 'person' }): Promise<SecretKept> {
    const { store, clock, keys } = this.deps
    const usable = usableAsSecret(text)
    if ('problem' in usable) return { kind: 'refused', code: 'not_usable', message: usable.problem }
    const { value, wasCut } = usable
    return store.inArea(areaId, async (tx): Promise<SecretKept> => {
      const connection = await getConnection(tx, name)
      if (!connection) return { kind: 'refused', code: 'no_connection', message: `The area has no connection "${name}".` }
      if (connection.secret === null) return { kind: 'refused', code: 'not_stored', message: `The connection "${name}" signs in without a secret.` }
      const before = await getSecret(tx, connection.secret)
      if (before && before.source !== 'stored') return { kind: 'refused', code: 'not_stored', message: `The settings of the installation say where the secret of "${name}" lies. Change it there, or write "secret: stored" in the settings.` }
      const version = await putSecret(tx, { name: connection.secret, source: 'stored', ...sealSecret(keys, ['secret', areaId, connection.secret], value), by: actor.id, at: clock.now() })
      // what was found out with the one before says nothing about this one
      await forgetConnectionLook(tx, name)
      await addAreaEvent(tx, clock, { type: 'connection.secret_stored', v: 1, actor, details: { connection: name, version } })
      return { kind: 'kept', wasCut }
    }, 'secrets.put')
  }

  /** The Runtime forgets the value. Calls that need it do not leave until there is another. False: it keeps none. */
  async remove(areaId: string, name: string, actor: AreaActor): Promise<boolean> {
    const { store, clock } = this.deps
    return store.inArea(areaId, async (tx) => {
      if (!(await deleteStoredSecret(tx, (await getConnection(tx, name))?.secret ?? name))) return false
      await forgetConnectionLook(tx, name)
      await addAreaEvent(tx, clock, { type: 'connection.secret_removed', v: 1, actor, details: { connection: name } })
      return true
    }, 'secrets.remove')
  }

  private shown(secret: SecretSummary | undefined): ShownConnection['secret'] {
    return secret && secret.source !== 'stored' ? { source: secret.source, kept: null } : { source: 'stored', kept: secret ? this.keptOf(secret) : null }
  }

  private keptOf({ changedBy, changedAt, keyId }: SecretSummary): KeptSecret {
    return { changedBy, changedAt, hasOldKey: keyId !== this.deps.keys.current }
  }
}
