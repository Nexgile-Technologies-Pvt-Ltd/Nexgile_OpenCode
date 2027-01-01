/**
 * The page "Take in a service" (CNX-12): a file, an address or pasted commands are read by a worker on this page (`answers.ts`), the person
 * chooses operations, and their drafts go into the map as those of the command do. When the map knows the service already, the drafts are
 * compared first and taken over one by one.
 *
 * What was typed later wins: an answer for a file, a name or a choice that is not the newest any more is dropped.
 */
import { edit } from '@nexgile/agent-spec/edit'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { idProblem } from '@nexgile/agent-spec/schema'
import { STUDIO_SERVICE_FILE_REFUSALS, StudioServiceFileProblem, type StudioMapCompared, type StudioMapDrafted, type StudioMapDrafts, type StudioMapSourceEntries, type StudioServiceFileRefusal } from '@nexgile/platform-client'
import { serverNow } from '../../../server-clock'
import { detailsOf, reasonOf } from '../../../shell/errors'
import { idOf, idsOf } from '../../edit/new-things'
import type { StudioClient } from '../../home-store'
import { makeOnce } from '../../once'
import type { Refusal, ServiceAnswer, ServiceDrafted, ServiceQuestion, ServiceRead } from './answers'

/** The name that the command has. The same file gives the same entries here and there. */
const FROM = 'draft-map'
/** More than this is no description of a service, and a page cannot hold it. */
export const MOST_BYTES = 160 * 1024 * 1024
const LONGEST_NAME = 200
const WAIT_MS = 300

export type Known = StudioMapSourceEntries['entries'][number]
export type NotRead =
  | { by: 'text'; code: Refusal['code']; message: string }
  | { by: 'address'; reason: StudioServiceFileRefusal; status: number | null }
  /** The worker stopped: this browser starts none, or the file was too much for it. */
  | { by: 'worker' }
  | { by: 'call'; error: unknown }

export interface ServiceSnapshot {
  reading: 'text' | 'address' | null
  notRead: NotRead | null
  /** What was read last. `turn` is another one for each text. */
  taken: { turn: number; name: string; readAt: string; read: ServiceRead; files: boolean } | null
  chosen: ReadonlySet<string>
  /** How the map names this service. */
  ref: string
  connection: string
  /** For exactly this choice and these names. Null: nothing was chosen, a name is not right, or they are being made. */
  drafts: ServiceDrafted | null
  notDrafted: Refusal | { code: 'worker' } | null
  /** The entries that came from a service with this name before. Null while they are read. */
  known: readonly Known[] | null
  knownError: unknown
  compared: StudioMapCompared | null
  sending: 'compare' | 'take' | null
  /** Of the entry that is being taken over by itself: its place among the finds. */
  takingOne: number | null
  error: unknown
  /** What the map says after the last drafts came in. */
  report: StudioMapDrafted | null
}

const START: ServiceSnapshot = {
  reading: null, notRead: null, taken: null, chosen: new Set(), ref: '', connection: '', drafts: null, notDrafted: null, known: [], knownError: null, compared: null, sending: null, takingOne: null, error: null, report: null,
}

export type NameProblem = 'missing' | 'wrong'
/** As the command takes it: one line. */
export function refProblem(ref: string): NameProblem | null {
  if (ref.trim() === '') return 'missing'
  return ref.length > LONGEST_NAME || /[\p{Cc}\p{Cf}]/u.test(ref) ? 'wrong' : null
}
export const connectionProblem = (name: string): NameProblem | null => (name.trim() === '' ? 'missing' : idProblem(name) === null ? null : 'wrong')

/** An entry that comes from this operation, or from one of its fields: `GET /refunds/{refundId} invoiceId`. */
export function isFrom(place: string, operations: ReadonlySet<string>): boolean {
  return operations.has(place) || operations.has(place.split(' ').slice(0, 2).join(' '))
}

/** What the map has from this service and the newer file does not. Examples of calls never say that something is gone. */
const DESCRIBE_ALL: ReadonlySet<string> = new Set(['openapi', 'wsdl'])
export function goneFrom({ service, operations }: ServiceRead, known: readonly Known[]): Known[] {
  if (!DESCRIBE_ALL.has(service.form)) return []
  const places = new Set(operations.map(({ place }) => place))
  return known.filter(({ place, state }) => state !== 'removed' && place !== null && !isFrom(place, places))
}

export type Access = 'person' | 'itself'
/** What fits how the service asks who calls: a person signs in with OAuth 2, and a key belongs to nobody in particular. */
export const accessFor = ({ signIn }: ServiceRead['service']): Access => (signIn.length > 0 && signIn.every(({ in: where, name }) => where === 'oauth2' && name !== 'clientCredentials') ? 'person' : 'itself')

export interface ServiceDeps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  /** Asks the worker (`FilesWorker.run`). Null: something newer took the place of this question. */
  ask(files: PackageFiles, question: ServiceQuestion): Promise<ServiceAnswer | null>
  now?(): string
  wait?(ms: number): Promise<void>
}

export class ServiceStore {
  private snapshot = START
  private readonly listeners = new Set<() => void>()
  private readonly once = makeOnce()
  private files: PackageFiles = new Map()
  private turn = 0
  /** Of the newest question about the names and the choice. */
  private draftTurn = 0
  private knownTurn = 0
  /** Whether the person named the connection themselves. */
  private hasOwnConnection = false
  private connections: readonly string[] = []
  private takesFiles = false

  constructor(private readonly deps: ServiceDeps) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  readonly getSnapshot = (): ServiceSnapshot => this.snapshot
  private set(next: Partial<ServiceSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...next }
    for (const listener of this.listeners) listener()
  }

  /** The connections of the package. They can change while the page is open. */
  hasConnections(names: readonly string[]): void { this.connections = names }

  /** Whether calls with files are drafted (FIL-8). It holds for what is read from now on: a list and its drafts always go together. */
  setTakesFiles(does: boolean): void { this.takesFiles = does }

  /** Back to the question where the description comes from. What is read or sent meanwhile is dropped. */
  startAgain(): void {
    this.turn++
    this.draftTurn++
    this.knownTurn++
    this.files = new Map()
    this.hasOwnConnection = false
    this.set(START)
  }

  // --- Reading ----------------------------------------------------------------------------------------------------------------------------

  async readFile(file: Pick<File, 'name' | 'size' | 'arrayBuffer'>): Promise<void> {
    const turn = this.begin('text')
    if (file.size > MOST_BYTES) return this.set({ reading: null, notRead: { by: 'text', code: 'too_large', message: '' } })
    let bytes: Uint8Array
    try {
      bytes = new Uint8Array(await file.arrayBuffer())
    } catch {
      // it was moved or changed since it was chosen
      if (turn === this.turn) this.set({ reading: null, notRead: { by: 'text', code: 'no_text', message: '' } })
      return
    }
    if (turn === this.turn) await this.read(turn, file.name, bytes)
  }

  readText(text: string): Promise<void> {
    return this.read(this.begin('text'), '', new TextEncoder().encode(text))
  }

  async readAddress(address: string): Promise<void> {
    const turn = this.begin('address')
    try {
      // The address of a file can hold a key too. It is looked at here, before it goes to Studio's service
      const looked = await this.deps.ask(this.files, { do: 'address', address })
      if (turn !== this.turn) return
      if (looked === null) return
      if (looked.ok && looked.do === 'address' && looked.holdsKey) return this.set({ reading: null, notRead: { by: 'address', reason: 'key_in_address', status: null } })
    } catch {
      if (turn === this.turn) this.set({ reading: null, notRead: { by: 'worker' } })
      return
    }
    try {
      const { name, text } = await this.deps.client.call('studio.map.serviceFile', { params: this.deps.params, body: { address: address.trim() } })
      if (turn === this.turn) await this.read(turn, name, new TextEncoder().encode(text))
    } catch (error) {
      if (turn !== this.turn) return
      const { success, data } = StudioServiceFileProblem.safeParse(detailsOf(error))
      const reason = STUDIO_SERVICE_FILE_REFUSALS.find((one) => one === reasonOf(error))
      this.set({ reading: null, notRead: success ? { by: 'address', reason: data.reason, status: data.status ?? null } : reason ? { by: 'address', reason, status: null } : { by: 'call', error } })
    }
  }

  private begin(reading: 'text' | 'address'): number {
    this.draftTurn++
    this.knownTurn++
    this.set({ ...START, reading })
    return ++this.turn
  }

  private async read(turn: number, name: string, bytes: Uint8Array): Promise<void> {
    const readAt = this.deps.now?.() ?? new Date(serverNow()).toISOString()
    this.files = new Map([[name, bytes]])
    const files = this.takesFiles
    let read: ServiceAnswer | null
    try {
      read = await this.deps.ask(this.files, { do: 'read', files })
    } catch {
      if (turn === this.turn) this.set({ reading: null, notRead: { by: 'worker' } })
      return
    }
    if (turn !== this.turn || read === null) return
    if (!read.ok) return this.set({ reading: null, notRead: { by: 'text', code: read.code, message: read.message } })
    if (read.do !== 'read') return
    this.hasOwnConnection = false
    // Of a single operation there is nothing to choose
    const [only, ...others] = read.operations
    const chosen = new Set(only && others.length === 0 && only.cannot === null ? [only.place] : [])
    this.set({ reading: null, taken: { turn, name, readAt, read, files }, chosen, ref: read.ref, connection: this.connectionFor(read.ref, []) })
    this.named(0)
  }

  // --- What the person says ----------------------------------------------------------------------------------------------------------------

  choose(places: readonly string[], isChosen: boolean): void {
    const chosen = new Set(this.snapshot.chosen)
    for (const place of places) {
      if (isChosen) chosen.add(place)
      else chosen.delete(place)
    }
    this.set({ chosen })
    void this.draft(0)
  }

  setRef(ref: string): void {
    this.set({ ref, ...(!this.hasOwnConnection && { connection: this.connectionFor(ref, []) }) })
    this.named(WAIT_MS)
  }

  setConnection(connection: string): void {
    this.hasOwnConnection = true
    this.set({ connection })
    void this.draft(WAIT_MS)
  }

  /** The connection that the entries of this service have, or one with its name, or a new one after its name. */
  private connectionFor(ref: string, known: readonly Known[]): string {
    const counts = new Map<string, number>()
    for (const { connection } of known) if (connection !== null) counts.set(connection, (counts.get(connection) ?? 0) + 1)
    const [most] = [...counts].sort(([, a], [, b]) => b - a)
    return most?.[0] ?? (ref.trim() === '' ? '' : idOf(ref, 'connections', new Set()))
  }

  /** Another name can be that of a service that the map knows. */
  private named(waitMs: number): void {
    void this.draft(waitMs)
    void this.readKnown(waitMs)
  }

  async readKnown(waitMs = 0): Promise<void> {
    const turn = ++this.knownTurn
    const { ref, taken } = this.snapshot
    if (!taken || refProblem(ref) !== null) return this.set({ known: [], knownError: null })
    this.set({ known: null, knownError: null })
    if (waitMs > 0) await this.wait(waitMs)
    if (turn !== this.knownTurn) return
    try {
      const { entries } = await this.deps.client.call('studio.map.source', { params: this.deps.params, query: { ref: ref.trim() } })
      if (turn !== this.knownTurn) return
      // What was drafted before is chosen again
      const before = new Set(entries.flatMap(({ kind, place, state }) => ((kind === 'read' || kind === 'action') && place !== null && state !== 'removed' ? [place] : [])))
      const again = taken.read.operations.filter(({ place, cannot }) => cannot === null && before.has(place)).map(({ place }) => place)
      const { connection } = this.snapshot
      const next = this.hasOwnConnection ? connection : this.connectionFor(ref, entries)
      this.set({ known: entries, connection: next, chosen: new Set([...this.snapshot.chosen, ...again]) })
      if (again.length > 0 || next !== connection) void this.draft(0)
    } catch (error) {
      if (turn === this.knownTurn) this.set({ knownError: error })
    }
  }

  /** After drafts came in. The choice and the names stay as they are. */
  async readKnownAgain(): Promise<void> {
    const turn = ++this.knownTurn
    try {
      const { entries } = await this.deps.client.call('studio.map.source', { params: this.deps.params, query: { ref: this.snapshot.ref.trim() } })
      if (turn === this.knownTurn) this.set({ known: entries, knownError: null })
    } catch (error) {
      if (turn === this.knownTurn) this.set({ knownError: error })
    }
  }

  private wait(ms: number): Promise<void> {
    return this.deps.wait?.(ms) ?? new Promise((resolve) => { setTimeout(resolve, ms) })
  }

  // --- The drafts --------------------------------------------------------------------------------------------------------------------------

  /** Makes the entries for what is chosen now. Nothing is sent. */
  private async draft(waitMs: number): Promise<void> {
    const turn = ++this.draftTurn
    const { taken, chosen, ref, connection } = this.snapshot
    this.set({ drafts: null, notDrafted: null, compared: null, error: null, report: null })
    if (!taken || chosen.size === 0 || refProblem(ref) !== null || connectionProblem(connection) !== null) return
    if (waitMs > 0) await this.wait(waitMs)
    if (turn !== this.draftTurn) return
    try {
      const made = await this.deps.ask(this.files, { do: 'draft', ref: ref.trim(), connection, readAt: taken.readAt, choose: [...chosen], files: taken.files })
      if (turn !== this.draftTurn || made === null) return
      if (!made.ok) this.set({ notDrafted: made })
      else if (made.do === 'draft') this.set({ drafts: made })
    } catch {
      if (turn === this.draftTurn) this.set({ notDrafted: { code: 'worker' } })
    }
  }

  /** The body for `studio.map.drafts`. Null while there is nothing to send. */
  body(): StudioMapDrafts | null {
    const { drafts } = this.snapshot
    return drafts && drafts.finds.length > 0 ? { from: FROM, entries: drafts.finds as unknown as StudioMapDrafts['entries'] } : null
  }

  /** What the drafts would change in the map. Nothing is written. `isAfter`: something was just taken over, and what the map said about it stays. */
  async compare(isAfter = false): Promise<void> {
    const body = this.body()
    if (!body || this.snapshot.sending) return
    const turn = this.draftTurn
    this.set({ sending: 'compare', error: null, ...(!isAfter && { report: null }) })
    try {
      const compared = await this.deps.client.call('studio.map.compare', { params: this.deps.params, body })
      if (turn === this.draftTurn) this.set({ compared })
    } catch (error) {
      if (turn === this.draftTurn) this.set({ error })
      this.set({ sending: null })
      throw error
    }
    this.set({ sending: null })
  }

  /** `only`: the places of these entries among the finds, or all. `more`: who is responsible, and from when. */
  async take(more: Pick<StudioMapDrafts, 'owner' | 'valid'>, only?: readonly number[]): Promise<StudioMapDrafted | null> {
    const drafts = this.body()
    if (!drafts || this.snapshot.sending) return null
    const turn = this.draftTurn
    const body: StudioMapDrafts = { ...drafts, ...more, ...(only && { only: [...only] }) }
    this.set({ sending: 'take', takingOne: only?.length === 1 ? only[0]! : null, error: null, report: null })
    let report: StudioMapDrafted
    try {
      report = await this.once(body, (idempotencyKey) => this.deps.client.call('studio.map.drafts', { params: this.deps.params, body }, { idempotencyKey }))
    } catch (error) {
      this.set({ sending: null, takingOne: null, ...(turn === this.draftTurn && { error }) })
      throw error
    }
    this.set({ sending: null, takingOne: null, ...(turn === this.draftTurn && { report }) })
    return report
  }

  /** Whether the package has the connection of the drafts. */
  isNewConnection(): boolean {
    const { connection } = this.snapshot
    return connectionProblem(connection) === null && !this.connections.includes(connection)
  }

  /** Writes the new connection into the package, so that the check finds it. The Runtime holds its address and its key. */
  async addConnection(files: PackageFiles, base: number, access: Access, message: string): Promise<number | null> {
    const { connection, taken } = this.snapshot
    if (!taken || idsOf(files, 'connections').includes(connection)) return null
    const title = taken.read.service.title ?? connection
    const done = edit(files, { do: 'addThing', part: 'connections', id: connection, value: { kind: 'http', title, access } })
    if (!done.ok) throw new ConnectionNotAdded(done.problem.code)
    const body = { base, message, files: [...done.change].flatMap(([path, { after }]) => (after === null ? [] : [{ path, content: after }])), deleted: [] }
    const { version } = await this.once(body, (idempotencyKey) => this.deps.client.call('studio.versions.save', { params: this.deps.params, body }, { idempotencyKey }))
    return version.version
  }
}

/** `connections.yaml` cannot be changed as it is, for example because it is broken. */
export class ConnectionNotAdded extends Error {
  override readonly name = 'ConnectionNotAdded'
}
