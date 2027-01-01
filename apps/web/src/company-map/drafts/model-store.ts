/**
 * The page "Bring in a model that you have" (DRF-4, docs/cloud/company-map-models.md), without React: the files are read by a worker on this page (`answers.ts`), the service says where their
 * tables are and what the map has already, the person chooses, and everything comes in as a draft. Then each number is tried in its source, a few at a time.
 *
 * What was asked for later wins: an answer for other files or for another name than the one that is shown is dropped.
 */
import type { TableAt } from '@nexgile/agent-ontology/from-models'
import { COMPANY_MODEL_LIMITS, type COMPANY_MODEL_ROUTES, type CompanyModel, type CompanyModelChoice, type CompanyModelCompared, type CompanyModelFrom, type CompanyModelTables, type CompanyModelTake, type CompanyModelTaken, type CompanyModelTried, noUnseenSigns, type PlatformClient } from '@nexgile/platform-client'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { withoutStrange } from '@nexgile/agent-spec/signs'
import { serverNow } from '../../server-clock'
import { codeOf, detailsOf } from '../../shell/errors'
import { makeOnce } from '../../studio/once'
import type { ModelAnswer, ModelDrafted, ModelQuestion, ModelRead, ModelRefused } from './answers'

export type ModelsClient = Pick<PlatformClient<typeof COMPANY_MODEL_ROUTES>, 'call'>
export type Compared = CompanyModelCompared['entries'][number]
export type Ours = NonNullable<Compared['ours']>
export type Tried = CompanyModelTried['numbers'][number]

/** A file as the browser gives it, with the folders that it was in. */
export interface ChosenFile { path: string; size: number; arrayBuffer(): Promise<ArrayBuffer> }
export interface Folder { repositoryId: string; branch: string; path: string }

export type NotRead =
  | ({ by: 'files' } & Omit<ModelRefused, 'ok'>)
  /** The worker stopped: this browser starts none, or the files were too much for it. */
  | { by: 'worker' }
  | { by: 'call'; error: unknown }

export interface TakenModel {
  /** Another one for each choice of files. */
  turn: number
  from: CompanyModelFrom
  readAt: string
  read: ModelRead
  /** Files that could not be read, here or in the repository. */
  unread: readonly string[]
  /** Files that hold no model. */
  others: number
}

export interface ModelSnapshot {
  step: 1 | 2 | 3
  reading: 'files' | 'folder' | null
  notRead: NotRead | null
  taken: TakenModel | null
  name: string
  /** The models that came in before. Null while they are read. */
  models: readonly CompanyModel[] | null
  modelsError: unknown
  /** The service and the worker are on the way to the second step, or to the same step with another table. */
  isLooking: boolean
  tables: CompanyModelTables | null
  which: ReadonlyMap<string, TableAt | null>
  /** Each table of the model whose name several tables of the sources have, by its id. One that was chosen can be chosen again. */
  several: ReadonlyMap<string, ModelDrafted['unmatched'][number]>
  drafts: ModelDrafted | null
  compared: CompanyModelCompared | null
  /** What the person said about the numbers that the map has, by their places in the model. */
  choices: ReadonlyMap<string, CompanyModelChoice>
  /** Numbers that somebody changed here since the person compared them, by their places in the model. */
  changed: ReadonlySet<string>
  isTaking: boolean
  /** Of looking or of taking. */
  error: unknown
  report: CompanyModelTaken | null
  tried: ReadonlyMap<string, Tried>
  isTrying: boolean
  tryError: unknown
}

const START = {
  step: 1, reading: null, notRead: null, taken: null, name: '', isLooking: false, tables: null, which: new Map(), several: new Map(), drafts: null, compared: null, choices: new Map(), changed: new Set(), isTaking: false, error: null, report: null,
  tried: new Map(), isTrying: false, tryError: null,
} as const satisfies Partial<ModelSnapshot>

/** Only these can hold a part of a model. The others are counted and not read: a folder can hold a film. */
const CAN_HOLD = /\.(?:ya?ml|json|tmdl|bim|sql)$/i
/** An archive can hold much that is no model. Beside it, the files of a model are small. */
export const MOST_BYTES = 4 * COMPANY_MODEL_LIMITS.folderBytes
const BATCH = COMPANY_MODEL_LIMITS.tries

/** `shop.zip` and `models/shop.yml` are called "shop", and a folder as itself. */
export function nameFor(paths: readonly string[]): string {
  const [first = ''] = paths
  const folders = new Set(paths.map((path) => path.split('/')[0]!))
  const name = first.includes('/') && folders.size === 1 ? first.split('/')[0]! : first.split('/').at(-1)!.replace(/\.[^.]+$/, '')
  return cleanName(name)
}
export const cleanName = (text: string): string => [...withoutStrange(text.normalize('NFC').replace(/\p{Cc}+/gu, ' ')).trim()].slice(0, COMPANY_MODEL_LIMITS.nameChars).join('').trim()

export type NameProblem = 'missing' | 'wrong'
export function nameProblem(name: string): NameProblem | null {
  if (name.trim() === '') return 'missing'
  return name.trim().length > COMPANY_MODEL_LIMITS.nameChars || /\p{Cc}/u.test(name) || !noUnseenSigns(name) ? 'wrong' : null
}

/** Where a number stands in the model. It stays the same when other parts of the file change. */
export const placeKey = ({ place: { file, at } }: Pick<ModelDrafted['numbers'][number], 'place'>): string => `${file}\n${at}`

/** One number that the map has already, beside the one of the model. */
export interface Pair { key: string; at: number; ours: Ours; choice: CompanyModelChoice | null; /** What the person said about exactly this number when it came in before. */ before: CompanyModelChoice | null; isChanged: boolean }
export function pairsOf({ drafts, compared, choices, changed }: Pick<ModelSnapshot, 'drafts' | 'compared' | 'choices' | 'changed'>): Pair[] {
  if (!drafts || !compared) return []
  const keys = new Map(drafts.numbers.map((number) => [number.find, placeKey(number)]))
  return compared.entries.flatMap(({ at, ours, choice }) => {
    const key = keys.get(at)
    return !ours || ours.says === 'same' || key === undefined ? [] : [{ key, at, ours, choice: choices.get(key) ?? null, before: choice, isChanged: changed.has(key) }]
  })
}

/** What "Take in" does with each entry. `waits`: the map has the number, and nobody has chosen yet. */
export type Becomes = 'comes' | 'same' | 'stays' | 'waits' | 'out'
export function becomes(entry: Compared, pair: Pair | undefined): Becomes {
  const { ours } = entry
  if (ours && ours.says === 'same' && !ours.isSame) return 'stays'
  if (pair) {
    const said = pair.choice ?? pair.before
    if (said === 'ours') return 'stays'
    if (said === null && !pair.ours.isSame) return 'waits'
  }
  return entry.becomes === 'unchanged' ? (pair?.choice === 'theirs' ? 'comes' : 'same') : entry.becomes === 'stayRemoved' ? 'out' : 'comes'
}

/** What a person said about the numbers that the map has already. `seen`: ours, as it was then. */
export interface KeptChoices { name: string; choices: (readonly [key: string, choice: CompanyModelChoice, seen: string])[] }

export interface ModelDeps {
  client: ModelsClient
  orgId: string
  /** Asks the worker (`FilesWorker.run`). Null: something newer took the place of this question. */
  ask(files: PackageFiles, question: ModelQuestion): Promise<ModelAnswer | null>
  now?(): string
  /** Where the choices wait for a page that is loaded again, such as after a sign-in. The files themselves are not kept anywhere, so they are chosen again. */
  kept?: { read(): KeptChoices | null; write(kept: KeptChoices | null): void }
}

export class ModelStore {
  private snapshot: ModelSnapshot = { ...START, models: null, modelsError: null }
  private readonly listeners = new Set<() => void>()
  private readonly once = makeOnce()
  private files: PackageFiles = new Map()
  private turn = 0
  private looks = 0
  private trying: AbortController | null = null
  /** The name that the files themselves gave. Other files give another one, as long as the person has not typed theirs. */
  private given = ''

  constructor(private readonly deps: ModelDeps) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  readonly getSnapshot = (): ModelSnapshot => this.snapshot
  private set(next: Partial<ModelSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...next }
    for (const listener of this.listeners) listener()
  }
  private get params() { return { orgId: this.deps.orgId } }

  async readModels(): Promise<void> {
    this.set({ modelsError: null })
    try {
      const { models } = await this.deps.client.call('companyMapModels.list', { params: this.params })
      this.set({ models })
    } catch (error) {
      this.set({ modelsError: error })
    }
  }

  // --- The first step: the files ------------------------------------------------------------------------------------------------------------

  async readFiles(chosen: readonly ChosenFile[], hidden = 0): Promise<void> {
    if (chosen.length === 0) return
    const turn = this.begin('files')
    const files = chosen.length === 1 ? chosen : chosen.filter(({ path }) => CAN_HOLD.test(path) || (!path.includes('/') && /\.(?:zip|tar|t?gz|tgz|pbit)$/i.test(path)))
    const others = chosen.length - files.length + hidden
    const refuse = (code: ModelRefused['code'], file: string | null = null) => this.set({ reading: null, notRead: { by: 'files', code, file, line: null, message: null } })
    if (files.length === 0) return refuse('nothing')
    if (files.length > COMPANY_MODEL_LIMITS.files) return refuse('too_many_files')
    if (files.reduce((sum, { size }) => sum + size, 0) > MOST_BYTES) return refuse('too_large', files.length === 1 ? files[0]!.path : null)
    const read = new Map<string, Uint8Array>()
    for (const file of files) {
      try {
        read.set(file.path, new Uint8Array(await file.arrayBuffer()))
      } catch {
        // it was moved or changed since it was chosen
        if (turn === this.turn) refuse('not_readable', file.path)
        return
      }
      if (turn !== this.turn) return
    }
    await this.read(turn, read, { kind: 'files' }, nameFor(chosen.map(({ path }) => path)), { others, unread: [] })
  }

  async readFolder({ repositoryId, branch, path }: Folder, repositoryName: string): Promise<void> {
    const turn = this.begin('folder')
    try {
      const folder = await this.deps.client.call('companyMapModels.folder', { params: this.params, query: { repositoryId, ...(branch !== '' && { branch }), path } })
      if (turn !== this.turn) return
      const encoder = new TextEncoder()
      const files: PackageFiles = new Map(folder.files.map((file) => [file.path, encoder.encode(file.text)]))
      const from: CompanyModelFrom = { kind: 'repository', repositoryId, branch: folder.branch, path, commit: folder.commit }
      if (files.size === 0) return this.set({ reading: null, notRead: { by: 'files', code: 'nothing', file: null, line: null, message: null } })
      await this.read(turn, files, from, cleanName(path.split('/').at(-1)!.replace(/\.[^.]+$/, '') || repositoryName.split('/').at(-1)!), { others: folder.others, unread: folder.left })
    } catch (error) {
      if (turn === this.turn) this.set({ reading: null, notRead: { by: 'call', error } })
    }
  }

  private begin(reading: 'files' | 'folder'): number {
    this.stop()
    this.looks++
    this.set({ ...START, name: this.snapshot.name, reading })
    return ++this.turn
  }

  private async read(turn: number, files: PackageFiles, from: CompanyModelFrom, name: string, { others, unread }: { others: number; unread: readonly string[] }): Promise<void> {
    this.files = files
    let read: ModelAnswer | null
    try {
      read = await this.deps.ask(files, { do: 'read' })
    } catch {
      if (turn === this.turn) this.set({ reading: null, notRead: { by: 'worker' } })
      return
    }
    if (turn !== this.turn) return
    // the page was left meanwhile
    if (read === null) return this.set({ reading: null })
    if (!read.ok) return this.set({ reading: null, notRead: { by: 'files', code: read.code, file: read.file, line: read.line, message: read.message } })
    if (read.do !== 'read') return
    const readAt = this.deps.now?.() ?? new Date(serverNow()).toISOString()
    const isTyped = this.snapshot.name.trim() !== '' && this.snapshot.name !== this.given
    if (!isTyped) this.given = name
    this.set({ reading: null, taken: { turn, from, readAt, read, others: others + read.others, unread: [...unread, ...read.unread] }, name: isTyped ? this.snapshot.name : name })
  }

  setName(name: string): void { this.set({ name }) }

  /** The model that came in under this name before. What is the same then stays as it is. */
  before(name = this.snapshot.name): CompanyModel | null {
    return this.snapshot.models?.find((model) => model.name === name.trim()) ?? null
  }

  // --- The second step: what comes in -------------------------------------------------------------------------------------------------------

  /** Where the tables are, the drafts for them, and what the map has already. */
  async look(): Promise<void> {
    const { taken, name } = this.snapshot
    if (!taken || nameProblem(name) !== null || this.snapshot.isLooking) return
    const turn = ++this.looks
    this.set({ isLooking: true, error: null })
    try {
      const { lies } = taken.read
      const tables = lies.length === 0 ? { found: [], isCut: false, sources: 0 } : await this.deps.client.call('companyMapModels.tables', { params: this.params, body: { tables: lies } })
      if (turn !== this.looks) return
      this.set({ tables, several: new Map() })
      await this.draft(turn, this.snapshot.which)
    } catch (error) {
      if (turn === this.looks) this.set({ isLooking: false, error })
    }
  }

  /** Which table is meant, where several have the name. Null: none of them. */
  async chooseTable(id: string, table: TableAt | null): Promise<void> {
    if (!this.snapshot.drafts || this.snapshot.isTaking) return
    const which = new Map(this.snapshot.which).set(id, table)
    const turn = ++this.looks
    this.set({ which, isLooking: true, error: null })
    try {
      await this.draft(turn, which)
    } catch (error) {
      if (turn === this.looks) this.set({ isLooking: false, error })
    }
  }

  private async draft(turn: number, which: ReadonlyMap<string, TableAt | null>): Promise<void> {
    const { taken, tables, name } = this.snapshot
    const made = await this.deps.ask(this.files, { do: 'draft', ref: name.trim(), readAt: taken!.readAt, tables: tables!.found, which: [...which] })
    if (turn !== this.looks) return
    if (made === null) return this.set({ isLooking: false })
    if (!made.ok) return this.set({ isLooking: false, step: 1, notRead: { by: 'files', code: made.code, file: made.file, line: made.line, message: made.message } })
    if (made.do !== 'draft') return
    await this.compareWith(turn, made)
  }

  private async compareWith(turn: number, drafts: ModelDrafted): Promise<void> {
    const { taken, name } = this.snapshot
    const compared = drafts.finds.length === 0 ? { entries: [] } : await this.deps.client.call('companyMapModels.compare', { params: this.params, body: { name: name.trim(), format: taken!.read.format, entries: drafts.finds as CompanyModelTake['entries'] } })
    if (turn !== this.looks) return
    // what was said about a number holds only for ours as it was then
    const kept = this.snapshot.choices.size === 0 ? this.deps.kept?.read() ?? null : null
    const isBack = kept?.name === name.trim()
    const said = isBack ? new Map(kept.choices.map(([key, choice]) => [key, choice])) : this.snapshot.choices
    const before = new Map(isBack ? kept.choices.map(([key, , seen]) => [key, seen]) : pairsOf(this.snapshot).map(({ key, ours }) => [key, ours.digest]))
    const next = pairsOf({ drafts, compared, choices: said, changed: new Set() })
    const changed = new Set(next.flatMap(({ key, ours }) => (said.has(key) && before.has(key) && before.get(key) !== ours.digest ? [key] : [])))
    const choices = new Map([...said].filter(([key]) => !changed.has(key) && next.some((pair) => pair.key === key)))
    const several = new Map([...this.snapshot.several, ...drafts.unmatched.flatMap((table) => (table.fits.length > 1 ? [[table.id, table] as const] : []))])
    this.set({ isLooking: false, step: 2, several, drafts, compared, choices, changed })
  }

  choose(pair: Pick<Pair, 'key' | 'ours'>, choice: CompanyModelChoice): void {
    if (this.snapshot.isTaking) return
    const choices = new Map(this.snapshot.choices).set(pair.key, choice)
    // one number here cannot become two of the model: the last one that was chosen for it counts
    if (choice === 'theirs') for (const other of pairsOf(this.snapshot)) if (other.key !== pair.key && other.ours.id === pair.ours.id && choices.get(other.key) === 'theirs') choices.delete(other.key)
    const changed = new Set(this.snapshot.changed)
    changed.delete(pair.key)
    this.set({ choices, changed })
    this.deps.kept?.write({ name: this.snapshot.name.trim(), choices: pairsOf(this.snapshot).flatMap((one) => (one.choice === null ? [] : [[one.key, one.choice, one.ours.digest] as const])) })
  }

  back(): void {
    if (this.snapshot.isTaking) return
    this.looks++
    this.set({ step: 1, isLooking: false, error: null })
  }

  /** All of it, or nothing. */
  async take(standing: Pick<CompanyModelTake, 'owner' | 'valid'>): Promise<CompanyModelTaken | null> {
    const { taken, drafts, compared, name, isTaking, isLooking } = this.snapshot
    if (!taken || !drafts || !compared || isTaking || isLooking) return null
    const turn = this.looks
    const body: CompanyModelTake = {
      name: name.trim(), format: taken.read.format, from: taken.from, left: drafts.counts.numbers.left, ...standing, entries: drafts.finds as CompanyModelTake['entries'],
      choices: pairsOf(this.snapshot).flatMap(({ at, choice, ours }) => (choice === null ? [] : [{ at, choice, seen: ours.digest as `sha256:${string}` }])),
    }
    this.set({ isTaking: true, error: null })
    try {
      const report = await this.once(body, (idempotencyKey) => this.deps.client.call('companyMapModels.take', { params: this.params, body }, { idempotencyKey }))
      if (turn !== this.looks) return null
      this.set({ isTaking: false, step: 3, report, tried: new Map(), tryError: null })
      this.deps.kept?.write(null)
      void this.readModels()
      return report
    } catch (error) {
      if (turn !== this.looks) return null
      this.set({ isTaking: false, error })
      if (isChangedHere(error)) await this.lookAgain(turn)
      throw error
    }
  }

  /** Somebody changed a number here meanwhile: how it is now, with what the person said about the others. */
  private async lookAgain(turn: number): Promise<void> {
    try { await this.compareWith(turn, this.snapshot.drafts!) } catch { /* what was refused is said already */ }
  }

  // --- The third step: each number in its source ----------------------------------------------------------------------------------------------

  /** Those that have no answer yet, a few at a time. */
  async tryAll(): Promise<void> {
    const { report, isTrying } = this.snapshot
    if (!report || isTrying) return
    const stop = this.trying = new AbortController()
    this.set({ isTrying: true, tryError: null })
    try {
      for (;;) {
        const next = this.snapshot.report!.numbers.map(({ id }) => id).filter((id) => !this.snapshot.tried.has(id)).slice(0, BATCH)
        if (next.length === 0) break
        const { numbers } = await this.deps.client.call('companyMapModels.try', { params: this.params, body: { numbers: next } }, { signal: stop.signal })
        if (this.trying !== stop) return
        const tried = new Map([...this.snapshot.tried, ...numbers.map((one) => [one.id, one] as const)])
        // somebody took it out meanwhile
        const gone = new Set(next.filter((id) => !tried.has(id)))
        const now = this.snapshot.report!
        this.set({ tried, ...(gone.size > 0 && { report: { ...now, numbers: now.numbers.filter(({ id }) => !gone.has(id)) } }) })
      }
    } catch (error) {
      if (this.trying === stop && !stop.signal.aborted) this.set({ tryError: error })
    }
    if (this.trying === stop) { this.trying = null; this.set({ isTrying: false }) }
  }

  /** One more time, because the source could not be asked or was changed. */
  async tryAgain(ids: readonly string[]): Promise<void> {
    if (this.snapshot.isTrying) return
    const tried = new Map(this.snapshot.tried)
    for (const id of ids) tried.delete(id)
    this.set({ tried })
    await this.tryAll()
  }

  /** What was asked already comes to its end in the source. */
  stop(): void {
    const { trying } = this
    this.trying = null
    trying?.abort()
    if (this.snapshot.isTrying) this.set({ isTrying: false })
  }

  /** Back to the first step, for another model. */
  startAgain(): void {
    this.stop()
    this.turn++
    this.looks++
    this.files = new Map()
    this.given = ''
    this.set(START)
  }
}

export const isChangedHere = (error: unknown): boolean => codeOf(error) === 'conflict' && detailsOf(error).reason === 'changed'
