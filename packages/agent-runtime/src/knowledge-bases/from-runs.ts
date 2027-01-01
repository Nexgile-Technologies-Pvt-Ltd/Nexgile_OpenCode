/**
 * What a step of a workflow does with a knowledge base (KNW-10, docs/agents/knowledge-bases.md, "A step that keeps a document"): it puts documents into it,
 * takes its own out again, or looks whether they are there.
 *
 * - The base says which packages may do it, and nobody may at the beginning. With `access: person` the person needs the right to change documents too.
 * - What a step brings goes the way of everything that comes into a base: the look for viruses, the reading, the next version, and the word of its owner
 *   where the base asks for it. The version before answers until then.
 * - Repeat: the same step of a run does it once. What it did stands in one row with the change (`../store/knowledge-from-runs.ts`).
 * - A package replaces and takes out what it has brought, and nothing that people, sources or other packages have.
 * - A run that waits hears by a signal what became of its documents, also when this program was stopped in between.
 */
import { DocumentFieldsSchema } from '@nexgile/agent-spec/schema'
import { valuesOf } from '@nexgile/agent-spec/documents'
import { type Clock, type DurableEngine, type Json, NotNow, type RunScope } from '../contracts/index.ts'
import { formOf } from '../documents/index.ts'
import { type Files, type FileProblem } from '../files/index.ts'
import { personIn } from '../people/testers.ts'
import type { OutsideOfBases } from '../search/index.ts'
import {
  addChange, addStepInBase, type AreaTx, type BaseRow, type BroughtBy, type DocumentOfStep, type FileGiver, getBase, getStepInBase, isRunDeleted, listBaseDocuments, listStepsToTell, type MadeBy, type NewItem, nowInBase, restsOnPerson, sourcesOfDocuments, startOfWork, type StepInBase, stepIsTold, type StepResultInBase, type Store,
} from '../store/index.ts'
import { type Asker, isOpenTo, mayRead, mayWrite, NO_READER, readerOf, rightsOf } from './rights.ts'

/** The name of the signal that tells the step of a run what became of its documents. */
export const baseSignal = (step: string): string => `base:${step}`

/** The step of a run, and whose work it is. */
export interface PlaceOfStep {
  scope: RunScope
  package: string
  workflow: string
  /** As the run names it: the same name is the same work. */
  step: string
  /** The id of the step in its file. */
  id: string
}
export interface BaseOfStep {
  /** The id of the base. */
  base: string
  /** The connection says `access: person`: then the rights of this person count, too. Left out: the workflow works as itself. */
  person?: string | null
}
export interface KeptDocument {
  key: string
  title: string
  /** A text in Markdown, or the bytes of a file of the case. */
  content: { text: string } | { name: string; type: string; size: number; digest: string; bytes: () => AsyncIterable<Uint8Array> }
  fields: Readonly<Record<string, readonly string[]>>
  /** `role:legal`. Null: whoever may search in the base. */
  readers: readonly string[] | null
  /** What looks like an order to a model. */
  marks: readonly string[]
}
export interface DeedInBase {
  put: readonly KeptDocument[]
  /** Keys. */
  remove: readonly string[]
  /** The run waits until all of it can be found. */
  waits: boolean
  /** What the documents rest on, and the reads of the package that use the own access of a person. */
  observationIds: readonly string[]
  personalReads: readonly string[]
}
export interface DoneInBase {
  /** `address`: where a person reads it, once the version is known. */
  documents: Array<DocumentOfStep & { address?: string }>
  /** Null: nobody knows it yet. */
  result: StepResultInBase | null
  /** The number of its change of the base. Null: there was nothing to change. */
  change: number | null
  /** The version of the base that has all of it. Null: nobody knows it yet. */
  version: number | null
}
export interface LookedUp {
  key: string
  isThere: boolean
  title?: string
  version?: number
  address?: string
  changedAt?: string
}

/** Why a step cannot do it: a code for programs, and a sentence for people. `again`: it can go better a little later. */
export class NotKept extends Error {
  override readonly name = 'NotKept'
  constructor(readonly code: string, message: string, readonly again = false) {
    super(message)
  }
}

export interface BaseDesk {
  /** Whether a draft that somebody tries may look into it. A base that is not there is not for tests. */
  isForTests(areaId: string, base: string): Promise<boolean>
  /** What stands under these keys in the version that answers now. Rejects with `NotKept`. */
  look(place: PlaceOfStep, base: BaseOfStep, keys: readonly string[]): Promise<LookedUp[]>
  /** The same step twice does it once, and hears the same. Rejects with `NotKept`, and then nothing was done. */
  change(place: PlaceOfStep, base: BaseOfStep, deed: DeedInBase): Promise<DoneInBase>
  /** What became of what the step did. Null: it has done nothing. */
  whatBecame(place: PlaceOfStep): Promise<DoneInBase | null>
  /** Where a person reads a document of a base. `version` 0: in whichever answers then. */
  addressOf(place: { areaId: string; base: string; name: string; version: number }): string
  /** The step waits no longer. What it has brought stays. */
  forget(place: PlaceOfStep): Promise<void>
}

export interface StepsInBasesParts {
  store: Store
  /** Whether the area has knowledge bases switched on. */
  isOn(areaId: string): boolean
  clock: Pick<Clock, 'now'>
  files: Pick<Files, 'begin' | 'receive' | 'drop'>
  /** The index of the company in which a base is searched, when the documents stand there. */
  outside?: Pick<OutsideOfBases, 'of'>
  /** Where a person reads a document of a base in a version. */
  addressOf(place: { areaId: string; base: string; name: string; version: number }): string
  /** There is something to read, or to end. */
  ring(): void
}

const MARK = 'workflow:'
/** Whose changes of a base these are, in its versions and in the record of the area. */
export const madeByWorkflow = (pack: string, workflow: string): MadeBy => ({ kind: 'system', id: `${MARK}${pack}/${workflow}` })
/** Null: it was no workflow. */
export function workflowIn({ kind, id }: MadeBy): { package: string; workflow: string } | null {
  if (kind !== 'system' || !id.startsWith(MARK)) return null
  const [pack = '', workflow = ''] = id.slice(MARK.length).split('/')
  return { package: pack, workflow }
}

const FIELD_SAID = 'It has texts, numbers and days'
const giverOf = ({ workflow }: PlaceOfStep): FileGiver => ({ kind: 'workflow', id: workflow })

export class StepsInBases implements BaseDesk {
  constructor(private readonly parts: StepsInBasesParts) {}

  isForTests(areaId: string, base: string): Promise<boolean> {
    return this.parts.store.inArea(areaId, async (tx) => (await getBase(tx, base))?.forTests === true, 'bases.for_tests')
  }

  async look(place: PlaceOfStep, base: BaseOfStep, keys: readonly string[]): Promise<LookedUp[]> {
    const { areaId } = place.scope
    return this.parts.store.inArea(areaId, async (tx) => {
      const { row, reader } = await this.open(tx, place, base, 'look')
      const names = [...new Set(keys)]
      const found = row.inUse === row.startsAfter ? [] : await listBaseDocuments(tx, row.shelf, { edition: row.inUse, names, limit: names.length })
      // what is not for this work is not there for it, unless the same package has brought it
      const known = new Map(found.filter(({ readers, about }) => mayRead(readers, reader) || about.kept?.package === place.package).map((one) => [one.name, one]))
      return keys.map((key): LookedUp => {
        const one = known.get(key)
        if (!one) return { key, isThere: false }
        return { key, isThere: true, title: one.title, version: Number(one.about.version), address: one.about.address ?? this.addressOf({ areaId, base: row.id, name: key, version: row.inUse }), ...(one.about.changedAt !== null && { changedAt: one.about.changedAt }) }
      })
    }, 'bases.step_looks')
  }

  async change(place: PlaceOfStep, base: BaseOfStep, { put, remove, waits, observationIds, personalReads }: DeedInBase): Promise<DoneInBase> {
    const { store, clock, files } = this.parts
    const { scope: { areaId, runId, caseId }, step } = place
    const before = await store.inArea(areaId, async (tx) => {
      const done = await getStepInBase(tx, runId, step)
      // whoever has no right hears of it before a file is written
      if (!done) await this.open(tx, place, base, 'change')
      return done
    }, 'bases.step_before')
    if (before) return this.asDone(areaId, before)
    const names = [...put.map(({ key }) => key), ...remove]
    const twice = names.find((name, at) => names.indexOf(name) !== at)
    if (twice !== undefined) throw new NotKept('same_key', `Two documents of this step have the key "${twice}", and one would replace the other. Give each of them a key of its own.`)
    const by = giverOf(place)
    const own: string[] = []
    const letGo = async (): Promise<void> => {
      for (const file of own) await files.drop(areaId, file, by).catch(() => {})
    }
    try {
      for (const document of put) own.push(await this.take(areaId, by, document))
      const { row: done, isNew } = await store.inArea(areaId, async (tx) => {
        const { row } = await this.open(tx, place, base, 'change', true)
        // an older copy of this program can still be at the same step
        const same = await getStepInBase(tx, runId, step)
        if (same) return { row: same, isNew: false }
        if (await isRunDeleted(tx, runId)) throw new NotKept('run_deleted', 'This run was deleted.')
        if (put.length > 0 && (await restsOnPerson(tx, { runId, caseId }, personalReads, observationIds))) throw new NotKept('kept_of_a_person', 'This comes from the own access of a person, and what stands in a knowledge base is there for others.')
        const now = await nowInBase(tx, row, names)
        const sources = await sourcesOfDocuments(tx, row, names)
        for (const name of names) {
          const newest = now.get(name)?.newest
          if (newest && (sources.has(name) || newest.package !== place.package)) throw new NotKept('not_its_document', `The document "${name}" of the knowledge base "${row.title}" does not come from this package, so this step does not ${put.some(({ key }) => key === name) ? 'replace it' : 'take it out'}. Use another key, or take that document out by hand first.`)
        }
        const at = clock.now()
        const kept = (marks: readonly string[]): BroughtBy => ({ package: place.package, workflow: place.workflow, run: runId, case: caseId, step: place.id, ...(marks.length > 0 && { marks: [...marks] }) })
        const items = [
          ...put.map((document, index): NewItem => ({
            what: 'put', name: document.key, title: document.title, address: null, changedOn: at, madeOn: now.get(document.key)?.newest ? null : at, source: null, readers: document.readers ?? 'all', fields: document.fields, file: own[index]!, kept: kept(document.marks),
          })),
          ...remove.filter((name) => now.get(name)!.newest !== null || now.get(name)!.answers).map((name): NewItem => ({ what: 'remove', name })),
        ]
        const change = items.length === 0 ? null : await addChange(tx, row.id, madeByWorkflow(place.package, place.workflow), items, at)
        if (items.length > 0 && change === null) throw new NotNow('A file of this step is gone, and the step brings it once more')
        const documents = [...put.map(({ key, title }): DocumentOfStep => ({ name: key, title, what: 'put', wasThere: now.get(key)!.newest !== null })), ...remove.map((name): DocumentOfStep => ({ name, title: null, what: 'remove', wasThere: now.get(name)!.newest !== null }))]
        const work = await startOfWork(tx, runId)
        await addStepInBase(tx, { runId, step, caseId, workId: work?.id ?? runId, base: row.id, change, needs: change === null ? row.inUse : null, package: place.package, workflow: place.workflow, documents, waits }, at)
        return { row: (await getStepInBase(tx, runId, step))!, isNew: true }
      }, 'bases.step')
      if (!isNew) await letGo()
      this.parts.ring()
      return this.asDone(areaId, done)
    } catch (error) {
      await letGo()
      throw error
    }
  }

  async whatBecame({ scope: { areaId, runId }, step }: PlaceOfStep): ReturnType<BaseDesk['whatBecame']> {
    const row = await this.parts.store.inArea(areaId, (tx) => getStepInBase(tx, runId, step), 'bases.step_became')
    return row && this.asDone(areaId, row)
  }

  private asDone(areaId: string, { documents, result, change, needs, base }: StepInBase): DoneInBase {
    return {
      documents: documents.map((one) => (needs === null || one.what === 'remove' ? one : { ...one, address: this.addressOf({ areaId, base, name: one.name, version: needs }) })),
      result, change, version: needs,
    }
  }

  async forget({ scope: { areaId, runId }, step }: PlaceOfStep): Promise<void> {
    await this.parts.store.inArea(areaId, (tx) => stepIsTold(tx, runId, step), 'bases.step_forget')
  }

  addressOf(place: { areaId: string; base: string; name: string; version: number }): string {
    return this.parts.addressOf(place)
  }

  /** The base, when this work may do that there. A base that is not there and one that is not for this work give the same answer. */
  private async open(tx: AreaTx, place: PlaceOfStep, { base: id, person: personId }: BaseOfStep, way: 'look' | 'change', holds = false): Promise<{ row: BaseRow; reader: readonly string[] }> {
    const { areaId } = place.scope
    if (!this.parts.isOn(areaId)) throw new NotKept('no_knowledge', 'Knowledge bases are switched off in this area, so nothing can be kept in one.')
    const row = await getBase(tx, id, { holds })
    const isOpen = row !== null && (mayWrite(row, place.package) || (way === 'look' && isOpenTo(row, place.package)))
    if (!isOpen) {
      throw new NotKept('base_not_open', `The package "${place.package}" may not ${way === 'look' ? 'look into' : 'write into'} a knowledge base "${id}" in this area. Whoever looks after that base allows it in the Console, on the page of the knowledge base under "Who may", at "Packages whose workflows bring documents".`)
    }
    let asker: Asker | null = null
    if (personId !== undefined) {
      const person = personId === null ? null : await personIn(tx, personId)
      asker = person?.active ? { kind: 'person', id: person.id, roles: new Set(person.roles) } : null
      const rights = asker && rightsOf(row, asker)
      if (!(way === 'look' ? rights?.search || rights?.change : rights?.change)) {
        throw new NotKept('person_not_allowed', `The person for whom this runs may not ${way === 'look' ? 'search in' : 'change documents of'} the knowledge base "${row.title}". Whoever looks after that base says who may, in the Console on the page of the knowledge base under "Who may".`)
      }
    }
    const index = this.parts.outside?.of(areaId, id)
    if (index) throw new NotKept('stands_outside', `The documents of the knowledge base "${row.title}" stand in ${index.title}, where the company keeps them, and no step changes them here.`)
    return { row, reader: asker ? readerOf(asker) : NO_READER }
  }

  /** The file of one document, as somebody by hand would hand it in. */
  private async take(areaId: string, by: FileGiver, { key, content }: KeptDocument): Promise<string> {
    const { files } = this.parts
    // a text that begins with "---" would be read as the head of a file
    const bytes = 'text' in content ? new TextEncoder().encode(content.text.startsWith('---') ? `\n${content.text}` : content.text) : null
    if (bytes !== null && (content as { text: string }).text.trim() === '') throw new NotKept('empty', `There is no text in the document "${key}", so it was not kept.`)
    const sent = 'text' in content ? { name: formOf(key) === 'markdown' ? key : `${key}.md`, type: 'text/markdown', size: bytes!.length } : { name: content.name, type: content.type, size: content.size, digest: content.digest }
    const begin = (name: string) => files.begin({ areaId, by, ...sent, name, forBase: true })
    const first = await begin(sent.name)
    // a key can have signs that no name of a file has
    const begun = first.kind === 'refused' && first.reason === 'file_name' && 'text' in content ? await begin('document.md') : first
    if (begun.kind === 'refused') throw refusedFile(key, begun)
    const { id } = begun.file
    try {
      const received = await files.receive({ areaId, id, by, from: 0, bytes: 'text' in content ? once(bytes!) : content.bytes() })
      if (received.kind === 'refused') throw refusedFile(key, received)
      return id
    } catch (error) {
      await files.drop(areaId, id, by).catch(() => {})
      throw error
    }
  }
}

/** So long the step waits for room of its own before it is tried again: others bring their documents just now. */
const PASSES: ReadonlySet<FileProblem> = new Set(['too_many_files'])
const refusedFile = (key: string, { reason, message }: { reason: FileProblem; message: string }): NotKept => new NotKept(reason, `The document "${key}" was not kept. ${message}`, PASSES.has(reason))
async function* once(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  yield bytes
}

/** What a step says of a document beside its text, as texts. A field without a value is not there. The words of a problem name the field, and never what stands in it. */
export function fieldsOfStep(value: Json): { fields: Record<string, string[]> } | { problem: string } {
  const fields: Record<string, string[]> = {}
  for (const [name, one] of Object.entries((value ?? {}) as { [name: string]: Json })) {
    const values = valuesOf(isMoney(one) ? `${one.amount} ${one.currency}` : one)
    if (values === null) return { problem: `The field "${name}" of the document has something that a search cannot compare. ${FIELD_SAID}, or a list of them.` }
    if (values.length > 0) fields[name] = values
  }
  const read = DocumentFieldsSchema.safeParse(fields)
  if (read.success) return { fields }
  const { path, message } = read.error.issues[0]!
  return { problem: `${path.length > 0 ? `The field "${String(path[0])}" of the document is not right. ` : ''}${message}` }
}
const isMoney = (value: Json): value is { amount: string; currency: string } => typeof value === 'object' && value !== null && !Array.isArray(value) && typeof value.amount === 'string' && typeof value.currency === 'string' && Object.keys(value).length === 2

export interface TellsRuns {
  store: Store
  engine: Pick<DurableEngine, 'signal'>
  log: { warn(event: string, details: Record<string, string | number>): void }
}

/** Tells every run that waits what became of its documents. The engine knows a signal by its id, so twice is once. What cannot be told now stays due. */
export async function tellSteps({ store, engine, log }: TellsRuns, areaId: string): Promise<void> {
  for (const { runId, step, result } of await store.inArea(areaId, (tx) => listStepsToTell(tx), 'bases.steps_to_tell')) {
    try {
      await engine.signal({ runId, name: baseSignal(step), signalId: `${baseSignal(step)}:${result}`, value: result })
    } catch (error) {
      // the run is over or gone, and there is nobody to tell
      if (!(error instanceof Error) || error.name !== 'UnknownRun') {
        log.warn('knowledge_signal_failed', { area: areaId, error: error instanceof Error ? error.name : 'unknown' })
        continue
      }
    }
    await store.inArea(areaId, (tx) => stepIsTold(tx, runId, step), 'bases.step_told')
  }
}
