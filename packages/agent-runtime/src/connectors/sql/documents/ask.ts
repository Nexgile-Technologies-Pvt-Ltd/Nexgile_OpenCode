/**
 * A question of a model on its way to MongoDB (KNW-6). `writePipeline` of `agent-ontology` has put it together, and it knows nothing of the driver: here its values get
 * the forms that the database keeps them in. A text of a question stands in it as a value and is never read as a field, a step or an operator.
 *
 * Before it runs, the database says how it would find the documents. Without an index these are all of them, and then their number is known without a look at one. With an
 * index they are counted, and the count stops at the limit. So a question that would go through too much is not asked.
 */
import { beginningsOf, Beside, onlyAsks, type Part, type Stage } from '@nexgile/agent-ontology/questions'
import { type AggregateOptions, BSONRegExp, type Db, Decimal128, type Document, Double, MongoServerError, ObjectId, UUID } from 'mongodb'
import type { PipelineQuestion, PipelineRequest, RawAnswer } from '../driver.ts'
import { SqlFailure } from '../failure.ts'
import { Rows } from '../guard.ts'
import { labelText, tooManyBytes } from '../warehouse/asked.ts'
import { AS_KEPT, codeOf, docFrom } from './bson.ts'
import { cellOf } from './value.ts'

const valueOf = ({ kind, text }: Beside): unknown => {
  switch (kind) {
    case 'number': return Decimal128.fromString(text)
    case 'about': return new Double(Number(text))
    case 'moment': return new Date(text)
    case 'id': return ObjectId.createFromHexString(text)
    case 'uuid': return new UUID(text)
    case 'begins': return beginningsOf(text).map((pattern) => new BSONRegExp(pattern))
    default: return text
  }
}
const bsonOf = (part: Part): unknown => {
  if (part instanceof Beside) return valueOf(part)
  if (Array.isArray(part)) return part.map(bsonOf)
  return typeof part === 'object' && part !== null ? Object.fromEntries(Object.entries(part).map(([name, inside]) => [name, bsonOf(inside)])) : part
}
export const pipelineFrom = (stages: readonly Stage[]): Document[] => stages.map((stage) => bsonOf(stage) as Document)

/** Letters count, whatever order the collection has for its texts. The map says itself where they do not. */
const EACH_LETTER = { locale: 'simple' } as const
/** The count must not take the time of the question. */
const COUNT_MS = 1_500
/** Where nobody knows how large a document is. */
const USUAL_DOCUMENT = 1_000

interface Looked {
  documents: number
  bytes: number
}
/** Every call stops when nobody waits any more. The types of the driver leave the signal out of some calls. */
type Asked = AggregateOptions & { signal: AbortSignal }

interface Size {
  documents: number
  /** Of one of them, on average. */
  bytes: number
}

/** The database answers a question about a collection that is not there with nothing, so somebody has to ask. */
const NO_SUCH_COLLECTION = 26

/** Null for a view, which has no size, and for an account that may not ask for it. */
async function sizeOf(db: Db, collection: string, options: Asked): Promise<Size | null> {
  try {
    // one line for each machine over which the collection is spread
    const parts = await db.collection(collection).aggregate<{ count: number; size: number }>([{ $collStats: { storageStats: {} } }, { $project: { count: '$storageStats.count', size: '$storageStats.size' } }], options).toArray()
    const [documents, bytes] = [parts.reduce((sum, { count }) => sum + Number(count), 0), parts.reduce((sum, { size }) => sum + Number(size), 0)]
    return { documents, bytes: documents === 0 ? 0 : bytes / documents }
  } catch (error) {
    if (!(error instanceof MongoServerError) || codeOf(error) === NO_SUCH_COLLECTION) throw error
    const isThere = await db.listCollections({ name: collection }, { nameOnly: true, authorizedCollections: true, signal: options.signal } as object).hasNext().catch((why: unknown) => { if (why instanceof MongoServerError) return true; throw why })
    if (!isThere) throw new SqlFailure('refused', 'no_table', `The database has no collection "${collection}" any more, or the account of the connection may not see it.`)
    return null
  }
}

const goesThroughAll = (plan: unknown): boolean => typeof plan === 'object' && plan !== null && ((plan as { stage?: unknown }).stage === 'COLLSCAN' || Object.entries(plan).some(([name, inside]) => name !== 'rejectedPlans' && goesThroughAll(inside)))

/** The database stops after so many documents. Null: something before the limit needs more of them than it lets through. */
function endsAfter(stages: readonly Stage[]): number | null {
  const at = stages.findIndex((stage) => '$limit' in stage)
  return at >= 0 && stages.slice(0, at).every((stage) => '$project' in stage || '$set' in stage) ? Number(stages[at]!.$limit) : null
}

/** What the question would look at. Null: nobody can say it, and then only the limit of time holds. */
async function lookedAt(db: Db, { collection, stages, first, others }: PipelineQuestion, mostBytes: number, options: Asked, leftMs: () => number): Promise<Looked | null> {
  const [own, ...beside] = await Promise.all([collection, ...others].map((name) => sizeOf(db, name, options)))
  if (!own) return null
  const filter = first ? (bsonOf(first) as Document) : {}
  let documents = Math.min(own.documents, endsAfter(stages) ?? own.documents)
  if (first && documents > 0) {
    const explained = await db.command({ explain: { find: collection, filter, collation: EACH_LETTER }, verbosity: 'queryPlanner' }, options)
    if (!goesThroughAll(explained.queryPlanner)) {
      const most = Math.floor(mostBytes / Math.max(own.bytes, 1)) + 1
      const counted = await db.command({ count: collection, query: filter, collation: EACH_LETTER, limit: most, maxTimeMS: Math.max(1, Math.min(COUNT_MS, Math.floor(leftMs() / 2))) }, options).then(({ n }) => Number(n), (error: unknown) => { if (error instanceof MongoServerError) return null; throw error })
      if (counted === null) return null
      documents = counted
    }
  }
  // of another collection as many as there are rows to look for, and never more than it has
  const more = beside.reduce((sum, size) => sum + (size ? Math.min(size.documents, documents) * size.bytes : documents * USUAL_DOCUMENT), 0)
  return { documents, bytes: Math.round(documents * own.bytes + more) }
}

/** For these the server would need more memory than it gives to one step. */
const NO_ROOM: ReadonlySet<unknown> = new Set([146, 292, 4568, 10_334, 16_819, 16_945, 17_419])
/** A collection that is spread over several machines, in a version that does not look into such a one. */
const IS_SPREAD: ReadonlySet<unknown> = new Set([28_769, 51_069])

/** The room that it has for a number, and nothing says that there was more. */
const MOST_DIGITS = 34
/**
 * Below this, 34 digits are at least twelve behind the point, which is all that two amounts of up to six make together. The digits behind those come from floating numbers: of 0.01 it makes
 * `0.0100000000000000`, and a sum of prices that somebody keeps so fills all 34 with zeros.
 */
const LARGE = 1e22
const mayBeRounded = (value: unknown): boolean => value instanceof Decimal128 && Math.abs(Number(value.toString())) >= LARGE &&value.toString().replace(/E.*$/, '').replace(/^[-0.]*/, '').replace('.', '').length >= MOST_DIGITS

export async function askMongo(db: Db, { question, limit, label, timeoutMs, mostBytes, into }: PipelineRequest, signal: AbortSignal): Promise<Omit<RawAnswer, 'behindSeconds'>> {
  const begin = performance.now()
  const leftMs = () => Math.max(1, Math.ceil(begin + timeoutMs - performance.now()))
  // it was looked at when it was made. Here it is about what leaves
  onlyAsks(question.stages, question.others)
  const looked = await lookedAt(db, question, mostBytes, { signal }, leftMs)
  if (looked && looked.bytes > mostBytes) throw tooManyBytes('MongoDB', looked.bytes, mostBytes)
  const rows = new Rows(limit, into)
  const cursor = db.collection(question.collection).aggregate(pipelineFrom(question.stages), { ...AS_KEPT, collation: EACH_LETTER, allowDiskUse: false, maxTimeMS: leftMs(), signal, ...(label && { comment: labelText(label) }) } as AggregateOptions)
  try {
    for await (const document of cursor) {
      if (question.counted.some((name) => mayBeRounded(document[name]))) throw new SqlFailure('refused', 'bad_query', 'A number of this question can have more digits than the 34 that MongoDB keeps, so there is no number in place of a wrong one. Ask for a shorter time, or for the numbers that it is made of.')
      const cells = docFrom(document)
      if (!rows.add(question.names.map((name) => cellOf(cells.get(name)).text))) break
      if (rows.room) await rows.room
    }
  } catch (error) {
    if (error instanceof MongoServerError && NO_ROOM.has(codeOf(error))) throw new SqlFailure('refused', 'too_much', 'The database needs more memory for this question than it gives to one.')
    if (error instanceof MongoServerError && IS_SPREAD.has(codeOf(error))) throw new SqlFailure('refused', 'bad_query', 'One of the collections is spread over several machines, and this version of MongoDB does not look into it from another one. From 5.1 on it does.')
    throw error
  } finally {
    await cursor.close().catch(() => {})
  }
  return {
    columns: question.names.map((name) => ({ name, kind: 'text' as const })), ...rows.answer,
    used: { statedBytes: looked?.bytes ?? null, readBytes: null, ms: Math.round(performance.now() - begin), ...(looked && { documents: looked.documents }) },
  }
}
