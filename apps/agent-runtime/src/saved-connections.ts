/**
 * How an administrator sets up a connection of any kind on a page (CNX-1, #2009, and CNX-13, #2021): its settings with their rules, and its secret
 * in the same step. The secret is held to the settings before anything is saved, so nobody finds out from an agent's failure that a key does not
 * fit. docs/agents/connections.md is the page.
 */
import type { SettingAnswer, SettingsDesk } from '@nexgile/agent-runtime/area-settings'
import { certificateIn, lookAtSecret, mayGoOn, partsOf, secretText, showsCertificate, type ShownCertificate } from '@nexgile/agent-runtime/connectors'
import type { Clock, Json, JsonObject } from '@nexgile/agent-runtime/contracts'
import { type AreaSecrets, type KeptSecrets, SecretUnreadable, usableAsSecret } from '@nexgile/agent-runtime/secrets'
import type { AreaTx, Store } from '@nexgile/agent-runtime/store'
import type { SecretPart } from '@nexgile/agent-connectors/secrets'
import type { ConnectionSettings, ConnectionsNow } from './connectors-part.ts'

export interface ConnectionToSave {
  name: string
  kind: ConnectionSettings['kind']
  settings: JsonObject
  /** By the names of its parts. Null: what is kept stays, as long as it fits. Of a worker each part is a secret of its own, and one that is not here stays. */
  secret: Readonly<Record<string, string>> | null
  /** When this secret ends, as the person says. */
  secretEndsAt?: Date | null
  /** Tests and drafts may reach it. */
  test: boolean
  /** The number of its newest change that the person has seen. Null: there is no connection with this name. */
  replaces: number | null
  reason: string
  by: string
}
export interface ConnectionSaved {
  number: number | null
  /** Another administrator has to agree first. */
  proposal: string | null
  /** `missing`: the Runtime needs one and has none. */
  secret: 'kept' | 'missing' | 'none'
}
interface SecretToKeep {
  part: string | null
  value: string
  endsAt: Date | null
}
export type ConnectionAnswer = { kind: 'saved'; saved: ConnectionSaved } | { kind: 'wrong_secret'; field: string; message: string } | (SettingAnswer & { kind: 'refused' })

export interface ShownConnectionSettings {
  kind: string
  from: 'file' | 'page'
  /** The number of its newest change on a page. */
  change: number | null
  settings: JsonObject
  test: boolean
  /** What a person gives as its secret. */
  parts: SecretPart[]
  /** `elsewhere`: the settings file names its place. */
  secret: 'kept' | 'missing' | 'none' | 'elsewhere'
  /** The parts that nobody has given yet. */
  missing: string[]
  /** With which one it signs in, where it shows one. */
  certificate: ShownCertificate | null
  /** Why nobody can say so. */
  certificateProblem: string | null
  /** When its secret ends, as an administrator or the certificate says. */
  endsAt: Date | null
  /** Until then the secret of before goes on beside it. */
  oldUntil: Date | null
  /** Whether the secret of before may go on beside a new one for a while. */
  mayGoOn: boolean
}

export interface SavedConnectionsOptions {
  now: ConnectionsNow
  store: Pick<Store, 'inArea'>
  desk: Pick<SettingsDesk, 'one' | 'change' | 'wouldBe'>
  secrets: Pick<AreaSecrets, 'read'>
  kept: Pick<KeptSecrets, 'list' | 'putWith' | 'problemOfTimes'>
  clock: Pick<Clock, 'now'>
}

export class SavedConnections {
  constructor(private readonly options: SavedConnectionsOptions) {}

  /** What the settings say about one. Null: there is none. */
  async get(areaId: string, name: string): Promise<ShownConnectionSettings | null> {
    const { now, desk } = this.options
    // another copy of the Runtime may have saved it a moment ago
    await now.look()
    const connection = now.of(areaId).all.find((one) => one.name === name)
    if (!connection) return null
    const { kind, settings, test } = connection
    return {
      kind, settings, test: test !== undefined, parts: partsOf(connection), mayGoOn: mayGoOn(connection),
      from: now.savedBy(areaId, name) === null ? 'file' : 'page',
      change: desk.one(areaId, `connections.${name}`).change?.row.number ?? null,
      ...(await this.stateOfSecret(areaId, name)),
      ...(await this.certificateOf(areaId, connection)),
    }
  }

  /** What a person gave by the names of the parts, in the form in which it is kept: one text, or of a worker each by itself. Null: there is no such connection. */
  async textOf(areaId: string, name: string, given: Readonly<Record<string, string>>): Promise<{ value: string | Record<string, string> } | { part: string; message: string } | null> {
    await this.options.now.look()
    const connection = this.options.now.of(areaId).all.find((one) => one.name === name)
    if (!connection) return null
    if (connection.kind !== 'worker') {
      const made = secretText(connection, given)
      return 'part' in made ? made : { value: made.text }
    }
    const own = ofWorker(connection, given)
    return 'part' in own ? own : { value: own.values }
  }

  async save(areaId: string, { name, kind, settings, secret, secretEndsAt = null, test, reason, by, ...given }: ConnectionToSave): Promise<ConnectionAnswer> {
    const { now, store, desk, kept, clock } = this.options
    const setting = `connections.${name}`
    await now.look()
    const { value: before, change: last } = desk.one(areaId, setting)
    // somebody has taken away the one that had this name. A new one writes over nobody
    const replaces = given.replaces ?? (before === null ? last?.row.number ?? null : null)
    const connection = { kind, name, settings }
    // settings that are not right have none, and the desk says what is wrong with them
    const parts = partsOf(connection)
    const needsSecret = parts.length > 0
    const secrets: JsonObject = kind === 'worker' ? { secrets: Object.fromEntries(parts.map((part) => [part.name, 'stored'])) } : { secret: 'stored' }
    const value: Json = { kind, settings, ...(needsSecret && secrets), ...(test && { test: true }) }
    const change = { name: setting, value, replaces, reason, by }

    let values: SecretToKeep[] = []
    if (secret !== null) {
      const wrongTime = kept.problemOfTimes({ endsAt: secretEndsAt })
      if (wrongTime) return { kind: 'wrong_secret', field: 'secretEndsAt', message: wrongTime.message }
      const tried = await desk.wouldBe(areaId, change)
      if (tried.kind === 'refused') return tried
      const toKeep = await this.toKeep(connection, secret, clock.now())
      if ('kind' in toKeep) return toKeep
      values = toKeep.values.map((one) => ({ ...one, endsAt: one.endsAt && secretEndsAt && secretEndsAt > one.endsAt ? one.endsAt : (secretEndsAt ?? one.endsAt) }))
    }

    // both hold from the same moment, or neither does: whoever sees the change knows that its secret is there
    let isKept = false
    const keep = async (tx: AreaTx): Promise<void> => {
      if (values.length === 0) return
      await kept.putWith(tx, areaId, name, values, { kind: 'person', id: by })
      isKept = true
    }
    const answer = await desk.change(areaId, change, keep)
    // the same request once more changes nothing, and the secret in it can be another one
    if (answer.kind === 'changed' && values.length > 0 && !isKept) await store.inArea(areaId, keep, 'connections.save')
    if (answer.kind === 'refused') return answer
    const number = answer.kind === 'changed' ? answer.number : null
    // what waits for a second person gets its secret when that one has agreed: it was given for what does not hold yet
    const proposal = answer.kind === 'waits' ? answer.proposal : null
    if (!needsSecret) return { kind: 'saved', saved: { number, proposal, secret: 'none' } }
    return { kind: 'saved', saved: { number, proposal, secret: (await this.stateOfSecret(areaId, name)).secret === 'kept' ? 'kept' : 'missing' } }
  }

  /** What is written into the database for it, or what is wrong. */
  private async toKeep(connection: Pick<ConnectionSettings, 'kind' | 'name' | 'settings'>, secret: Readonly<Record<string, string>>, at: Date): Promise<{ values: SecretToKeep[] } | (ConnectionAnswer & { kind: 'wrong_secret' })> {
    const wrong = (field: string, message: string) => ({ kind: 'wrong_secret' as const, field, message })
    if (connection.kind === 'worker') {
      const own = ofWorker(connection, secret)
      if ('part' in own) return wrong(`secret.${own.part}`, own.message)
      const values = Object.entries(own.values).map(([part, text]) => ({ part, usable: usableAsSecret(text) }))
      const bad = values.flatMap(({ part, usable }) => ('problem' in usable ? [wrong(`secret.${part}`, usable.problem)] : []))[0]
      return bad ?? { values: values.flatMap(({ part, usable }) => ('problem' in usable ? [] : [{ part, value: usable.value, endsAt: null }])) }
    }
    const given = secretText(connection, secret)
    if ('part' in given) return wrong(`secret.${given.part}`, given.message)
    const usable = usableAsSecret(given.text)
    if ('problem' in usable) return wrong('secret', usable.problem)
    const look = await lookAtSecret(connection, usable.value, at)
    return look.ok ? { values: [{ part: null, value: usable.value, endsAt: look.certificate?.until ?? null }] } : wrong('secret', look.message)
  }

  private async stateOfSecret(areaId: string, name: string): Promise<Pick<ShownConnectionSettings, 'secret' | 'missing' | 'endsAt' | 'oldUntil'>> {
    const row = (await this.options.kept.list(areaId)).connections.find((one) => one.name === name)
    const own = [...(row?.secret ? [{ ...row.secret, name: null }] : []), ...(row?.functionSecrets ?? [])]
    const ends = own.flatMap(({ kept }) => kept?.endsAt ?? [])
    const times = { endsAt: ends.length === 0 ? null : new Date(Math.min(...ends.map(Number))), oldUntil: row?.secret?.kept?.oldUntil ?? null }
    if (own.length === 0) return { secret: 'none', missing: [], ...times }
    if (own.every(({ source }) => source !== 'stored')) return { secret: 'elsewhere', missing: [], ...times }
    const missing = own.filter(({ source, kept }) => source === 'stored' && kept === null)
    if (missing.length === 0) return { secret: 'kept', missing: [], ...times }
    const connection = this.options.now.of(areaId).all.find((one) => one.name === name)
    return { secret: 'missing', ...times, missing: missing.flatMap((one) => one.name ?? (connection ? partsOf(connection).filter(({ isRequired }) => isRequired).map((part) => part.name) : [])) }
  }

  private async certificateOf(areaId: string, connection: ConnectionSettings): Promise<Pick<ShownConnectionSettings, 'certificate' | 'certificateProblem'>> {
    if (connection.secret === null || !showsCertificate(connection)) return { certificate: null, certificateProblem: null }
    try {
      const { certificate, problem } = certificateIn(connection, await this.options.secrets.read(areaId, connection.name))
      return { certificate, certificateProblem: problem }
    } catch (error) {
      if (error instanceof SecretUnreadable) return { certificate: null, certificateProblem: error.message }
      throw error
    }
  }
}

/** Of a worker each secret stands for itself, so somebody can give one of them alone. */
function ofWorker(connection: Pick<ConnectionSettings, 'kind' | 'settings'>, given: Readonly<Record<string, string>>): { values: Record<string, string> } | { part: string; message: string } {
  const names = partsOf(connection).map(({ name }) => name)
  const strange = Object.keys(given).find((name) => !names.includes(name))
  return strange === undefined ? { values: Object.fromEntries(Object.entries(given).filter(([, value]) => value.trim() !== '')) } : { part: strange, message: 'is no secret that a function of this worker needs' }
}
