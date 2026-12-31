/**
 * How an administrator sets up a connection of any kind on a page (CNX-1, #2009, and CNX-13, #2021): its settings with their rules, and its secret
 * in the same step. The secret is held to the settings before anything is saved, so nobody finds out from an agent's failure that a key does not
 * fit. A database is asked too, and is kept only when it answers and refuses every change of its account (DAT-2, #2004). docs/agents/connections.md is
 * the page.
 */
import { createHmac, randomBytes } from 'node:crypto'
import type { SettingAnswer, SettingProblem, SettingsDesk } from '@nexgile/agent-runtime/area-settings'
import { certificateIn, type Connectors, lookAtSecret, mayGoOn, needsNoSecret, ownParts, partsOf, secretText, showsCertificate, type ShownCertificate, titleOfDatabase } from '@nexgile/agent-runtime/connectors'
import { openApp } from '@nexgile/agent-runtime/connectors/app'
import { aboutStore, type CompanyIndexSettings } from '@nexgile/agent-runtime/connectors/company-index'
import { NEO4J } from '@nexgile/agent-runtime/connectors/fact-graph'
import { aboutSystem, type SystemName } from '@nexgile/agent-runtime/knowledge-sources'
import type { Clock, ConnectionTest, Json, JsonObject } from '@nexgile/agent-runtime/contracts'
import { type AreaSecrets, EVENT_SECRET, type KeptSecrets, lookAtEventSecret, nameIn, referenceOf, SecretUnreadable, type ShownSecret, usableAsSecret } from '@nexgile/agent-runtime/secrets'
import type { AreaTx, Store } from '@nexgile/agent-runtime/store'
import { type SecretPart, sitesWithSignIn } from '@nexgile/agent-connectors/secrets'
import { givesEventSecret, needsEventSecret } from '@nexgile/agent-connectors/all'
import { otherWay } from './area-settings/connection-kinds.ts'
import { asOfPage, type BringSecrets, insteadOfFile, isInsteadOfFile, leadsElsewhere, writeConnection } from './area-settings/connections.ts'
import { type ConnectionSettings, type ConnectionsNow, secretNames } from './connectors-part.ts'

export interface ConnectionToSave {
  name: string
  kind: ConnectionSettings['kind']
  settings: JsonObject
  /** By the names of its parts. Null: what is kept stays, as long as it fits. Of a worker, and of the sites where an agent signs in, each part is a secret of its own, and one that is not here stays. */
  secret: Readonly<Record<string, string>> | null
  /**
   * Which of its secrets are secrets of the area (TOL-1), by the names of its parts, and `''` for the one with which it signs in. Null: this one is its own
   * again. What is not here stays as it is, and what is in `secret` is always its own.
   */
  named?: Readonly<Record<string, string | null>> | undefined
  /** When this secret ends, as the person says. */
  secretEndsAt?: Date | null
  /** Tests and drafts may reach it. */
  test: boolean
  /** The number of its newest change that the person has seen. Null: there is no connection with this name. */
  replaces: number | null
  reason: string
  by: string
}
export type ConnectionToTry = Pick<ConnectionToSave, 'kind' | 'name' | 'settings' | 'secret' | 'named' | 'test' | 'replaces' | 'by'>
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
interface WrongSecret {
  kind: 'wrong_secret'
  field: string
  message: string
  /** Its secret of the area goes to this system when another administrator has agreed. Nothing is wrong with what was typed. */
  needsTwo?: true
}
type Refused = SettingAnswer & { kind: 'refused' }
/** `not_right`: the system was asked, and `test` says what is wrong. `saved` with a `test`: what was asked before it was kept. */
export type ConnectionAnswer = { kind: 'saved'; saved: ConnectionSaved; test?: ConnectionTest } | WrongSecret | { kind: 'not_right'; test: ConnectionTest } | Refused
export type TriedAnswer = { kind: 'tried'; test: ConnectionTest } | WrongSecret | Refused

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
  /** The secrets of the area that it uses, by the names of its parts, and `''` for the one with which it signs in. */
  named: Record<string, string>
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
  /** Of a ready connection: the secret with which its system signs events, or that they bring. Null: none of its own is needed. `isMadeHere`: the Runtime gives it to the system. */
  eventSecret: { state: 'kept' | 'missing' | 'elsewhere'; isMadeHere: boolean; endsAt: Date | null; oldUntil: Date | null } | null
  /** Of a page: the settings file names it too, and what stands there does not count. */
  isInFile: boolean
  /** Of the file: whether a page can take it over, or why not. */
  takeOver: { problem: string | null } | null
}

export interface SavedConnectionsOptions {
  now: ConnectionsNow
  store: Pick<Store, 'inArea'>
  desk: Pick<SettingsDesk, 'one' | 'change' | 'wouldBe' | 'problemOf'>
  secrets: Pick<AreaSecrets, 'read' | 'lookAtNamedOne' | 'lookAtPlace'>
  /** Of the settings file: places of secrets are named from there. */
  folder: string
  kept: Pick<KeptSecrets, 'list' | 'putWith' | 'problemOfTimes'>
  connectors: Pick<Connectors, 'tryDatabase'>
  clock: Pick<Clock, 'now'>
}

/** So long a test that found nothing wrong counts for the same settings with the same secret: a person reads it, and then keeps the connection. */
const COUNTS_MS = 5 * 60_000

export class SavedConnections {
  /** What was tested and found right, and when. Nobody can find a secret in it. */
  private readonly right = new Map<string, { at: number; test: ConnectionTest }>()
  private readonly own = randomBytes(32)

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

  /** Of all connections of the area, by their names, what a list says about them. `system`: of a database, a document system, an index or a graph, what people call it. */
  async overview(areaId: string): Promise<Map<string, { from: 'file' | 'page'; test: boolean; system: string | null }>> {
    const { now } = this.options
    await now.look()
    return new Map(now.of(areaId).all.map(({ name, kind, settings, test }) => [name, { from: now.savedBy(areaId, name) === null ? 'file' : 'page', test: test !== undefined, system: kind === 'sql' ? titleOfDatabase(settings.system) : kind === 'document_system' ? aboutSystem(settings.system as SystemName).title : kind === 'index' ? aboutStore(settings.store as CompanyIndexSettings['store']).title : kind === 'graph' ? NEO4J : null }]))
  }

  /** What a person gave by the names of the parts, in the form in which it is kept: one text, or of a worker and of sites each by itself. Null: there is no such connection. */
  async textOf(areaId: string, name: string, given: Readonly<Record<string, string>>): Promise<{ value: string | Record<string, string> } | { part: string; message: string } | null> {
    await this.options.now.look()
    const connection = this.options.now.of(areaId).all.find((one) => one.name === name)
    if (!connection) return null
    if (connection.kind !== 'worker') {
      const both = apart(connection, given)
      if ('part' in both) return both
      const { own, beside } = both
      const made = own && secretText(connection, own)
      if (made && 'part' in made) return made
      return Object.keys(beside).length === 0 ? { value: made!.text } : { value: { ...(made && { '': made.text }), ...beside } }
    }
    const own = ofWorker(connection, given)
    return 'part' in own ? own : { value: own.values }
  }

  /**
   * Asks a database with what a person has typed, before any of it is kept. The rules for its settings come first, so nothing is sent to an address
   * that no page may name. Without a secret the one that is kept is tried, when it was given for the same place and the same account.
   */
  async tryOut(areaId: string, asked: Omit<ConnectionToTry, 'kind'>): Promise<TriedAnswer> {
    const may = await this.toTry(areaId, { ...asked, kind: 'sql' })
    return may.kind === 'ready' ? { kind: 'tried', test: await this.ask(areaId, asked.name, asked.settings, may.secret) } : may
  }

  /** The secret with which a system can be asked before anything is kept, or what is wrong with the settings or with what somebody has typed. */
  async toTry(areaId: string, { kind, name, settings, secret, named, test, replaces, by }: ConnectionToTry): Promise<{ kind: 'ready'; secret: string } | WrongSecret | Refused> {
    const { now, desk, clock, secrets } = this.options
    await now.look()
    const asked = { kind, name, settings }
    const before = now.of(areaId).all.find((one) => one.name === name)
    const value = this.valueOf(areaId, asked, test, { secret, named })
    const ofArea = namedIn(value)
    const isSame = before?.kind === kind && Bun.deepEquals(before.settings, settings) && (before.test !== undefined) === test && (nameIn(before.secret) ?? undefined) === ofArea['']
    let waits = false
    if (!isSame) {
      const tried = await desk.wouldBe(areaId, { name: `connections.${name}`, value, replaces: this.newest(areaId, name, replaces), reason: 'A test', by })
      if (tried.kind === 'refused') return tried
      waits = tried.kind === 'waits'
    }
    if (secret !== null) {
      const given = await this.toKeep(asked, secret, clock.now())
      return 'kind' in given ? given : { kind: 'ready', secret: given.values[0]!.value }
    }
    if (partsOf(asked).length === 0) return { kind: 'ready', secret: '' }
    if (ofArea[''] !== undefined) {
      // a test would take the value to a system before the second administrator has agreed
      if (waits) return { kind: 'wrong_secret', needsTwo: true, field: 'named', message: `is the secret "${ofArea['']}" of the area, and another administrator has to agree before it goes to this system. Save the connection first, and test it then` }
      const read = await this.valueOfNamed(areaId, asked, ofArea[''])
      return 'kind' in read ? read : { kind: 'ready', secret: read.value }
    }
    const holds = before?.kind === kind && before.secret === 'stored' && otherWay(before, { ...before, settings }).length === 0
    if (!holds || (await this.stateOfSecret(areaId, name)).secret !== 'kept') return { kind: 'wrong_secret', field: `secret.${partsOf(asked).find(({ isRequired }) => isRequired)!.name}`, message: 'is missing' }
    return { kind: 'ready', secret: await secrets.read(areaId, name) }
  }

  /** What a database that a page has saved says to a secret that is given alone, before it is kept. Null: nobody asks for this kind, or it is no secret. */
  async testOf(areaId: string, name: string, text: string): Promise<ConnectionTest | null> {
    const { now } = this.options
    const connection = now.of(areaId).all.find((one) => one.name === name)
    if (connection?.kind !== 'sql' || now.savedBy(areaId, name) === null) return null
    // what is no secret of this kind has its own words
    if (!(await lookAtSecret(connection, text, this.options.clock.now())).ok) return null
    return this.isRight(areaId, name, connection.settings, text)
  }

  private async ask(areaId: string, name: string, settings: JsonObject, secret: string): Promise<ConnectionTest> {
    const test = await this.options.connectors.tryDatabase({ areaId, name, settings, secret })
    const at = this.options.clock.now().getTime()
    for (const [key, one] of this.right) if (at - one.at > COUNTS_MS) this.right.delete(key)
    if (test.ok) this.right.set(this.keyOf(areaId, name, settings, secret), { at, test })
    return test
  }

  /** As `ask`, and what was found right a moment ago is not asked again. */
  private async isRight(areaId: string, name: string, settings: JsonObject, secret: string): Promise<ConnectionTest> {
    const found = this.right.get(this.keyOf(areaId, name, settings, secret))
    if (found && this.options.clock.now().getTime() - found.at <= COUNTS_MS) return found.test
    return this.ask(areaId, name, settings, secret)
  }

  private keyOf(areaId: string, name: string, settings: JsonObject, secret: string): string {
    const inOrder = Object.entries(settings).sort(([a], [b]) => (a < b ? -1 : 1))
    return createHmac('sha256', this.own).update(JSON.stringify([areaId, name, inOrder, secret])).digest('hex')
  }

  /** The value of a secret of the area for this connection, or why it cannot sign in with it. */
  private async valueOfNamed(areaId: string, connection: Pick<ConnectionSettings, 'kind' | 'name' | 'settings'>, secret: string): Promise<{ value: string } | WrongSecret> {
    const { clock, secrets } = this.options
    const wrong = (message: string): WrongSecret => ({ kind: 'wrong_secret', field: 'named', message })
    try {
      const { value } = await secrets.lookAtNamedOne(areaId, secret)
      const look = await lookAtSecret(connection, value, clock.now())
      return look.ok ? { value } : wrong(`The secret "${secret}" does not fit here. ${look.message}`)
    } catch (error) {
      if (error instanceof SecretUnreadable) return wrong(`The secret "${secret}" of the area cannot be read. ${error.message}`)
      throw error
    }
  }

  /** As the settings file writes it, with each secret kept in the Runtime, or one of the area. What a page has taken over from the file stays with the page. */
  private valueOf(areaId: string, connection: Pick<ConnectionSettings, 'kind' | 'name' | 'settings'>, test: boolean, { secret, named = {} }: Pick<ConnectionToSave, 'secret' | 'named'>): Json {
    const { kind, name, settings } = connection
    const beside = kind === 'worker' ? partsOf(connection).map((part) => part.name) : kind === 'web' ? sitesWithSignIn(settings) : []
    // nobody can say which secret settings need that are not right. What is wrong with them is said then, and not that a secret is missing beside them
    const isUnread = kind === 'app' && openApp(settings) === null && !needsNoSecret(settings)
    const hasOwn = kind !== 'worker' && (isUnread || ownParts(connection).length > 0)
    const last = this.options.desk.one(areaId, `connections.${name}`)
    const before = (last.value as JsonObject | null)?.kind === kind ? namedIn(last.value) : {}
    const events = kind === 'app' && needsEventSecret(settings) ? [EVENT_SECRET] : []
    const ofOthers = [...beside, ...events]
    const isGiven = (part: string): boolean => Object.entries(secret ?? {}).some(([one, value]) => value.trim() !== '' && (part === '' ? !ofOthers.includes(one) : one === part))
    const placeOf = (part: string): Json => {
      const chosen = isGiven(part) ? null : named[part] === undefined ? before[part] : named[part]
      return chosen ? { named: chosen } : 'stored'
    }
    const ofEvents = events.map(placeOf).find((place) => place !== 'stored')
    const value: JsonObject = {
      kind, settings, ...(hasOwn && { secret: placeOf('') }), ...(beside.length > 0 && { secrets: Object.fromEntries(beside.map((part) => [part, placeOf(part)])) }), ...(ofEvents && { events: { secret: ofEvents } }), ...(test && { test: true }),
    }
    return isInsteadOfFile(last.change?.row.value) ? insteadOfFile(value) : value
  }

  /** On which change a new one is made. */
  private newest(areaId: string, name: string, given: number | null): number | null {
    const { value, change } = this.options.desk.one(areaId, `connections.${name}`)
    // somebody has taken away the one that had this name. A new one writes over nobody
    return given ?? (value === null ? (change?.row.number ?? null) : null)
  }

  async save(areaId: string, { name, kind, settings, secret, named, secretEndsAt = null, test, reason, by, ...given }: ConnectionToSave): Promise<ConnectionAnswer> {
    const { now, store, desk, kept, clock } = this.options
    const setting = `connections.${name}`
    await now.look()
    const connection = { kind, name, settings }
    // settings that are not right have none, and the desk says what is wrong with them
    const needsSecret = partsOf(connection).length > 0
    const value = this.valueOf(areaId, connection, test, { secret, named })
    const change = { name: setting, value, replaces: this.newest(areaId, name, given.replaces), reason, by }

    let values: SecretToKeep[] = []
    let found: ConnectionTest | undefined
    // whoever signs in without a secret is asked when a page names another place
    const before = now.of(areaId).all.find((one) => one.name === name)
    // asked only of settings that are right, or that need no secret: the desk says what is wrong with the others
    const isOther = (): boolean => before === undefined || otherWay(before, { ...before, kind, settings }).length > 0
    const ofArea = namedIn(value)['']
    const tryNamed = ofArea === undefined ? null : await desk.wouldBe(areaId, change)
    if (tryNamed?.kind === 'refused') return tryNamed
    // it signs in with a secret of the area, and did not do so there until now
    if (ofArea !== undefined && tryNamed && (isOther() || nameIn(before!.secret) !== ofArea)) {
      const read = await this.valueOfNamed(areaId, connection, ofArea)
      if ('kind' in read) return read
      // where a second administrator has to agree, the value goes nowhere before
      if (kind === 'sql' && tryNamed.kind === 'changed') {
        found = await this.isRight(areaId, name, settings, read.value)
        if (!found.ok) return { kind: 'not_right', test: found }
      }
    }
    if (secret !== null || (kind === 'sql' && !needsSecret && isOther())) {
      const wrongTime = kept.problemOfTimes({ endsAt: secretEndsAt })
      if (wrongTime) return { kind: 'wrong_secret', field: 'secretEndsAt', message: wrongTime.message }
      const tried = await desk.wouldBe(areaId, change)
      if (tried.kind === 'refused') return tried
      const toKeep = secret === null ? { values: [] } : await this.toKeep(connection, secret, clock.now())
      if ('kind' in toKeep) return toKeep
      if (kind === 'sql') {
        found = await this.isRight(areaId, name, settings, toKeep.values[0]?.value ?? '')
        if (!found.ok) return { kind: 'not_right', test: found }
      }
      values = toKeep.values.map((one) => ({ ...one, endsAt: (kind === 'app' || kind === 'web') && one.part !== null ? null : one.endsAt && secretEndsAt && secretEndsAt > one.endsAt ? one.endsAt : (secretEndsAt ?? one.endsAt) }))
    }

    // both hold from the same moment, or neither does: whoever sees the change knows that its secret is there
    let isKept = false
    const keep = async (tx: AreaTx): Promise<void> => {
      if (values.length === 0) return
      await kept.putWith(tx, areaId, { ...connection, secret: kind !== 'worker' && ownParts(connection).length > 0 ? name : null }, values, { kind: 'person', id: by })
      isKept = true
    }
    const answer = await desk.change(areaId, change, keep)
    // the same request once more changes nothing, and the secret in it can be another one
    if (answer.kind === 'changed' && values.length > 0 && !isKept) await store.inArea(areaId, keep, 'connections.save')
    if (answer.kind === 'refused') return answer
    const number = answer.kind === 'changed' ? answer.number : null
    // what waits for a second person gets its secret when that one has agreed: it was given for what does not hold yet
    const proposal = answer.kind === 'waits' ? answer.proposal : null
    const tested = found && proposal === null ? { test: found } : {}
    if (!needsSecret) return { kind: 'saved', saved: { number, proposal, secret: 'none' }, ...tested }
    return { kind: 'saved', ...tested, saved: { number, proposal, secret: (await this.stateOfSecret(areaId, name)).secret === 'kept' ? 'kept' : 'missing' } }
  }

  /** What is written into the database for it, or what is wrong. */
  private async toKeep(connection: Pick<ConnectionSettings, 'kind' | 'name' | 'settings'>, secret: Readonly<Record<string, string>>, at: Date): Promise<{ values: SecretToKeep[] } | WrongSecret> {
    const wrong = (field: string, message: string) => ({ kind: 'wrong_secret' as const, field, message })
    if (connection.kind === 'worker') {
      const own = ofWorker(connection, secret)
      if ('part' in own) return wrong(`secret.${own.part}`, own.message)
      const values = Object.entries(own.values).map(([part, text]) => ({ part, usable: usableAsSecret(text) }))
      const bad = values.flatMap(({ part, usable }) => ('problem' in usable ? [wrong(`secret.${part}`, usable.problem)] : []))[0]
      return bad ?? { values: values.flatMap(({ part, usable }) => ('problem' in usable ? [] : [{ part, value: usable.value, endsAt: null }])) }
    }
    const both = apart(connection, secret)
    if ('part' in both) return wrong(`secret.${both.part}`, both.message)
    const { own, beside } = both
    const others: SecretToKeep[] = []
    for (const [part, text] of Object.entries(beside)) {
      const usable = usableAsSecret(text)
      // only the site knows whether a password is right
      const problem = 'problem' in usable ? usable.problem : connection.kind === 'app' ? lookAtEventSecret(usable.value).problem : null
      if ('problem' in usable || problem !== null) return wrong(`secret.${part}`, problem!)
      others.push({ part, value: usable.value, endsAt: null })
    }
    if (!own) return { values: others }
    const given = secretText(connection, own)
    if ('part' in given) return wrong(`secret.${given.part}`, given.message)
    const usable = usableAsSecret(given.text)
    if ('problem' in usable) return wrong('secret', usable.problem)
    const look = await lookAtSecret(connection, usable.value, at)
    return look.ok ? { values: [{ part: null, value: usable.value, endsAt: look.certificate?.until ?? null }, ...others] } : wrong('secret', look.message)
  }

  /**
   * A page takes over a connection of the settings file: from then on the page says where it leads and how it signs in, and the Runtime keeps its
   * secrets. Nothing else changes, so whatever works with it goes on.
   */
  async takeOver(areaId: string, name: string, change: Pick<ConnectionToSave, 'replaces' | 'reason' | 'by'>): Promise<{ kind: 'saved'; saved: ConnectionSaved } | Refused | null> {
    const { now, desk } = this.options
    await now.look()
    const connection = now.ofFile(areaId, name)
    if (!connection) return null
    const answer = await desk.change(areaId, { ...change, name: `connections.${name}`, value: asTakenOver(connection) })
    if (answer.kind === 'refused') return answer
    if (answer.kind === 'waits') return { kind: 'saved', saved: { number: null, proposal: answer.proposal, secret: secretNames(connection).length === 0 ? 'none' : 'missing' } }
    const { secret } = await this.stateOfSecret(areaId, name)
    // elsewhere: somebody has given it back in this moment, and what was copied is gone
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
    const places = file === null ? [] : [{ row: name, part: null, place: file.secret }, ...(file.moreSecrets ?? []).map(({ name: row, field, place }) => ({ row, part: field, place }))].filter(({ part }) => !leadsElsewhere(file, after, part))
    for (const { row, part, place } of places) {
      // a secret of the area stays one: the page names it too
      if (place === null || place === 'stored' || nameIn(place) !== null) continue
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

  private async stateOfSecret(areaId: string, name: string): Promise<Pick<ShownConnectionSettings, 'secret' | 'missing' | 'named' | 'endsAt' | 'oldUntil' | 'eventSecret'>> {
    const row = (await this.options.kept.list(areaId)).connections.find((one) => one.name === name)
    const own = [...(row?.secret ? [{ ...row.secret, name: null }] : []), ...(row?.functionSecrets ?? [])]
    const ends = own.flatMap(({ kept }) => kept?.endsAt ?? [])
    const events = row?.eventSecret ?? null
    const connection = this.options.now.of(areaId).all.find((one) => one.name === name)
    const isThere = ({ source, kept, named }: Pick<ShownSecret, 'source' | 'kept' | 'named'>): boolean => (source === 'stored' ? kept !== null : named?.isGiven ?? true)
    const times = {
      named: Object.fromEntries([...own.map(({ name, named }) => [name ?? '', named] as const), [EVENT_SECRET, events?.named] as const].flatMap(([part, one]) => (one ? [[part, one.name]] : []))),
      endsAt: ends.length === 0 ? null : new Date(Math.min(...ends.map(Number))), oldUntil: row?.secret?.kept?.oldUntil ?? null,
      eventSecret: events && { state: events.source !== 'stored' && !events.named ? ('elsewhere' as const) : isThere(events) ? ('kept' as const) : ('missing' as const), isMadeHere: connection !== undefined && givesEventSecret(connection.settings), endsAt: events.kept?.endsAt ?? null, oldUntil: events.kept?.oldUntil ?? null },
    }
    if (own.length === 0) return { secret: 'none', missing: [], ...times }
    if (own.every(({ source, named }) => source !== 'stored' && named === null)) return { secret: 'elsewhere', missing: [], ...times }
    const missing = own.filter((one) => !isThere(one))
    if (missing.length === 0) return { secret: 'kept', missing: [], ...times }
    return { secret: 'missing', ...times, missing: missing.flatMap((one) => one.name ?? (connection ? ownParts(connection).filter(({ isRequired }) => isRequired).map((part) => part.name) : [])) }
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

/** The secrets of the area that the value of a connection names, by the names of its parts, and `''` for the one with which it signs in. */
function namedIn(value: Json | null): Record<string, string> {
  const { secret, secrets, events } = (value ?? {}) as { secret?: Json; secrets?: JsonObject; events?: { secret?: Json } }
  return Object.fromEntries([['', secret] as const, ...Object.entries(secrets ?? {}), [EVENT_SECRET, events?.secret] as const].flatMap(([part, place]) => {
    const name = nameIn(place)
    return name === null ? [] : [[part, name]]
  }))
}

const asTakenOver = (connection: ConnectionSettings): Json => insteadOfFile(writeConnection(asOfPage(connection)))

/** Why a page cannot take it over, in one text. */
const sayProblem = (refused: (SettingAnswer & { kind: 'refused' }) | null): string | null =>
  refused && (refused.problems?.map(({ path, message }) => (path.length === 0 ? `It ${message}.` : `"${path.join('.')}" ${message}.`)).join(' ') || refused.message)

/**
 * The secret with which it signs in, and those that stand beside it: the one with which the system of a ready connection signs its events, and the
 * passwords of sites on the web. Each can be given alone.
 */
function apart(connection: Pick<ConnectionSettings, 'kind' | 'settings'>, given: Readonly<Record<string, string>>): { own: Record<string, string> | null; beside: Record<string, string> } | { part: string; message: string } {
  const { kind, settings } = connection
  const names = kind === 'web' ? sitesWithSignIn(settings) : kind === 'app' && needsEventSecret(settings) ? [EVENT_SECRET] : []
  const beside = Object.fromEntries(Object.entries(given).filter(([name, value]) => names.includes(name) && value.trim() !== ''))
  const own = Object.fromEntries(Object.entries(given).filter(([name]) => !names.includes(name)))
  const isEmpty = Object.values(own).every((value) => value.trim() === '')
  if (Object.keys(beside).length > 0) return { own: isEmpty ? null : own, beside }
  return isEmpty && names.length > 0 && ownParts(connection).length === 0 ? { part: names[0]!, message: 'is missing' } : { own, beside }
}

/** Of a worker each secret stands for itself, so somebody can give one of them alone. */
function ofWorker(connection: Pick<ConnectionSettings, 'kind' | 'settings'>, given: Readonly<Record<string, string>>): { values: Record<string, string> } | { part: string; message: string } {
  const names = partsOf(connection).map(({ name }) => name)
  const strange = Object.keys(given).find((name) => !names.includes(name))
  return strange === undefined ? { values: Object.fromEntries(Object.entries(given).filter(([, value]) => value.trim() !== '')) } : { part: strange, message: 'is no secret that a function of this worker needs' }
}
