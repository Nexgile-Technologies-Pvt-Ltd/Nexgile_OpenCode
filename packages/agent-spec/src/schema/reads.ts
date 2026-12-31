/** `ontology/reads/<id>.yaml`: one way to read from a business system. It changes nothing there. */
import { z } from 'zod'
import { type ReadCall, ReadCallSchema } from './calls.ts'
import { DataSchemaSchema, ObjectDataSchema } from './data.ts'
import { entryFields, entryHead } from './entry.ts'
import { questionShapeProblems } from './question-read.ts'
import { IdSchema } from './text.ts'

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
