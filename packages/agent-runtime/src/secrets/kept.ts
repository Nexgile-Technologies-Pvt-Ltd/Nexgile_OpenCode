/**
 * The secrets that administrators give to the Runtime itself (`secret: stored`). A value goes in and never comes out again: what an
 * administrator sees is who gave it, and when.
 */
import { needsEventSecret } from '@nexgile/agent-connectors/all'
import { secretsOfFunctions, siteSecretName, sitesWithSignIn } from '@nexgile/agent-connectors/secrets'
import type { Clock } from '../contracts/index.ts'
import { addAreaEvent } from '../record/index.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import { type AreaActor, type AreaTx, type ConnectionRow, deleteOldSecrets, deleteStoredSecret, deleteTrouble, forgetConnectionLook, getConnection, getSecret, hasOldSecrets, holdArea, isOfPeople, listConnections, listSecrets, putSecret, putStoredSecret, type SecretRow, setSecretEnds, type SecretSource, type SecretSummary, type Store } from '../store/index.ts'
import { LEAST_SECRET_BYTES } from '../triggers/signature.ts'
import { workerSecretName } from '../workers/settings.ts'
import { clean, NEW_REFUSED_TROUBLE } from './area-secrets.ts'
import { isMemoryServiceKey } from './memory-keys.ts'
import { connectionOfModelKey } from './model-keys.ts'
import { isKeptRow, namedOfRow, nextOfRow, rowOfNamed } from './named-keys.ts'
import { openSecret, sealSecret } from './stored.ts'
import { MOST_BYTES, SecretUnreadable } from './unreadable.ts'

export interface KeptSecret {
  changedBy: string
  changedAt: Date
  /** Encrypted with a key that is not the current one. As long as there is such a secret, this key has to stay in the settings. */
  hasOldKey: boolean
  /** When it ends, as the administrator or its certificate says. Null: nobody has said so. */
  endsAt: Date | null
  /** Until then the one before goes on beside it. Null: there is none, or its time is over. */
  oldUntil: Date | null
}

/** What an administrator says about the time of a secret. */
export interface SecretTimes {
  endsAt?: Date | null
  /** So long the one before goes on. Without it, it ends now. */
  oldUntil?: Date | null
}

/** What is known of a value without asking the system. */
export type LookedAt = { problem: string } | { problem: null; endsAt: Date | null }

/** `kept` is null for a secret in another place, and for one that nobody has given yet. */
export interface ShownSecret {
  source: SecretSource
  /** The secret of the area that it uses (TOL-1), and whether somebody has given its value. Null: it has one of its own. */
  named: { name: string; isGiven: boolean } | null
  kept: KeptSecret | null
}

export interface ShownConnection extends Pick<ConnectionRow, 'name' | 'kind' | 'pausedAt'> {
  /** Each person uses an account of their own there. */
  isOfPeople: boolean
  /** Null: it signs in with nothing. */
  secret: ShownSecret | null
  /** Of a worker: those that its functions get, by the names that the functions have for them. Of the web: the passwords of an agent with a computer, by their sites. */
  functionSecrets: Array<ShownSecret & { name: string }>
  /** Of a ready connection: the one with which its system signs events. Null: none of its own is needed. */
  eventSecret: ShownSecret | null
}

/** `not_right`: it does not do what the settings of the connection say. `part`: which of its secrets it is, where it has several. */
export type SecretKept = { kind: 'kept'; wasCut: boolean } | { kind: 'refused'; code: 'no_connection' | 'changed' | 'not_stored' | 'not_usable' | 'not_right' | 'wrong_time'; message: string; part?: string; time?: keyof SecretTimes }

/** The secret with which the system of a ready connection signs its events: its name for people, and the one of its row, which no connection can have. */
export const EVENT_SECRET = 'events'
export const eventSecretName = (connection: string): string => `${EVENT_SECRET}:${connection}`

/** The secrets of a connection by the names of their rows. `part`: of a worker, which one of its own it is, of a ready connection `events`, and of the web the site with that password. */
export const secretRows = ({ name, kind, settings, secret }: Pick<ConnectionRow, 'name' | 'kind' | 'settings' | 'secret'>): Array<{ row: string; part: string | null }> =>
  kind === 'worker'
    ? secretsOfFunctions(settings.functions).map((part) => ({ row: workerSecretName(name, part), part }))
    : [...(secret === null ? [] : [{ row: secret, part: null }]), ...(kind === 'app' && needsEventSecret(settings) ? [{ row: eventSecretName(name), part: EVENT_SECRET }] : []), ...(kind === 'web' ? sitesWithSignIn(settings).map((part) => ({ row: siteSecretName(name, part), part })) : [])]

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

/** What the operators read while a system refuses the new secret and still takes the one before. */
export const newRefused = (row: string) => ({ code: NEW_REFUSED_TROUBLE, about: { secret: row } })

/** So long the one before goes on at the most: longer than that, nobody remembers to take it away in the system. */
export const MOST_OLD_DAYS = 90

type Person = AreaActor & { kind: 'person' }
interface ToKeep {
  part: string | null
  row: string
  value: string
  endsAt: Date | null
  oldUntil: Date | null
}
const isSameTime = (one: Date | null, other: Date | null): boolean => (one?.getTime() ?? null) === (other?.getTime() ?? null)
const earlier = (one: Date | null, other: Date | null): Date | null => (one && other ? (one < other ? one : other) : one ?? other)

/** Only the site knows whether a password is right. */
const ANY_PASSWORD: LookedAt = { problem: null, endsAt: null }

/** What nobody can guess needs so many bytes. */
export function lookAtEventSecret(value: string): LookedAt {
  return Buffer.byteLength(value) < LEAST_SECRET_BYTES ? { problem: `The secret of the events has fewer than ${LEAST_SECRET_BYTES} bytes, so everybody could guess it.` } : { problem: null, endsAt: null }
}

export class KeptSecrets {
  /** `look`: why the connection could not sign in with this value, or until when it can. `mayGoOn`: whether the system may take two secrets at once. */
  constructor(
    private readonly deps: {
      store: Pick<Store, 'inArea'>
      clock: Pick<Clock, 'now'>
      keys: RuntimeKeys
      look?(connection: ConnectionRow, value: string): Promise<LookedAt>
      mayGoOn?(connection: ConnectionRow): boolean
    },
  ) {}

  /** `unused`: a value that the Runtime still keeps for a connection that the settings do not name any more, or that needs none now. */
  async list(areaId: string): Promise<{ connections: ShownConnection[]; unused: Array<KeptSecret & { name: string }> }> {
    const [connections, secrets] = await this.deps.store.inArea(areaId, async (tx) => [await listConnections(tx), await listSecrets(tx)] as const, 'secrets.list')
    const byName = new Map(secrets.map((secret) => [secret.name, secret]))
    const used = new Set(connections.flatMap(secretRows).map(({ row }) => row))
    return {
      connections: connections.map((row) => {
        const own = secretRows(row).flatMap((one) => (one.part === null ? [] : [{ name: one.part, ...this.shown(byName.get(one.row), byName) }]))
        const [ofEvents] = row.kind === 'app' ? own : []
        return {
          name: row.name, kind: row.kind, pausedAt: row.pausedAt, isOfPeople: isOfPeople(row),
          secret: row.secret === null ? null : this.shown(byName.get(row.secret), byName),
          functionSecrets: row.kind === 'app' ? [] : own,
          eventSecret: ofEvents ? { source: ofEvents.source, named: ofEvents.named, kept: ofEvents.kept } : null,
        }
      }),
      unused: secrets.filter(({ name, source }) => source === 'stored' && !used.has(name) && connectionOfModelKey(name) === null && !isMemoryServiceKey(name) && namedOfRow(name) === null && nextOfRow(name) === null && !isKeptRow(name)).map((secret) => ({ name: secret.name, ...this.keptOf(secret) })),
    }
  }

  /**
   * Keeps the value for this connection in the place of the one before. The next call signs in with it. Where it has several, `value` is by the names of
   * `secretRows`, with "" for the one that has none, and those that are not in it stay as they are. The value that is there already is no other one: only its times change.
   */
  async put(areaId: string, name: string, value: string | Readonly<Record<string, string>>, actor: Person, times: SecretTimes = {}): Promise<SecretKept> {
    const wrongTime = this.problemOfTimes(times)
    if (wrongTime) return wrongTime
    const values: Array<{ part: string | null; value: string }> = []
    let wasCut = false
    for (const [name, text] of typeof value === 'string' ? [['', value] as const] : Object.entries(value)) {
      const part = name === '' ? null : name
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
      // an event is right when one of the two has signed it
      const isOfEvents = connection.kind === 'app' && values.every(({ part }) => part !== null)
      // an account on a site has one password
      const isOfSite = connection.kind === 'web' && values.some(({ part }) => part !== null)
      if (times.oldUntil && !isOfEvents && (isOfSite || this.deps.mayGoOn?.(connection) !== true)) return { kind: 'refused', code: 'wrong_time', time: 'oldUntil', message: 'cannot be here: this system takes one secret of the connection at a time' }
      const found: ToKeep[] = []
      for (const { part, value: one } of values) {
        const row = rows.find((other) => other.part === part)?.row
        if (row === undefined) return { kind: 'refused', code: 'not_right', message: part === null && connection.kind === 'worker' ? `The functions of "${name}" have a secret each. Give them by their names.` : connection.kind === 'worker' ? `No function of "${name}" needs a secret "${part}".` : `The connection "${name}" needs no ${part === null ? 'secret to sign in' : `secret "${part}"`}.`, ...(part !== null && { part }) }
        const before = await getSecret(tx, row)
        if (before?.source === 'named') return { kind: 'refused', code: 'not_stored', message: `The connection "${name}" uses the secret "${before.reference}" of the area here. Renew that one, or give the connection its own with its settings.` }
        if (before && before.source !== 'stored') return { kind: 'refused', code: 'not_stored', message: `The settings of the installation say where the secret of "${name}" lies. Change it there, or write "secret: stored" in the settings.` }
        if (times.oldUntil && !before) return { kind: 'refused', code: 'wrong_time', time: 'oldUntil', message: 'is for the secret before this one, and there is none' }
        const looked = connection.kind === 'app' && part !== null ? lookAtEventSecret(one) : connection.kind === 'web' && part !== null ? ANY_PASSWORD : ((await this.deps.look?.(connection, one)) ?? { problem: null, endsAt: null })
        if (looked.problem !== null) return { kind: 'refused', code: 'not_right', message: looked.problem, ...(part !== null && { part }) }
        found.push({ part, row, value: one, endsAt: earlier(times.endsAt ?? null, looked.endsAt), oldUntil: times.oldUntil ?? null })
      }
      await this.write(tx, areaId, name, found, actor)
      return { kind: 'kept', wasCut }
    }, 'secrets.put')
  }

  /**
   * The same together with the change that makes the connection, which the Runtime knows only when that is done. So whoever calls it has made sure
   * that its settings say `stored`, and has held each value to them (`lookAtSecret`). `part`: as in `secretRows`.
   */
  async putWith(tx: AreaTx, areaId: string, connection: Pick<ConnectionRow, 'name' | 'kind' | 'settings' | 'secret'>, values: ReadonlyArray<{ part: string | null; value: string; endsAt?: Date | null }>, actor: Person): Promise<void> {
    const rows = new Map(secretRows(connection).map(({ part, row }) => [part, row]))
    await this.write(tx, areaId, connection.name, values.flatMap(({ part, value, endsAt = null }) => (rows.has(part) ? [{ part, value, endsAt, oldUntil: null, row: rows.get(part)! }] : [])), actor)
  }

  /** What is wrong with the times that somebody wrote, whatever the connection is. */
  problemOfTimes({ endsAt, oldUntil }: SecretTimes): (SecretKept & { kind: 'refused' }) | null {
    const now = this.deps.clock.now().getTime()
    const wrong = (time: keyof SecretTimes, message: string) => ({ kind: 'refused' as const, code: 'wrong_time' as const, time, message })
    if (endsAt && endsAt.getTime() <= now) return wrong('endsAt', 'is over already')
    if (oldUntil && oldUntil.getTime() <= now) return wrong('oldUntil', 'is over already')
    if (oldUntil && oldUntil.getTime() - now > MOST_OLD_DAYS * 86_400_000) return wrong('oldUntil', `is more than ${MOST_OLD_DAYS} days away`)
    return null
  }

  /**
   * Another end of what is kept, such as after a look at the page of the vendor. A certificate says itself when it ends at the latest. `was`: the end that somebody has seen before; another one
   * since then is not overwritten.
   */
  async setEnd(areaId: string, name: string, endsAt: Date | null, actor: Person, part: string | null = null, was?: Date | null): Promise<SecretKept> {
    const { store, clock } = this.deps
    const wrongTime = this.problemOfTimes({ endsAt })
    if (wrongTime) return wrongTime
    return store.inArea(areaId, async (tx): Promise<SecretKept> => {
      const connection = await getConnection(tx, name)
      const row = connection && secretRows(connection).find((one) => one.part === part)?.row
      const secret = row === undefined || row === null ? null : await getSecret(tx, row)
      if (!connection || !row || secret?.source !== 'stored') return { kind: 'refused', code: 'no_connection', message: 'The Runtime keeps no secret for this connection.' }
      const value = this.valueOf(areaId, secret)
      const looked = value === null || (connection.kind !== 'worker' && part !== null) ? null : ((await this.deps.look?.(connection, value)) ?? null)
      const end = earlier(endsAt, looked?.problem === null ? looked.endsAt : null)
      await holdArea(tx)
      if (await setSecretEnds(tx, row, { endsAt: end, oldUntil: secret.oldUntil }, was)) await addAreaEvent(tx, clock, { type: 'connection.secret_end_set', v: 1, actor, details: { connection: name, endsAt: end?.toISOString() ?? null, ...(part !== null && { part }) } })
      else if (was !== undefined && !isSameTime((await getSecret(tx, row))?.endsAt ?? null, end)) return { kind: 'refused', code: 'changed', message: 'Somebody else has changed this day meanwhile. Look at it again.' }
      return { kind: 'kept', wasCut: false }
    }, 'secrets.set_end')
  }

  /** The one before does not go on any more, from the next call on. False: there is none. */
  async endOld(areaId: string, name: string, actor: Person, part: string | null = null): Promise<boolean> {
    const { store, clock } = this.deps
    return store.inArea(areaId, async (tx) => {
      const connection = await getConnection(tx, name)
      const row = connection && secretRows(connection).find((one) => one.part === part)?.row
      await holdArea(tx)
      if (!row || (await deleteOldSecrets(tx, { name: row })).length === 0) return false
      // no call signs in with that one any more
      await deleteTrouble(tx, newRefused(row))
      await addAreaEvent(tx, clock, { type: 'connection.old_secret_ended', v: 1, actor, details: { connection: name, ...(part !== null && { part }) } })
      return true
    }, 'secrets.end_old')
  }

  /** Deletes each one before whose time is over. Nobody has used it since then. */
  async endOldOnes(areaId: string): Promise<void> {
    const { store, clock } = this.deps
    await store.inArea(areaId, async (tx) => {
      const now = clock.now()
      if (!(await hasOldSecrets(tx, now))) return
      // whoever changes a secret holds the area before it
      await holdArea(tx)
      const ended = await deleteOldSecrets(tx, { until: now })
      if (ended.length === 0) return
      const names = new Map((await listConnections(tx)).flatMap(({ name, secret }) => (secret === null ? [] : [[secret, name] as const])))
      for (const row of ended) {
        const named = namedOfRow(row)
        await addAreaEvent(tx, clock, { v: 1, actor: { kind: 'system' }, ...(named === null ? { type: 'connection.old_secret_ended', details: { connection: names.get(row) ?? row } } : { type: 'secret.old_ended', details: { named } }) })
      }
    }, 'secrets.end_old_ones')
  }

  private valueOf(areaId: string, secret: SecretRow): string | null {
    try {
      return openSecret(this.deps.keys, ['secret', areaId, secret.name], { ciphertext: secret.ciphertext!, keyId: secret.keyId! })
    } catch (error) {
      if (error instanceof SecretUnreadable) return null
      throw error
    }
  }

  private async write(tx: AreaTx, areaId: string, name: string, values: readonly ToKeep[], actor: Person): Promise<void> {
    const { clock, keys } = this.deps
    // before the secrets, as whoever changes the settings does: otherwise the two can wait for each other
    await holdArea(tx)
    let signsInAnew = false
    for (const { part, row, value, endsAt, oldUntil } of values) {
      const before = await getSecret(tx, row)
      const times = { ...(endsAt && { endsAt: endsAt.toISOString() }), ...(oldUntil && { oldUntil: oldUntil.toISOString() }) }
      const about = { connection: name, ...(part !== null && { part }), ...times }
      if (before?.source === 'stored' && this.valueOf(areaId, before) === value) {
        // the same request once more must not take the one before away. Only the key that it is encrypted with can be another one now
        if (before.keyId !== keys.current) await putStoredSecret(tx, { name: row, isOld: false, ...sealSecret(keys, ['secret', areaId, row], value) })
        if (await setSecretEnds(tx, row, { endsAt, oldUntil })) await addAreaEvent(tx, clock, { type: 'connection.secret_end_set', v: 1, actor, details: about })
        continue
      }
      const version = await putSecret(tx, { name: row, source: 'stored', ...sealSecret(keys, ['secret', areaId, row], value), by: actor.id, at: clock.now(), endsAt, oldUntil })
      await addAreaEvent(tx, clock, { type: 'connection.secret_stored', v: 1, actor, details: { ...about, version } })
      signsInAnew ||= part !== EVENT_SECRET
      await deleteTrouble(tx, newRefused(row))
    }
    // what was found out with the one before says nothing about this one. With the secret of its events nobody signs in, so that is as true as before
    if (signsInAnew) await forgetConnectionLook(tx, name)
  }

  /** The Runtime forgets the value, or of a worker each one or the one with this name. Calls that need it do not leave until there is another. False: it keeps none. */
  async remove(areaId: string, name: string, actor: AreaActor, part: string | null = null): Promise<boolean> {
    const { store, clock } = this.deps
    return store.inArea(areaId, async (tx) => {
      const connection = await getConnection(tx, name)
      const own = connection ? secretRows(connection).filter((one) => part === null || one.part === part) : []
      // what nobody needs any more has only its own name
      const rows = part !== null || own.some(({ row }) => row === name) ? own : [...own, { row: name, part: null }]
      let [isRemoved, wasForSignIn] = [false, false]
      await holdArea(tx)
      for (const one of rows) {
        if (!(await deleteStoredSecret(tx, one.row))) continue
        isRemoved = true
        wasForSignIn ||= one.part !== EVENT_SECRET
        await deleteTrouble(tx, newRefused(one.row))
        await addAreaEvent(tx, clock, { type: 'connection.secret_removed', v: 1, actor, details: { connection: name, ...(one.part !== null && { part: one.part }) } })
      }
      if (wasForSignIn) await forgetConnectionLook(tx, name)
      return isRemoved
    }, 'secrets.remove')
  }

  private shown(secret: SecretSummary | undefined, all: ReadonlyMap<string, SecretSummary>): ShownSecret {
    return secret && secret.source !== 'stored' ? { source: secret.source, named: secret.source === 'named' ? { name: secret.reference!, isGiven: all.has(rowOfNamed(secret.reference!)) } : null, kept: null } : { source: 'stored', named: null, kept: secret ? this.keptOf(secret) : null }
  }

  private keptOf({ changedBy, changedAt, keyId, endsAt, oldUntil }: SecretSummary): KeptSecret {
    return { changedBy, changedAt, hasOldKey: keyId !== this.deps.keys.current, endsAt, oldUntil: oldUntil && oldUntil > this.deps.clock.now() ? oldUntil : null }
  }
}
