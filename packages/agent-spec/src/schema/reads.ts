/** `ontology/reads/<id>.yaml`: one way to read from a business system. It changes nothing there. */
import { z } from 'zod'
import { type ActionCall, type ReadCall, ReadCallSchema } from './calls.ts'
import { DataSchemaSchema, ObjectDataSchema } from './data.ts'
import { entryFields, entryHead } from './entry.ts'
import type { BusinessObject } from './objects.ts'
import { questionShapeProblems } from './question-read.ts'
import { IdSchema } from './text.ts'
import { leadingPart, type MapThing, sourceOfPart } from './things.ts'

/** What the parts of documents are for that a read gives. */
export const DOCUMENT_USES = ['explain', 'decide'] as const
export type DocumentUse = (typeof DOCUMENT_USES)[number]

/** Whether the system says of such an answer that there is more than it holds. A search gives the best parts, so there always is. */
const canBeCut = (call: ReadCall): boolean => 'columns' in call || 'files_in' in call || (('query' in call || 'action' in call || 'git' in call) && 'limit' in call && call.limit !== undefined)

export const ReadSchema = z
  .strictObject({
    ...entryHead,
    object: IdSchema.describe('The business object that it gives. Left out when it gives something else, such as parts of documents.').optional(),
    connection: IdSchema.describe('A name in connections.yaml.'),
    call: ReadCallSchema.describe('How the system is read.'),
    use: z
      .enum(DOCUMENT_USES)
      .describe('Only for "search". "explain": every document that the person may read, for an answer that a person reads. "decide": only pages that their owner has approved, in exactly this version. "explain" when nothing is written.')
      .optional(),
    needs_all: z
      .literal(true)
      .describe('Yes, only the whole list is right here, as for a sum or for "is it there already?". When there is more than the "limit" lets through, the read is refused, and nothing goes on with a part of it. Without it the answer is the first part, and the record says so.')
      .optional(),
    input: ObjectDataSchema.describe('What the read needs, such as the number of the invoice.'),
    output: DataSchemaSchema.describe('What it gives. Fields that are not named here are left out.'),
    ...entryFields,
  })
  .superRefine((value, ctx) => {
    if ('question' in value.call) {
      if (value.object !== undefined) ctx.addIssue({ code: 'custom', message: 'A question goes over several objects, and they stand in "question". Take "object" out.', path: ['object'] })
      for (const { path, message } of questionShapeProblems(value)) ctx.addIssue({ code: 'custom', message, path })
    }
    if ('question' in value.call || 'search' in value.call) value.call.across?.forEach((name, index) => { if (name === value.connection) ctx.addIssue({ code: 'custom', message: `"${name}" is the connection of this read already. Here stand the others.`, path: ['call', 'across', index] }) })
    if (('facts' in value.call || 'ask_facts' in value.call) && value.output.type !== 'array') ctx.addIssue({ code: 'custom', message: 'A read of facts gives a list: the facts, one after the other.', path: ['output', 'type'] })
    if ('page' in value.call && value.output.type !== 'array') ctx.addIssue({ code: 'custom', message: 'A page gives a list: its parts, one after the other.', path: ['output', 'type'] })
    if ('ask_web' in value.call && value.output.type !== 'object') ctx.addIssue({ code: 'custom', message: 'A question to the web gives one answer: an object with "answer" and "sources".', path: ['output', 'type'] })
    if ('browse' in value.call && value.output.type !== 'object') ctx.addIssue({ code: 'custom', message: 'A browser gives one page: an object with "title", "address", "text" and "controls".', path: ['output', 'type'] })
    if (value.needs_all && !canBeCut(value.call)) ctx.addIssue({ code: 'custom', message: 'Only a list with a "limit" can say that it needs all: rows of a table or of a query, entries of a ready connection or of a Git server, or files of a folder. Of this call nobody can say whether something is missing.', path: ['needs_all'] })
    if (value.use === undefined) return
    if (!('search' in value.call)) ctx.addIssue({ code: 'custom', message: 'Only a read of documents ("search") says what its documents are for.', path: ['use'] })
    else if (value.use === 'decide' && (value.output.type !== 'array' || (value.output.minItems ?? 0) > 0)) ctx.addIssue({ code: 'custom', message: 'A read for a decision gives a list that can be empty: nobody may have approved what was found.', path: ['output'] })
  })
  .meta({ id: 'Read', title: 'Read' })
export type Read = z.infer<typeof ReadSchema>

type Asking = { connection: string; call: ReadCall | ActionCall }
/**
 * Every connection that a read may ask: its own, the others of a question over several sources, and those that say of which customer a document is. Whoever reads needs the right to each of them.
 */
export const connectionsOfRead = ({ connection, call }: Asking): string[] => ('question' in call || 'search' in call ? [connection, ...(call.across ?? [])] : [connection])
/** Those of them whose rows are the answer. A search is answered by the documents, also where nobody can say of which customer they are. */
export const answeringConnectionsOf = (read: Asking): string[] => ('search' in read.call ? [read.connection] : connectionsOfRead(read))

/**
 * Whether a question goes over the things of the map or to several sources, so that its plan is made where the agent runs. A thing can lie in one source alone: then there is no `across`, and the
 * numbers over it are still those of the map.
 */
const isOverMap = ({ across, things }: Extract<Read['call'], { question: unknown }>): boolean => across !== undefined || things !== undefined
/** The things and the connections of such a read. Undefined: each of its questions is one statement over the tables of one database. */
export const overMapOf = (read: Pick<Read, 'connection' | 'call'>): { things: readonly string[]; connections: string[] } | undefined =>
  'question' in read.call && isOverMap(read.call) ? { things: read.call.things ?? [], connections: connectionsOfRead(read) } : undefined

/** An object about which a question can be, and the connection in which it lies. */
export interface AskedObject {
  id: string
  connection: string
}
/**
 * The objects that the questions of a read reach: those that it names, and of each thing the parts that lie in its connections. Each stands here once.
 * What is not in the package, and what a question of another connection would have to ask, is left out: the check of the package says it.
 */
export function objectsAsked(read: Pick<Read, 'connection' | 'call'>, { objects, things }: { objects: Readonly<Record<string, BusinessObject>>; things: Readonly<Record<string, MapThing>> }): AskedObject[] {
  const { call } = read
  if (!('question' in call)) return []
  // with one connection the objects are of this one, and a mistake in it stays a mistake of the object
  if (!isOverMap(call)) return call.question.map((id) => ({ id, connection: read.connection }))
  const sources = new Set(connectionsOfRead(read))
  const own = <T>(all: Readonly<Record<string, T>>, id: string): T[] => (Object.hasOwn(all, id) ? [all[id]!] : [])
  const found = new Map<string, AskedObject>()
  const add = (id: string, connection: string | undefined): void => { if (connection !== undefined && sources.has(connection)) found.set(id, { id, connection }) }
  for (const id of call.question) for (const { questions } of own(objects, id)) add(id, questions?.connection)
  for (const thing of (call.things ?? []).flatMap((id) => own(things, id))) for (const [part, one] of Object.entries(thing.in)) if (Object.hasOwn(objects, one.object)) add(one.object, sourceOfPart(part, one))
  return [...found.values()]
}

/** One thing that a search looks for in its documents: the object in which its records lie, in the source of its leading part, with the one field that is its key. */
export interface SearchedThing {
  thing: string
  title: string
  object: string
  connection: string
  key: string
}
/** The things that a search says its documents are about, in the order of the read. What the check of the package says is left out here. */
export function thingsSearched({ call }: Pick<Read, 'call'>, { things }: { things: Readonly<Record<string, MapThing>> }): SearchedThing[] {
  if (!('search' in call)) return []
  return (call.things ?? []).flatMap((thing): SearchedThing[] => {
    if (!Object.hasOwn(things, thing)) return []
    const [one, name] = [things[thing]!, leadingPart(things[thing]!)]
    const part = Object.hasOwn(one.in, name) ? one.in[name]! : null
    if (part === null || typeof part.key !== 'string') return []
    const connection = sourceOfPart(name, part)
    return (call.across ?? []).includes(connection) ? [{ thing, title: one.title, object: part.object, connection, key: part.key }] : []
  })
}

/**
 * True when nothing found is an answer without a value (`null`): one row of a database, by its table or with a query, and one record of
 * ServiceNow. A list is empty then. A call over HTTP has a "query" of its own, and no "limit".
 */
export const mayFindNothing = ({ call, output }: Pick<Read, 'call' | 'output'>): boolean => output.type !== 'array' && ('columns' in call || ('query' in call && 'limit' in call))

/**
 * What the documents of a read are for, or null when it reads no documents. A fact out of a document explains, like the document itself, and so
 * does a text of an MCP server: nobody has approved it.
 * A page of the web explains, too.
 */
export const useOf = (read: Pick<Read, 'call' | 'use'>): DocumentUse | null => ('search' in read.call ? (read.use ?? 'explain') : 'facts' in read.call || 'ask_facts' in read.call || 'resource' in read.call || 'page' in read.call || 'browse' in read.call || 'ask_web' in read.call ? 'explain' : null)
