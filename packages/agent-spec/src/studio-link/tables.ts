/**
 * What the order `tables` says and brings (DAT-4): the tables of a test database that a Runtime reaches, drafts of what they mean, and the
 * checks of what people wrote about them. Studio has no way to a database of a customer.
 *
 * Only an area for tests takes it, and only with a connection that the settings mark as a system for tests. What comes back holds names,
 * kinds and counts. Values of rows come back only when the person asked for examples, from columns that look like a list of choices and never
 * from one that looks personal.
 */
import { z } from 'zod'
import { ID_PATTERN } from '../schema/text.ts'

export const TABLES_LIMITS = {
  /** Tables of the list. A database with more of them says that there are more. */
  listed: 10_000,
  /** Tables of one draft. */
  drafted: 200,
  /** Entries that one order checks. */
  checked: 2_000,
  /** Drafts that come back: objects, links and numbers. */
  finds: 10_000,
  /** Characters of the name of a table or its schema, and of a sentence for the person. */
  name: 300,
  sentence: 2_000,
} as const
const L = TABLES_LIMITS

const Id = z.string().max(100).regex(ID_PATTERN)
const Name = z.string().min(1).max(L.name)
const Sentence = z.string().max(L.sentence)
const Count = z.int().min(0).max(Number.MAX_SAFE_INTEGER)

export const TableAt = z.object({ schema: Name, name: Name })
export type TableAt = z.infer<typeof TableAt>

/** An entry of the map as it says it now, without its state and its approval. */
export const EntryToCheck = z.object({ kind: z.enum(['object', 'link', 'number']), id: Id, content: z.record(z.string(), z.unknown()) })
export type EntryToCheck = z.infer<typeof EntryToCheck>

/** What to do with the database: list what is in it, draft what some tables mean, or check entries against it. */
export const TablesWork = z.discriminatedUnion('do', [
  z.object({ do: z.literal('list') }),
  z.object({
    do: z.literal('draft'),
    tables: z.array(TableAt).min(1).max(L.drafted),
    /** The role of a model of the area that proposes meanings, words and numbers. Null: names, kinds, keys and comments alone. */
    model: Id.nullable(),
    /** A few values of columns that look like a list of choices. */
    examples: z.boolean(),
  }),
  z.object({ do: z.literal('check'), entries: z.array(EntryToCheck).min(1).max(L.checked) }),
])
export type TablesWork = z.infer<typeof TablesWork>

export const ListedTable = TableAt.extend({
  kind: z.enum(['table', 'view']),
  columns: Count,
  /** As the database believes. Null: it does not know. */
  rows: Count.nullable(),
  /** False: the account may not read it. */
  readable: z.boolean(),
  comment: Sentence.optional(),
})
export type ListedTable = z.infer<typeof ListedTable>

/** What the account may do beside reading, as sentences. None: it can only read. */
const Warnings = z.array(Sentence).max(50)

export const TablesListed = z.object({
  /** Such as `PostgreSQL`. */
  system: Sentence,
  warnings: Warnings,
  tables: z.array(ListedTable).max(L.listed),
  /** Tables that had no room in the list. */
  more: Count,
})
export type TablesListed = z.infer<typeof TablesListed>

export const TablesDrafted = z.object({
  /** Each as `Find` of `@nexgile/agent-ontology/entry`: a draft with what is open about it. */
  finds: z.array(z.object({ kind: z.enum(['object', 'link', 'number']), content: z.record(z.string(), z.unknown()), open: z.array(z.record(z.string(), z.unknown())).max(200).optional() })).max(L.finds),
  /** Tables without a draft: why, as a word and as a sentence. */
  leftOut: z.array(z.object({ table: Sentence, why: z.string().max(60).regex(/^[a-z_]+$/), message: Sentence.optional() })).max(L.drafted),
  /** Tables that nobody got to, because the database stopped answering: what was read is in `finds`. */
  missed: z.array(TableAt).max(L.drafted),
  /** Why it stopped. Null: nothing is missing. */
  broke: Sentence.nullable(),
  /** Why the model did not answer, or not to the end: the drafts have no words of it then, or only some. */
  modelBroke: Sentence.nullable(),
  /** What only a person can answer about tables that became no draft. */
  questions: z.array(Sentence).max(200),
  /** Numbers that the model proposed and that cannot be worked out over these tables. */
  notNumbers: z.array(Sentence).max(1_000),
  /** The model as the settings of the area name it. Null: none was asked, or none answered. */
  model: z.string().max(2_048).nullable(),
  /** Questions to the model without an answer that could be read. */
  unanswered: Count,
  /** In US dollars. */
  costUsd: z.string().regex(/^\d{1,12}(?:\.\d{1,20})?$/),
})
export type TablesDrafted = z.infer<typeof TablesDrafted>

export const TablesChecked = z.object({
  at: z.iso.datetime({ offset: true }),
  entries: z.array(z.object({
    kind: z.string().max(20),
    id: Id,
    /** Of the content that was checked: another one gets no result. */
    digest: z.string().max(100),
    results: z.array(z.object({ name: z.string().max(200), outcome: z.enum(['passed', 'failed', 'not_run']), note: Sentence.optional() })).min(1).max(20),
  })).max(L.checked),
})
export type TablesChecked = z.infer<typeof TablesChecked>
