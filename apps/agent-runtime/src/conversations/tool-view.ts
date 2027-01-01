/**
 * What a tool of an agent has read or done for an answer, for the person of the conversation (CHT-3). What an agent reads with the access of
 * the company is not for everybody who talks with it: they see what it asked and which documents it was given, and the data itself only where
 * they see it in the run too (../runs/may-see.ts).
 */
import { namedWay } from '@nexgile/agent-ontology/questions'
import { CALCULATED } from '@nexgile/agent-runtime/calculations'
import type { UsedInTalk } from '@nexgile/agent-runtime/conversations'
import type { Json, RunEvent } from '@nexgile/agent-runtime/contracts'
import { OWN_DOCUMENTS } from '@nexgile/agent-runtime/connectors'
import { allTexts, sourcesAsked } from '@nexgile/agent-runtime/record'
import { getAttempt, getObservations, getRunFacts, type Kept, namesOfIds, placesOfQueries, placesOfReceipts, type ReceiptPlace } from '@nexgile/agent-runtime/store'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { AskedSource, NamedWayStep, PutTogetherStep } from '@nexgile/agent-spec/studio-link'
import { z } from 'zod'
import type { Caller } from '../http/caller.ts'
import { Time } from '../http/fields.ts'
import { MOST_BYTES } from '../inbox/data-behind.ts'
import { Fields, readable } from '../inbox/fields.ts'
import { maySeeValues } from '../runs/may-see.ts'
import { asksTables, maySeeValuesOf } from '../runs/others-data.ts'
import { packageOf } from '../runs/packages.ts'
import { whyWithout } from '../runs/without-values.ts'
import type { Runtime } from '../runtime.ts'

/** A part of the package. */
const Named = z.object({ id: z.string(), title: z.string() })

export const ToolView = z.object({
  id: z.string(),
  tool: z.object({ kind: z.enum(['read', 'action', 'code']), id: z.string() }),
  title: z.string(),
  at: Time,
  /**
   * Whether `data` is here.
   *
   * - `no_right`: the caller may not see what the system said. Whoever looks after the area can
   * - `deleted`: nobody keeps it any more
   * - `left`: the terms of its system do not allow to keep it, so it left after the answer was written
   * - `too_large`: it is more than a page can show
   * - `none`: the system has not said anything, or nobody knows it
   */
  values: z.enum(['shown', 'no_right', 'deleted', 'left', 'too_large', 'none']),
  /** What the system was asked, what the action was done with, or the program that the agent has written: null for who may not see that. */
  question: z.unknown(),
  questionFields: Fields,
  data: z.unknown(),
  fields: Fields,
  /**
   * Of a search in documents: what it found. `isUsed`: the agent was given its text. Whoever may not see `data` gets only these. `texts`: what the agent was
   * given of it. It is there for whoever sees `data`, and for everybody when the document belongs to the package, which is made to tell people of it.
   */
  documents: z.array(z.object({
    title: z.string(), address: z.string(), version: z.string(), changedAt: z.string().nullable(), isUsed: z.boolean(),
    texts: z.array(z.object({ /** Where in the document: `Returns > Exceptions`. Empty: nobody knows it. */ place: z.string(), text: z.string() })),
  })),
  /** Of a question about tables, whose lines stand in `data`: how the database was asked. Null for anything else, and for who may not see `data`. */
  query: z.object({
    /** What a package calls the kind of database: `postgresql`, `snowflake`. */
    system: z.string(),
    /** What ran. A program has written it out of the query of the model, with a sign such as `$1` in the place of each value. */
    sql: z.string(),
    /** In the order of the signs. What the area hides stands here as a sign, and the address of the person as "person.email". */
    values: z.array(z.string()),
    tables: z.array(Named),
    /** The numbers with one meaning that it uses, as the package that asked says it: in words, how each is worked out, and which rows count. */
    numbers: z.array(Named.extend({ about: z.string().nullable(), formula: z.string().nullable(), where: z.string().nullable() })),
    /** The example of a right answer that it follows. */
    example: Named.optional(),
    /** Those of the tables of which the person may see only some rows. Not there: every row of each of them. */
    partly: z.array(Named).optional(),
    /** Whose rows it read. */
    person: z.object({ id: z.string(), name: z.string() }),
    /** The day that was "today" in it. */
    today: z.string(),
    /** From the question to its last line. Null: nobody has written it down. */
    ms: z.int().nullable(),
    /** What the database has read for it, and what it said before that it would read. Null: it does not say that. */
    readBytes: z.number().nullable(),
    statedBytes: z.number().nullable(),
    /** What the agent was told beside the lines, in English, such as that the database is a copy which can be some minutes behind. */
    notes: z.array(z.string()),
    /** Of a question to documents: its steps in one short line, what each of them did, and how many documents were looked at. Not there: it is SQL. */
    brief: z.string().optional(),
    way: z.array(NamedWayStep).optional(),
    documents: z.int().optional(),
    /** Of a question over several sources: each of them. `sql` and `values` above then hold those of all of them, one after the other. Not there: one source was asked. */
    sources: z.array(AskedSource).optional(),
    together: PutTogetherStep.nullable().optional(),
    /** What it may read, and how many lines an answer has at the most. `bytes` is null for a database that does not say it before. */
    most: z.object({ rows: z.int(), bytes: z.number().nullable() }),
  }).nullable(),
})
type ToolView = z.input<typeof ToolView>

type Data = { values: ToolView['values']; data: Json }
const NOTHING: Data = { values: 'none', data: null }

/** Null: the record does not have it any more. */
export async function toolView(runtime: Runtime, area: string, caller: Caller, used: UsedInTalk): Promise<ToolView | null> {
  const facts = await runtime.store.inArea(area, (tx) => getRunFacts(tx, used.runId), 'conversations.tool')
  if (!facts) return null
  const pack = await packageOf(runtime, area, facts.release.digest)
  const found = used.tool.kind === 'read' ? await readView(runtime, area, used, caller, pack) : used.tool.kind === 'code' ? await codeView(runtime, area, used, caller) : await actionView(runtime, area, used, maySeeValues(caller, area))
  if (!found) return null
  const title = used.tool.kind === 'code' ? CALCULATED : ((used.tool.kind === 'read' ? pack?.reads : pack?.actions)?.[used.tool.id]?.title ?? used.tool.id)
  const { question, data, documents, query = null, ...rest } = found
  const readAll = (values: readonly string[]): Promise<string[]> => Promise.all(values.map((value) => used.read(value)))
  // the signs of what the area hides stay signs, but for the words of the person themselves
  const [asked, said] = [await inTexts(question, used.read), await inTexts(data, used.read)]
  const shown = await Promise.all(documents.map(async (one) => ({ ...one, texts: await Promise.all(one.texts.map(async ({ place, text }) => ({ place: await used.read(place), text: await used.read(text) }))) })))
  const told = query && { ...query, values: await readAll(query.values), ...(query.sources && { sources: await Promise.all(query.sources.map(async (one) => ({ ...one, values: one.values && (await readAll(one.values)) }))) }) }
  return { id: used.id, tool: used.tool, title, documents: shown, query: told, ...rest, ...readable(pack, { source: used.tool, question: asked, data: said }) }
}

type Found = Omit<ToolView, 'id' | 'tool' | 'title' | 'questionFields' | 'fields' | 'query'> & { question: Json; data: Json; query?: ToolView['query'] }

/** The documents that a read searches in are a part of the package. */
function isOfPackage(pack: AgentPackage | null, read: string): boolean {
  const name = pack && Object.hasOwn(pack.reads, read) ? pack.reads[read]!.connection : undefined
  const connections = pack?.connections?.connections ?? {}
  return name !== undefined && Object.hasOwn(connections, name) && connections[name]!.kind === OWN_DOCUMENTS
}

/** The parts of one document in the answer of a search. A package can take them as texts with their address in the second line. */
function textsOf(output: Json, address: string): Array<{ place: string; text: string }> {
  if (!Array.isArray(output)) return []
  return output.flatMap((one) => {
    if (typeof one === 'string') return one.split('\n', 2)[1]?.split(', ').includes(address) ? [{ place: '', text: one }] : []
    if (typeof one !== 'object' || one === null || Array.isArray(one) || typeof one['text'] !== 'string' || one['is_read'] === false) return []
    const isThis = one['address'] === address || (Array.isArray(one['also_at']) && one['also_at'].includes(address))
    return isThis ? [{ place: typeof one['place'] === 'string' ? one['place'] : '', text: one['text'] }] : []
  })
}

async function readView(runtime: Runtime, area: string, { runId, id, tool }: UsedInTalk, caller: Caller, pack: AgentPackage | null): Promise<Found | null> {
  // whoever talks with the agent may read its documents
  const isOpen = isOfPackage(pack, tool.id)
  const { store, record } = runtime
  const { row, place } = await store.inArea(area, async (tx) => ({ row: (await getObservations(tx, runId, [id]))[0], place: (await placesOfReceipts(tx, runId, [id]))[0] }), 'conversations.tool')
  if (!row) return null
  const [done] = place ? await record.withNumbers({ areaId: area, runId: place.runId, numbers: [place.done], size: { ofOne: MOST_BYTES, ofAll: MOST_BYTES } }) : []
  const event = done?.event.type === 'action.done' ? done.event : null
  const isSeen = event !== null && (await maySeeValuesOf(runtime, area, place!.runId, { event, number: place!.done }, caller))
  const { values, data }: Data = !event ? NOTHING : done!.personalDataDeleted ? { values: await whyWithout(runtime, area, place!.runId, place!.done), data: null } : !isSeen ? { values: 'no_right', data: null } : done!.leftOutBytes !== undefined ? { values: 'too_large', data: null } : { values: 'shown', data: event.output }
  return {
    at: row.at, values, data, question: values === 'deleted' || values === 'left' ? null : row.input,
    query: event && values === 'shown' && asksTables(pack, tool.id) ? await queryView(runtime, area, place!, event, pack) : null,
    documents: event && 'documents' in event && values !== 'deleted' && values !== 'left' ? event.documents.filter(({ why }) => why === null || isSeen).map(({ title, address, version, changedAt, why }) => ({ title, address, version, changedAt, isUsed: why === null, texts: why === null && done!.leftOutBytes === undefined && (isSeen || isOpen) ? textsOf(event.output, address) : [] })) : [],
  }
}

/** How a database was asked for this answer. */
async function queryView({ store, record }: Runtime, area: string, place: ReceiptPlace, done: Extract<RunEvent, { type: 'action.done' }>, pack: AgentPackage | null): Promise<ToolView['query']> {
  const numbersOf = await store.inArea(area, (tx) => placesOfQueries(tx, place), 'conversations.tool')
  if (numbersOf.length === 0) return null
  const views = await record.withNumbers({ areaId: area, runId: place.runId, numbers: numbersOf, size: { ofOne: MOST_BYTES, ofAll: MOST_BYTES } })
  if (views.some((one) => one.personalDataDeleted || one.leftOutBytes !== undefined)) return null
  const queries = views.flatMap(({ event }) => (event.type === 'database.asked' ? [event] : []))
  const last = queries.at(-1)
  if (!last) return null
  const { system, numbers, person, today, limits, example, brief, way } = last
  const together = views.map(({ event }) => event).findLast((event) => event.type === 'database.put_together') ?? null
  const sources = last.part === undefined ? null : sourcesAsked(pack, queries, together)
  const { sql, values } = sources ? allTexts(sources) : last
  // of several sources: what each of them names, once
  const tables = [...new Set(queries.flatMap((one) => one.tables))]
  const partly = queries.some((one) => one.partly) ? [...new Set(queries.flatMap((one) => one.partly ?? []))] : undefined
  const { people } = await store.inArea(area, (tx) => namesOfIds(tx, { people: [person] }), 'conversations.tool')
  const used = 'used' in done ? done.used : null
  const named = (ids: readonly string[], all: Record<string, { title: string }> = {}) => ids.map((id) => ({ id, title: Object.hasOwn(all, id) ? all[id]!.title : id }))
  return {
    system, sql, values, tables: named(tables, pack?.objects), numbers: named(numbers, pack?.numbers).map((one) => ({ ...one, ...meaningOf(pack, one.id) })), ...(example !== undefined && { example: named([example], pack?.examples)[0]! }), ...(partly && { partly: named(partly, pack?.objects) }), person: { id: person, name: people[person] ?? person }, today,
    ms: used?.ms ?? null, readBytes: used?.readBytes ?? null, statedBytes: used?.statedBytes ?? null, notes: 'notes' in done ? done.notes : [], most: limits,
    ...(brief !== undefined && { brief }), ...(way && { way: namedWay(way, pack?.objects ?? {}, values) }), ...(used && 'documents' in used && used.documents !== undefined && { documents: used.documents }),
    ...(sources && { sources, together: together?.together ?? null }),
  }
}

function meaningOf(pack: AgentPackage | null, id: string) {
  const number = pack && Object.hasOwn(pack.numbers, id) ? pack.numbers[id]! : null
  return { about: number?.description ?? null, formula: number?.formula ?? null, where: number?.where ?? null }
}

/** A program and what it printed can both hold what was read before, so whoever may not see that sees neither. */
async function codeView({ store, record, ...runtime }: Runtime, area: string, { runId, id }: UsedInTalk, caller: Caller): Promise<Found | null> {
  const { row, place } = await store.inArea(area, async (tx) => ({ row: (await getObservations(tx, runId, [id]))[0], place: (await placesOfReceipts(tx, runId, [id]))[0] }), 'conversations.tool')
  if (!row || !place) return null
  const views = await record.withNumbers({ areaId: area, runId: place.runId, numbers: [place.asked, place.done].filter((number) => number !== null), size: { ofOne: MOST_BYTES, ofAll: MOST_BYTES } })
  const asked = views.find(({ event }) => event.type === 'code.asked')
  const ended = views.find(({ event }) => event.type === 'code.ended')
  if (asked?.event.type !== 'code.asked' || ended?.event.type !== 'code.ended') return { at: row.at, ...NOTHING, question: null, documents: [] }
  const { event } = ended
  const isSeen = await maySeeValuesOf({ store, record, ...runtime }, area, place.runId, { event, number: place.done }, caller)
  const values = ended.personalDataDeleted ? await whyWithout({ store }, area, place.runId, place.done) : !isSeen ? 'no_right' : ended.leftOutBytes !== undefined || asked.leftOutBytes !== undefined ? 'too_large' : 'shown'
  if (values !== 'shown') return { at: row.at, values, data: null, question: null, documents: [] }
  const { output, errors, files } = event
  return { at: row.at, values, question: { program: asked.event.program }, data: { printed: output, ...(errors !== '' && { errors }), files: files.map(({ name }) => name) }, documents: [] }
}

async function actionView({ store }: Runtime, area: string, { id }: UsedInTalk, isAllowed: boolean): Promise<Found | null> {
  const row = await store.inArea(area, (tx) => getAttempt(tx, id), 'conversations.tool')
  if (!row) return null
  const load = async (kept: Kept | undefined): Promise<Json> => (kept ? await store.load(area, kept) : null)
  const said: Data = !row.output ? NOTHING : !isAllowed ? { values: 'no_right', data: null } : { values: 'shown', data: await load(row.output) }
  return { at: row.claimedAt, ...said, question: isAllowed ? await load(row.input) : null, documents: [] }
}

async function inTexts(node: Json, read: (text: string) => Promise<string>): Promise<Json> {
  if (typeof node === 'string') return read(node)
  if (Array.isArray(node)) return Promise.all(node.map((item) => inTexts(item, read)))
  if (typeof node !== 'object' || node === null) return node
  return Object.fromEntries(await Promise.all(Object.entries(node).map(async ([key, item]) => [key, await inTexts(item, read)] as const)))
}
