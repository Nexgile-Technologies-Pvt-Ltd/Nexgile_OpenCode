/**
 * The secrets that administrators give to the Runtime itself (`secret: stored`). A value goes in and never comes out again: what an
 * administrator sees is who gave it, and when.
 */
import { secretsOfFunctions } from '@nexgile/agent-connectors/secrets'
import type { Clock } from '../contracts/index.ts'
import { addAreaEvent } from '../record/index.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import { type AreaActor, type AreaTx, type ConnectionRow, deleteStoredSecret, forgetConnectionLook, getConnection, getSecret, isOfPeople, listConnections, listSecrets, putSecret, type SecretSource, type SecretSummary, type Store } from '../store/index.ts'
import { workerSecretName } from '../workers/settings.ts'
import { clean } from './area-secrets.ts'
import { connectionOfModelKey } from './model-keys.ts'
import { sealSecret } from './stored.ts'
import { MOST_BYTES, SecretUnreadable } from './unreadable.ts'

export interface KeptSecret {
  changedBy: string
  changedAt: Date
  /** Encrypted with a key that is not the current one. As long as there is such a secret, this key has to stay in the settings. */
  hasOldKey: boolean
}

/** `kept` is null for a secret in another place, and for one that nobody has given yet. */
export interface ShownSecret {
  source: SecretSource
  kept: KeptSecret | null
}

export interface ShownConnection extends Pick<ConnectionRow, 'name' | 'kind' | 'pausedAt'> {
  /** Each person uses an account of their own there. */
  isOfPeople: boolean
  /** Null: it signs in with nothing. */
  secret: ShownSecret | null
  /** Of a worker: those that its functions get, by the names that the functions have for them. */
  functionSecrets: Array<ShownSecret & { name: string }>
}

/** `not_right`: it does not do what the settings of the connection say. `part`: of a worker, which of its secrets it is. */
export type SecretKept = { kind: 'kept'; wasCut: boolean } | { kind: 'refused'; code: 'no_connection' | 'not_stored' | 'not_usable' | 'not_right'; message: string; part?: string }

/** The secrets of a connection by the names of their rows. `part`: of a worker, which one of its own it is. */
export const secretRows = ({ name, kind, settings, secret }: Pick<ConnectionRow, 'name' | 'kind' | 'settings' | 'secret'>): Array<{ row: string; part: string | null }> =>
  kind === 'worker' ? secretsOfFunctions(settings.functions).map((part) => ({ row: workerSecretName(name, part), part })) : secret === null ? [] : [{ row: secret, part: null }]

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
  /** `problemOf`: why the connection could not sign in with this value, or null. */
  constructor(private readonly deps: { store: Pick<Store, 'inArea'>; clock: Pick<Clock, 'now'>; keys: RuntimeKeys; problemOf?(connection: ConnectionRow, value: string): Promise<string | null> }) {}

  /** `unused`: a value that the Runtime still keeps for a connection that the settings do not name any more, or that needs none now. */
  async list(areaId: string): Promise<{ connections: ShownConnection[]; unused: Array<KeptSecret & { name: string }> }> {
    const [connections, secrets] = await this.deps.store.inArea(areaId, async (tx) => [await listConnections(tx), await listSecrets(tx)] as const, 'secrets.list')
    const byName = new Map(secrets.map((secret) => [secret.name, secret]))
    const used = new Set(connections.flatMap(secretRows).map(({ row }) => row))
    return {
      connections: connections.map((row) => ({
        name: row.name, kind: row.kind, pausedAt: row.pausedAt, isOfPeople: isOfPeople(row),
        secret: row.secret === null ? null : this.shown(byName.get(row.secret)),
        functionSecrets: secretRows(row).flatMap((one) => (one.part === null ? [] : [{ name: one.part, ...this.shown(byName.get(one.row)) }])),
      })),
      unused: secrets.filter(({ name, source }) => source === 'stored' && !used.has(name) && connectionOfModelKey(name) === null).map((secret) => ({ name: secret.name, ...this.keptOf(secret) })),
    }
  }

  /**
   * Keeps the value for this connection in the place of the one before. The next call signs in with it. For a worker, `value` is by the names of its
   * secrets, and those that are not in it stay as they are.
   */
  async put(areaId: string, name: string, value: string | Readonly<Record<string, string>>, actor: AreaActor & { kind: 'person' }): Promise<SecretKept> {
    const values: Array<{ part: string | null; value: string }> = []
    let wasCut = false
    for (const [part, text] of typeof value === 'string' ? [[null, value] as const] : Object.entries(value)) {
      const usable = usableAsSecret(text)
      if ('problem' in usable) return { kind: 'refused', code: 'not_usable', message: usable.problem, ...(part !== null && { part }) }
      values.push({ part, value: usable.value })
      wasCut ||= usable.wasCut
    }
    return this.deps.store.inArea(areaId, async (tx): Promise<SecretKept> => {
      const connection = await getConnection(tx, name)
      if (!connection) return { kind: 'refused', code: 'no_connection', message: `The area has no connection "${name}".` }
      const rows = secretRows(connection)
      if (rows.length === 0) return { kind: 'refused', code: 'not_stored', message: `The connection "${name}" signs in without a secret.` }
      const found: Array<{ part: string | null; row: string; value: string }> = []
      for (const { part, value: one } of values) {
        const row = rows.find((other) => other.part === part)?.row
        if (row === undefined) return { kind: 'refused', code: 'not_right', message: part === null ? `The functions of "${name}" have a secret each. Give them by their names.` : `No function of "${name}" needs a secret "${part}".`, ...(part !== null && { part }) }
        const before = await getSecret(tx, row)
        if (before && before.source !== 'stored') return { kind: 'refused', code: 'not_stored', message: `The settings of the installation say where the secret of "${name}" lies. Change it there, or write "secret: stored" in the settings.` }
        const problem = (await this.deps.problemOf?.(connection, one)) ?? null
        if (problem !== null) return { kind: 'refused', code: 'not_right', message: problem, ...(part !== null && { part }) }
        found.push({ part, row, value: one })
      }
      await this.write(tx, areaId, name, found, actor)
      return { kind: 'kept', wasCut }
    }, 'secrets.put')
  }

  /**
   * The same together with the change that makes the connection, which the Runtime knows only when that is done. So whoever calls it has made sure
   * that its settings say `stored`, and has held each value to them (`lookAtSecret`). `part`: as in `secretRows`.
   */
  async putWith(tx: AreaTx, areaId: string, name: string, values: ReadonlyArray<{ part: string | null; value: string }>, actor: AreaActor & { kind: 'person' }): Promise<void> {
    await this.write(tx, areaId, name, values.map((one) => ({ ...one, row: one.part === null ? name : workerSecretName(name, one.part) })), actor)
  }

  private async write(tx: AreaTx, areaId: string, name: string, values: ReadonlyArray<{ part: string | null; row: string; value: string }>, actor: AreaActor & { kind: 'person' }): Promise<void> {
    const { clock, keys } = this.deps
    for (const { part, row, value } of values) {
      const version = await putSecret(tx, { name: row, source: 'stored', ...sealSecret(keys, ['secret', areaId, row], value), by: actor.id, at: clock.now() })
      await addAreaEvent(tx, clock, { type: 'connection.secret_stored', v: 1, actor, details: { connection: name, version, ...(part !== null && { part }) } })
    }
    // what was found out with the one before says nothing about this one
    await forgetConnectionLook(tx, name)
  }

  /** The Runtime forgets the value, or of a worker each one or the one with this name. Calls that need it do not leave until there is another. False: it keeps none. */
  async remove(areaId: string, name: string, actor: AreaActor, part: string | null = null): Promise<boolean> {
    const { store, clock } = this.deps
    return store.inArea(areaId, async (tx) => {
      const connection = await getConnection(tx, name)
      const own = connection ? secretRows(connection).filter((one) => part === null || one.part === part) : []
      // what nobody needs any more has only its own name
      const rows = part !== null || own.some(({ row }) => row === name) ? own : [...own, { row: name, part: null }]
      let isRemoved = false
      for (const one of rows) {
        if (!(await deleteStoredSecret(tx, one.row))) continue
        isRemoved = true
        await addAreaEvent(tx, clock, { type: 'connection.secret_removed', v: 1, actor, details: { connection: name, ...(one.part !== null && { part: one.part }) } })
      }
      if (isRemoved) await forgetConnectionLook(tx, name)
      return isRemoved
    }, 'secrets.remove')
  }

  private shown(secret: SecretSummary | undefined): ShownSecret {
    return secret && secret.source !== 'stored' ? { source: secret.source, kept: null } : { source: 'stored', kept: secret ? this.keptOf(secret) : null }
  }

  private keptOf({ changedBy, changedAt, keyId }: SecretSummary): KeptSecret {
    return { changedBy, changedAt, hasOldKey: keyId !== this.deps.keys.current }
  }
}
