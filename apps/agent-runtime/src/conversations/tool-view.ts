/**
 * What a tool of an agent has read or done for an answer, for the person of the conversation (CHT-3). What an agent reads with the access of
 * the company is not for everybody who talks with it: they see what it asked and which documents it was given, and the data itself only where
 * they see it in the run too (../runs/may-see.ts).
 */
import { CALCULATED } from '@nexgile/agent-runtime/calculations'
import type { UsedInTalk } from '@nexgile/agent-runtime/conversations'
import type { Json } from '@nexgile/agent-runtime/contracts'
import { OWN_DOCUMENTS } from '@nexgile/agent-runtime/connectors'
import { getAttempt, getObservations, getRunFacts, type Kept, placesOfReceipts } from '@nexgile/agent-runtime/store'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import type { Caller } from '../http/caller.ts'
import { Time } from '../http/fields.ts'
import { MOST_BYTES } from '../inbox/data-behind.ts'
import { Fields, readable } from '../inbox/fields.ts'
import { maySeeValues } from '../runs/may-see.ts'
import { maySeeValuesOf } from '../runs/others-data.ts'
import { packageOf } from '../runs/packages.ts'
import type { Runtime } from '../runtime.ts'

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
   * - `too_large`: it is more than a page can show
   * - `none`: the system has not said anything, or nobody knows it
   */
  values: z.enum(['shown', 'no_right', 'deleted', 'too_large', 'none']),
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
})
type ToolView = z.input<typeof ToolView>

type Data = { values: ToolView['values']; data: Json }
const NOTHING: Data = { values: 'none', data: null }

/** Null: the record does not have it any more. */
export async function toolView(runtime: Runtime, area: string, caller: Caller, used: UsedInTalk): Promise<ToolView | null> {
  const facts = await runtime.store.inArea(area, (tx) => getRunFacts(tx, used.runId), 'conversations.tool')
  if (!facts) return null
  const pack = await packageOf(runtime, area, facts.release.digest)
  const found = used.tool.kind === 'read' ? await readView(runtime, area, used, caller, isOfPackage(pack, used.tool.id)) : used.tool.kind === 'code' ? await codeView(runtime, area, used, caller) : await actionView(runtime, area, used, maySeeValues(caller, area))
  if (!found) return null
  const title = used.tool.kind === 'code' ? CALCULATED : ((used.tool.kind === 'read' ? pack?.reads : pack?.actions)?.[used.tool.id]?.title ?? used.tool.id)
  const { question, data, documents, ...rest } = found
  // the signs of what the area hides stay signs, but for the words of the person themselves
  const [asked, said] = [await inTexts(question, used.read), await inTexts(data, used.read)]
  const shown = await Promise.all(documents.map(async (one) => ({ ...one, texts: await Promise.all(one.texts.map(async ({ place, text }) => ({ place: await used.read(place), text: await used.read(text) }))) })))
  return { id: used.id, tool: used.tool, title, documents: shown, ...rest, ...readable(pack, { source: used.tool, question: asked, data: said }) }
}

type Found = Omit<ToolView, 'id' | 'tool' | 'title' | 'questionFields' | 'fields'> & { question: Json; data: Json }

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

/** `isOpen`: whoever talks with the agent may read its documents. */
async function readView(runtime: Runtime, area: string, { runId, id }: UsedInTalk, caller: Caller, isOpen: boolean): Promise<Found | null> {
  const { store, record } = runtime
  const { row, place } = await store.inArea(area, async (tx) => ({ row: (await getObservations(tx, runId, [id]))[0], place: (await placesOfReceipts(tx, runId, [id]))[0] }), 'conversations.tool')
  if (!row) return null
  const [done] = place ? await record.withNumbers({ areaId: area, runId: place.runId, numbers: [place.done], size: { ofOne: MOST_BYTES, ofAll: MOST_BYTES } }) : []
  const event = done?.event.type === 'action.done' ? done.event : null
  const isSeen = event !== null && (await maySeeValuesOf(runtime, area, place!.runId, { event, number: place!.done }, caller))
  const { values, data }: Data = !event ? NOTHING : done!.personalDataDeleted ? { values: 'deleted', data: null } : !isSeen ? { values: 'no_right', data: null } : done!.leftOutBytes !== undefined ? { values: 'too_large', data: null } : { values: 'shown', data: event.output }
  return {
    at: row.at, values, data, question: values === 'deleted' ? null : row.input,
    documents: event && 'documents' in event && values !== 'deleted' ? event.documents.filter(({ why }) => why === null || isSeen).map(({ title, address, version, changedAt, why }) => ({ title, address, version, changedAt, isUsed: why === null, texts: why === null && done!.leftOutBytes === undefined && (isSeen || isOpen) ? textsOf(event.output, address) : [] })) : [],
  }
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
  const values = ended.personalDataDeleted ? 'deleted' : !isSeen ? 'no_right' : ended.leftOutBytes !== undefined || asked.leftOutBytes !== undefined ? 'too_large' : 'shown'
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
