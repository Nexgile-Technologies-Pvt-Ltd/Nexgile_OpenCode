/**
 * A knowledge base that writes its vectors into an index of its own, in a vector store of the company (KBS-7, docs/agents/company-index.md): how a
 * search finds the nearest parts there. `own-writer.ts` fills it.
 *
 * The store only says which parts are near. Everything that counts is asked here once more: in which version a document stands, who may read it,
 * whether its fields fit, and how much each part says the same as the question. So an index that is behind, or that somebody else has changed,
 * never shows a part to a person who may not see it, and an answer never depends on where it was looked for.
 *
 * The vectors are here, too. When the store is slow, away, or does not have everything yet, the search compares them here, as for every other base.
 */
import { createHash } from 'node:crypto'
import { Turns } from '../clock/index.ts'
import type { Clock, Json } from '../contracts/index.ts'
import { type AreaTx, documentsNotThere, documentsThatFit, type FieldsWhere, type NearPart, type OwnIndexRow, type PartKey, type Reader, readVectors, readyOwnIndex, type Store, vectorsOfParts } from '../store/index.ts'
import type { SearchLog } from './indexer.ts'
import { partsIn } from './own-marks.ts'
import { IndexAway, type OwnFiles, type OwnIndex, StoreProblem } from './stores/index.ts'
import { VectorProblem } from './vectors.ts'

/** What is done with an index of our own, whichever store it is in. */
export type OwnWork<T> = <Line>(own: OwnIndex<Line>, line: Line, signal: AbortSignal) => Promise<T>

/** The same, where the store keeps whole files and cuts them itself. */
export type FilesWork<T> = <Line>(own: OwnFiles<Line>, line: Line, signal: AbortSignal) => Promise<T>
interface AskedOwn {
  timeoutMs: number
  signal?: AbortSignal
  mayWrite?: true
}

/** Where a base may keep its vectors. */
export interface OwnIndexPlace {
  /** The connection of the area that says it. */
  connection: string
  /** Of the store, for sentences: "Qdrant". */
  title: string
  /** The store and its address, for a person who has to look there. */
  whose: string
  /** Another one after a change of the address. */
  place: string
  /** An administrator has said that the texts of the documents may lie there, too. */
  texts: boolean
  /** How this store lets a name be. */
  names: OwnIndex<never>['names']
  /** Rejects with an `IndexAway` or a `StoreProblem`. Without `mayWrite`, nothing is changed over there, whatever `work` asks for. */
  run<T>(around: AskedOwn, work: OwnWork<T>): Promise<T>
  /** Only of a store that keeps whole files. Then `run` has nothing to do there. */
  files?<T>(around: AskedOwn, work: FilesWork<T>): Promise<T>
}
export interface OwnIndexPlaces {
  /** Null: the vectors of this base are only here. */
  of(areaId: string, base: string): OwnIndexPlace | null
  /** All of an area, by the base. */
  all(areaId: string): ReadonlyMap<string, OwnIndexPlace>
  /** Whether an area has one. */
  isIn(areaId: string): boolean
}

export interface OwnSearchParts {
  store: Store
  clock: Clock
  places: Pick<OwnIndexPlaces, 'of'>
  /** A person holds this connection back, or the whole area: nothing leaves over it. */
  isHeld(areaId: string, connection: string): Promise<boolean>
  log: SearchLog
  /** The store gave no answer that can be used: somebody has to look after it. */
  onProblem?(areaId: string, base: string, message: string): void
  /** What of a question may go to a system outside, by the rules of the area. Null: nothing. Only an index with texts is asked with it. */
  mayLeave(areaId: string, value: Json, release?: string): Promise<Json | null>
  /** Tests: less patience. */
  withinMs?: number
}

export interface Nearest {
  base: string
  question: string
  /** The release whose run asks. */
  forRelease?: string
  shelf: string
  edition: number
  model: string
  vector: Float32Array
  most: number
  reader?: Reader
  where?: FieldsWhere
}

type What = Omit<Nearest, 'base' | 'question' | 'forRelease'>

/** Our own database answers after that. It has the vectors, too. */
const WITHIN_MS = 2_500
/** A store that gave no answer is left alone for so long, so that not every question waits for it. */
const LEFT_ALONE_MS = 30_000
/** Parts that this program compares itself, in place of the ones that the store does not have yet, or when only so many fit. */
const COMPARED_HERE = 5_000
const DOCUMENTS_HERE = 1_000
/** More than what is needed: some of them can be of a version in between, or not be there any more. And once more, when too few are left. */
const ASKED = [2, 10] as const
const READ_AT_ONCE = 1_000
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

/** Who may read a part, as it stands over there: whoever looks into that index learns neither a role nor a person from it. */
export const readerDigest = (index: string, reader: string): string => createHash('sha256').update(`${index}\n${reader}`).digest('base64url').slice(0, 22)

export class OwnIndexSearch {
  private readonly alone = new Map<string, number>()

  constructor(private readonly parts: OwnSearchParts) {}

  /** Null: this question has to be answered here. */
  async nearest(areaId: string, { base, question, forRelease, ...what }: Nearest, signal?: AbortSignal): Promise<NearPart[] | null> {
    const { store, clock, places, isHeld, log, onProblem, withinMs = WITHIN_MS } = this.parts
    const place = places.of(areaId, base)
    if (!place) return null
    const key = `${areaId} ${place.place}`
    if ((this.alone.get(key) ?? 0) > clock.now().getTime() || (await isHeld(areaId, place.connection))) return null
    const plan = await store.inArea(areaId, (tx) => this.plan(tx, base, place, what, signal), 'search.own_index')
    if (plan === null || 'near' in plan) return plan && plan.near
    // the vector says nothing to a person, and the question itself does
    const words = plan.row.texts ? await this.wordsFor(areaId, question, forRelease) : ''
    if (words === null) return null
    for (const times of ASKED) {
      const most = what.most * times
      const readers = what.reader ? what.reader.map((one) => readerDigest(plan.row.id, one)) : null
      const around = { timeoutMs: withinMs, ...(signal && { signal }) }
      let found: NearPart[]
      try {
        if (place.files) found = partsIn(await place.files(around, (own, line, ends) => own.near(line, plan.row.there!, { question: words, most, signal: ends }))).map((one) => ({ ...one, likeness: 0 }))
        else found = await place.run(around, (own, line, ends) => own.near(line, plan.row.name, { vector: longAs(what.vector, plan.row.size), ...(words !== '' && { question: words }), most, version: what.edition, readers, documents: plan.documents, signal: ends }))
      } catch (error) {
        signal?.throwIfAborted()
        if (!(error instanceof IndexAway || error instanceof StoreProblem)) throw error
        this.alone.set(key, clock.now().getTime() + LEFT_ALONE_MS)
        log.warn('own_index_away', { area: areaId, base, connection: place.connection, code: error.code, why: error.message })
        onProblem?.(areaId, base, error.message)
        return null
      }
      const near = await store.inArea(areaId, (tx) => this.held(tx, found, plan.compared, what), 'search.own_check')
      if (near !== null) return near
      // it gave all that it has for this question, and that is not enough. Nothing at all: it may be empty
      if (found.length === 0) onProblem?.(areaId, base, `${place.title} finds nothing.`)
      if (found.length < most) return null
    }
    return null
  }

  /** The question as it may leave. Null: it may not, or nobody can look at it now. */
  private async wordsFor(areaId: string, question: string, release?: string): Promise<string | null> {
    try {
      const may = await this.parts.mayLeave(areaId, question, release)
      return typeof may === 'string' ? may : null
    } catch (error) {
      if (error instanceof VectorProblem) return null
      throw error
    }
  }

  /** What the store is asked, or what was found without it. Null: nothing of this base is there, or too little of it. */
  private async plan(tx: AreaTx, base: string, { place, texts, files }: OwnIndexPlace, { shelf, edition, model, vector, most, reader = null, where = [] }: What, signal?: AbortSignal): Promise<{ near: NearPart[] } | { row: OwnIndexRow; documents: string[] | null; compared: NearPart[] } | null> {
    const row = await readyOwnIndex(tx, { base, shelf, place, model, texts })
    if (!row) return null
    let documents: string[] | null = null
    // the store knows nothing of the fields of a document, so it hears which ones fit. One that keeps whole files knows nothing of readers either, and hears nothing
    if (where.length > 0 || (files !== undefined && reader !== null)) {
      const fits = await documentsThatFit(tx, { shelf, edition, reader, where }, DOCUMENTS_HERE + 1)
      if (fits.length <= DOCUMENTS_HERE) {
        const isAll = where.length === 0 && (await documentsThatFit(tx, { shelf, edition }, fits.length + 1)).length === fits.length
        if (!isAll && sum(fits) <= COMPARED_HERE) return { near: await compared(tx, fits.map(({ id }) => id), model, vector, most, signal) }
        documents = fits.map(({ id }) => id)
      }
    }
    if (edition <= row.wholeTo) return { row, documents, compared: [] }
    const missing = await documentsNotThere(tx, row, edition, DOCUMENTS_HERE + 1)
    if (missing.length > DOCUMENTS_HERE || sum(missing) > COMPARED_HERE) return null
    const may = new Set((await documentsThatFit(tx, { shelf, edition, reader, where, among: missing.map(({ id }) => id) }, missing.length + 1)).map(({ id }) => id))
    return { row, documents, compared: await compared(tx, missing.flatMap(({ id }) => (may.has(id) ? [id] : [])), model, vector, most, signal) }
  }

  /** What is left of it by our own database, with the likeness of our own vectors. Null: there can be others that are nearer. */
  private async held(tx: AreaTx, found: readonly NearPart[], comparedHere: readonly NearPart[], { shelf, edition, model, vector, most, reader = null, where = [] }: What): Promise<NearPart[] | null> {
    // somebody else can have put something into it
    const ours = found.filter(({ document, number }) => UUID.test(document) && Number.isInteger(number) && number > 0 && number < 2 ** 31)
    const ids = [...new Set(ours.map(({ document }) => document))]
    const may = new Set((await documentsThatFit(tx, { shelf, edition, reader, where, among: ids }, ids.length + 1)).map(({ id }) => id))
    const known = new Set(comparedHere.map(keyOf))
    const right = [...new Map(ours.map((one) => [keyOf(one), one])).values()].filter((one) => may.has(one.document) && !known.has(keyOf(one)))
    const near = [...comparedHere, ...(await vectorsOfParts(tx, right, model)).map(({ document, number, embedding }) => ({ document, number, likeness: product(embedding, vector) }))]
    if (near.length < most && near.length < sum(await documentsThatFit(tx, { shelf, edition, reader, where }, most))) return null
    return near.sort(nearer).slice(0, most)
  }
}

const sum = (documents: ReadonlyArray<{ parts: number }>): number => documents.reduce((so, { parts }) => so + parts, 0)
const keyOf = ({ document, number }: PartKey): string => `${document}#${number}`
const nearer = (a: NearPart, b: NearPart): number => b.likeness - a.likeness || (a.document < b.document ? -1 : a.document > b.document ? 1 : a.number - b.number)

/** Vectors of the shelf can have zeros behind them, and then all of them have, the one of the question too. */
export function longAs(vector: Float32Array, size: number): Float32Array {
  if (vector.length >= size) return vector
  const longer = new Float32Array(size)
  longer.set(vector)
  return longer
}

function product(one: Float32Array, other: Float32Array): number {
  let so = 0
  for (let i = 0; i < Math.min(one.length, other.length); i++) so += one[i]! * other[i]!
  return so
}

/** The nearest parts of these few documents, each compared. */
async function compared(tx: AreaTx, documents: readonly string[], model: string, vector: Float32Array, most: number, signal?: AbortSignal): Promise<NearPart[]> {
  if (documents.length === 0) return []
  const turns = new Turns(signal)
  let best: NearPart[] = []
  let after: PartKey | null = null
  for (;;) {
    const rows: Array<PartKey & { embedding: Float32Array }> = await readVectors(tx, documents, model, after, READ_AT_ONCE)
    for (const { document, number, embedding } of rows) best.push({ document, number, likeness: product(embedding, vector) })
    best = best.sort(nearer).slice(0, most)
    if (rows.length < READ_AT_ONCE) return best
    after = rows.at(-1)!
    if (turns.isOver) await turns.rest()
  }
}
