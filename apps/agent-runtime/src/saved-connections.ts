/**
 * How an administrator sets up a connection of any kind on a page (CNX-1, #2009, and CNX-13, #2021): its settings with their rules, and its secret
 * in the same step. The secret is held to the settings before anything is saved, so nobody finds out from an agent's failure that a key does not
 * fit. docs/agents/connections.md is the page.
 */
import type { SettingAnswer, SettingProblem, SettingsDesk } from '@nexgile/agent-runtime/area-settings'
import { certificateIn, lookAtSecret, mayGoOn, partsOf, secretText, showsCertificate, type ShownCertificate } from '@nexgile/agent-runtime/connectors'
import type { Clock, Json, JsonObject } from '@nexgile/agent-runtime/contracts'
import { type AreaSecrets, EVENT_SECRET, type KeptSecrets, lookAtEventSecret, referenceOf, SecretUnreadable, usableAsSecret } from '@nexgile/agent-runtime/secrets'
import type { AreaTx, Store } from '@nexgile/agent-runtime/store'
import type { SecretPart } from '@nexgile/agent-connectors/secrets'
import { needsEventSecret } from '@nexgile/agent-connectors/all'
import { asOfPage, type BringSecrets, insteadOfFile, isInsteadOfFile, leadsElsewhere, writeConnection } from './area-settings/connections.ts'
import { type ConnectionSettings, type ConnectionsNow, secretNames } from './connectors-part.ts'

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
  /** Of a ready connection: the secret with which its system signs events. Null: none of its own is needed. */
  eventSecret: { state: 'kept' | 'missing' | 'elsewhere'; endsAt: Date | null; oldUntil: Date | null } | null
  /** Of a page: the settings file names it too, and what stands there does not count. */
  isInFile: boolean
  /** Of the file: whether a page can take it over, or why not. */
  takeOver: { problem: string | null } | null
}

export interface SavedConnectionsOptions {
  now: ConnectionsNow
  store: Pick<Store, 'inArea'>
  desk: Pick<SettingsDesk, 'one' | 'change' | 'wouldBe' | 'problemOf'>
  secrets: Pick<AreaSecrets, 'read' | 'lookAtPlace'>
  /** Of the settings file: places of secrets are named from there. */
  folder: string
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
    const from = now.savedBy(areaId, name) === null ? 'file' : 'page'
    return {
      kind, settings, from, test: test !== undefined, parts: partsOf(connection), mayGoOn: mayGoOn(connection),
      isInFile: now.ofFile(areaId, name) !== null,
      takeOver: from === 'page' ? null : { problem: sayProblem(desk.problemOf(areaId, `connections.${name}`, asTakenOver(connection))) },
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
      const { own, ofEvents } = apart(connection, given)
      const made = own && secretText(connection, own)
      if (made && 'part' in made) return made
      return ofEvents === null ? { value: made!.text } : { value: { ...(made && { '': made.text }), [EVENT_SECRET]: ofEvents } }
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
    const connected: JsonObject = { kind, settings, ...(needsSecret && secrets), ...(test && { test: true }) }
    // what a page has taken over stays with the page
    const value: Json = isInsteadOfFile(last?.row.value) ? insteadOfFile(connected) : connected
    const change = { name: setting, value, replaces, reason, by }

    let values: SecretToKeep[] = []
    if (secret !== null) {
      const wrongTime = kept.problemOfTimes({ endsAt: secretEndsAt })
      if (wrongTime) return { kind: 'wrong_secret', field: 'secretEndsAt', message: wrongTime.message }
      const tried = await desk.wouldBe(areaId, change)
      if (tried.kind === 'refused') return tried
      const toKeep = await this.toKeep(connection, secret, clock.now())
      if ('kind' in toKeep) return toKeep
      values = toKeep.values.map((one) => ({ ...one, endsAt: kind === 'app' && one.part !== null ? null : one.endsAt && secretEndsAt && secretEndsAt > one.endsAt ? one.endsAt : (secretEndsAt ?? one.endsAt) }))
    }

    // both hold from the same moment, or neither does: whoever sees the change knows that its secret is there
    let isKept = false
    const keep = async (tx: AreaTx): Promise<void> => {
      if (values.length === 0) return
      await kept.putWith(tx, areaId, { ...connection, secret: needsSecret && kind !== 'worker' ? name : null }, values, { kind: 'person', id: by })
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
    const { own, ofEvents } = apart(connection, secret)
    const events: SecretToKeep[] = []
    if (ofEvents !== null) {
      const usable = usableAsSecret(ofEvents)
      const problem = 'problem' in usable ? usable.problem : lookAtEventSecret(usable.value).problem
      if ('problem' in usable || problem !== null) return wrong(`secret.${EVENT_SECRET}`, problem!)
      events.push({ part: EVENT_SECRET, value: usable.value, endsAt: null })
    }
    if (!own) return { values: events }
    const given = secretText(connection, own)
    if ('part' in given) return wrong(`secret.${given.part}`, given.message)
    const usable = usableAsSecret(given.text)
    if ('problem' in usable) return wrong('secret', usable.problem)
    const look = await lookAtSecret(connection, usable.value, at)
    return look.ok ? { values: [{ part: null, value: usable.value, endsAt: look.certificate?.until ?? null }, ...events] } : wrong('secret', look.message)
  }

  /**
   * A page takes over a connection of the settings file: from then on the page says where it leads and how it signs in, and the Runtime keeps its
   * secrets. Nothing else changes, so whatever works with it goes on.
   */
  async takeOver(areaId: string, name: string, change: Pick<ConnectionToSave, 'replaces' | 'reason' | 'by'> & { replaces: number | null }): Promise<ConnectionAnswer | null> {
    const { now, desk } = this.options
    await now.look()
    const connection = now.ofFile(areaId, name)
    if (!connection) return null
    const answer = await desk.change(areaId, { ...change, name: `connections.${name}`, value: asTakenOver(connection) })
    if (answer.kind === 'refused') return answer
    if (answer.kind === 'waits') return { kind: 'saved', saved: { number: null, proposal: answer.proposal, secret: secretNames(connection).length === 0 ? 'none' : 'missing' } }
    const { secret } = await this.stateOfSecret(areaId, name)
    return { kind: 'saved', saved: { number: answer.number, proposal: null, secret: secret === 'elsewhere' ? 'missing' : secret } }
  }

  /**
   * Reads what the file names as the secrets of this connection, for the page that takes it over. One that nobody has put there is no reason to
   * refuse it: an administrator gives it then. `after` leads elsewhere: a secret never goes along to another server.
   */
  async bring(areaId: string, name: string, after: ConnectionSettings): ReturnType<BringSecrets> {
    const { now, secrets, kept, folder, clock } = this.options
    const file = now.ofFile(areaId, name)
    const values: SecretToKeep[] = []
    const problems: SettingProblem[] = []
    const places = file === null || leadsElsewhere(file, after) ? [] : [{ row: name, part: null, place: file.secret }, ...(file.moreSecrets ?? []).map(({ name: row, field, place }) => ({ row, part: field, place }))]
    for (const { row, part, place } of places) {
      if (place === null || place === 'stored') continue
      try {
        const { value } = await secrets.lookAtPlace(areaId, row, referenceOf(place, folder))
        const look = part === null ? await lookAtSecret(after, value, clock.now()) : null
        values.push({ part, value, endsAt: look?.ok ? (look.certificate?.until ?? null) : null })
      } catch (error) {
        if (!(error instanceof SecretUnreadable)) throw error
        if (error.code === 'away') problems.push({ path: part === null ? ['secret'] : ['secrets', part], message: 'cannot be read at the moment, so it cannot be copied. Try it again when the place where it lies answers' })
      }
    }
    if (problems.length > 0) return { problems }
    return { write: (tx, by) => kept.putWith(tx, areaId, { ...after, secret: after.secret && name }, values, { kind: 'person', id: by }) }
  }

  private async stateOfSecret(areaId: string, name: string): Promise<Pick<ShownConnectionSettings, 'secret' | 'missing' | 'endsAt' | 'oldUntil' | 'eventSecret'>> {
    const row = (await this.options.kept.list(areaId)).connections.find((one) => one.name === name)
    const own = [...(row?.secret ? [{ ...row.secret, name: null }] : []), ...(row?.functionSecrets ?? [])]
    const ends = own.flatMap(({ kept }) => kept?.endsAt ?? [])
    const events = row?.eventSecret ?? null
    const times = {
      endsAt: ends.length === 0 ? null : new Date(Math.min(...ends.map(Number))), oldUntil: row?.secret?.kept?.oldUntil ?? null,
      eventSecret: events && { state: events.source !== 'stored' ? ('elsewhere' as const) : events.kept === null ? ('missing' as const) : ('kept' as const), endsAt: events.kept?.endsAt ?? null, oldUntil: events.kept?.oldUntil ?? null },
    }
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

const asTakenOver = (connection: ConnectionSettings): Json => insteadOfFile(writeConnection(asOfPage(connection)))

/** Why a page cannot take it over, in one text. */
const sayProblem = (refused: (SettingAnswer & { kind: 'refused' }) | null): string | null =>
  refused && (refused.problems?.map(({ path, message }) => (path.length === 0 ? `It ${message}.` : `"${path.join('.')}" ${message}.`)).join(' ') || refused.message)

/** The secret with which it signs in, and the one with which the system of a ready connection signs its events. Each can be given alone. */
function apart({ kind, settings }: Pick<ConnectionSettings, 'kind' | 'settings'>, given: Readonly<Record<string, string>>): { own: Record<string, string> | null; ofEvents: string | null } {
  if (kind !== 'app' || !needsEventSecret(settings) || !given[EVENT_SECRET]?.trim()) return { own: given, ofEvents: null }
  const { [EVENT_SECRET]: ofEvents, ...own } = given
  return { own: Object.values(own).every((value) => value.trim() === '') ? null : own, ofEvents }
}

/** Of a worker each secret stands for itself, so somebody can give one of them alone. */
function ofWorker(connection: Pick<ConnectionSettings, 'kind' | 'settings'>, given: Readonly<Record<string, string>>): { values: Record<string, string> } | { part: string; message: string } {
  const names = partsOf(connection).map(({ name }) => name)
  const strange = Object.keys(given).find((name) => !names.includes(name))
  return strange === undefined ? { values: Object.fromEntries(Object.entries(given).filter(([, value]) => value.trim() !== '')) } : { part: strange, message: 'is no secret that a function of this worker needs' }
}
