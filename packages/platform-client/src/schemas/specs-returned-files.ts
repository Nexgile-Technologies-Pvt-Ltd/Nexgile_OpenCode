/**
 * Comments and tracked changes of a Word file that came back (SGN-3.3).
 *
 * POST /api/v1/orgs/:orgId/documents/:documentId/returned-file    specs.returnedFiles.read   specs.document.comment (the Word file as the body); writes nothing
 * POST /api/v1/orgs/:orgId/documents/:documentId/returned-items   specs.returnedFiles.add    specs.document.comment, and specs.document.suggest for a suggestion
 *
 * The first reads the file and answers what is in it and where that is in the documents as they are now. The file is not
 * kept: the page sends back the items a person confirmed. Each has a `key`, which says the same item again when the same
 * file, or a later copy of it, is read once more: what is in the document already is counted and not listed.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { COMMENT_LIMITS } from './limits-and-names.ts'
import { QuoteAlike } from './specs-comments.ts'
import { DOCX_CONTENT_TYPE } from './specs-document-files.ts'
import { SpecDocumentKindSchema } from './specs.ts'
import { SuggestionRelativePosition, SUGGESTION_LIMITS } from './specs-suggestions.ts'

export const RETURNED_FILE_LIMITS = {
  /** Bytes of the uploaded Word file. */
  bytes: 50 * 1024 * 1024,
  /** Comments with their answers, and changes, of one file. */
  items: 1000,
  /** Characters of one comment, and of the text of one change; of a longer one the beginning is taken, with `…`. */
  textChars: 20_000,
  /** Characters of the words an item is on, as they are shown. */
  wordsChars: 4000,
  /** Items one request adds; a page sends more in several. */
  addedAtOnce: 50,
  /** Files one person uploads in an hour. */
  perHour: 60,
} as const

/** Why a returned file is refused (422 `word_file_refused`, `details.reason`). */
export const RETURNED_FILE_REFUSALS = ['not_word', 'macros', 'too_large', 'unreadable', 'too_many'] as const
export type ReturnedFileRefusal = (typeof RETURNED_FILE_REFUSALS)[number]

/** `answer`: a new answer to a comment that is in the document already. */
export const RETURNED_ITEM_KINDS = ['comment', 'answer', 'insert', 'delete', 'replace'] as const
export type ReturnedItemKind = (typeof RETURNED_ITEM_KINDS)[number]

/** `found`: cannot be mistaken; `unsure`: the text there changed since; `gone`: the text is not in the document any more. */
export const RETURNED_PLACES = ['found', 'unsure', 'gone'] as const
export type ReturnedPlaceName = (typeof RETURNED_PLACES)[number]

/** The name of a person as the file gives it: a text that says nothing about an account; empty when it gives none. */
const Author = z.string().max(200)
const Key = z.string().regex(/^[0-9a-f]{32}$/)
const Text = z.string().max(RETURNED_FILE_LIMITS.textChars)

export const ReturnedAnswer = z.strictObject({ key: Key, author: Author, at: Timestamp.nullable(), text: Text })
export type ReturnedAnswer = z.infer<typeof ReturnedAnswer>

/** The range in the document; without a quote when the text is longer than one holds, or is a place between two characters. */
const Anchor = z.strictObject({
  start: SuggestionRelativePosition,
  end: SuggestionRelativePosition,
  quote: z.strictObject({ exact: z.string().min(1).max(COMMENT_LIMITS.quoteExact), prefix: z.string().max(SUGGESTION_LIMITS.quoteContext), suffix: z.string().max(SUGGESTION_LIMITS.quoteContext) }).nullable(),
  alike: QuoteAlike.optional(),
})

/** What the page sends back of an item: all that is needed to add it. */
const Item = {
  key: Key,
  kind: z.enum(RETURNED_ITEM_KINDS),
  author: Author,
  /** The time the file gives. */
  at: Timestamp.nullable(),
  /** The comment, or the text a change adds. */
  text: Text,
  /** The words it is on, or the text a change takes out (the first `wordsChars` of them). */
  words: z.string().max(RETURNED_FILE_LIMITS.wordsChars),
  /** The answers in the file (a comment's). */
  answers: z.array(ReturnedAnswer).max(COMMENT_LIMITS.commentsPerThread),
  /**
   * `after` and `before`: new paragraphs beside the block at `anchor`; `whole`: that block is taken out. `split`: a new
   * paragraph begins before `words`, with those of `text` between them; `joined`: none begins there any more; `note`:
   * `text` is a footnote; `picture`: one is added or taken out, and `text` or `words` says what it shows. The last four
   * are comments.
   */
  paragraph: z.enum(['after', 'before', 'whole', 'split', 'joined', 'note', 'picture']).nullable(),
  /** The thread an `answer` belongs to. */
  threadId: Id.nullable(),
  /** `comment`: a change that no suggestion can hold (in code, rows of a table, no place) is written down as a comment. */
  as: z.enum(['comment', 'suggestion']),
  /** null: on the whole document. */
  anchor: Anchor.nullable(),
  /** The text around a change in what a suggestion adds that is still open: no suggestion can change another one. */
  inSuggestion: z.string().max(RETURNED_FILE_LIMITS.wordsChars).optional(),
}

export const ReturnedItem = z.strictObject({
  ...Item,
  place: z.enum(RETURNED_PLACES),
  /** The text of its paragraph now, where the place is unsure. */
  now: z.string().max(RETURNED_FILE_LIMITS.wordsChars).nullable(),
  /** Marked as resolved in Word. */
  resolved: z.boolean(),
})
export type ReturnedItem = z.infer<typeof ReturnedItem>

export const ReturnedDocument = z.strictObject({
  documentId: Id,
  kind: SpecDocumentKindSchema,
  title: z.string().max(300),
  /** The version in the file; null when the file does not name this document. */
  revision: z.number().int().min(0).nullable(),
  currentRevision: z.number().int().min(0),
  /** Text blocks of the file, and how many of them the document no longer has as they were. */
  blocks: z.number().int().min(0),
  changedBlocks: z.number().int().min(0),
  /** So many changed that the file is of a much older version. */
  muchOlder: z.boolean(),
  /** Blocks whose text was changed or taken out in Word without tracking: nothing of that is taken over. */
  untracked: z.number().int().min(0),
  /** Comments, answers and changes of the file that are in the document already. */
  already: z.number().int().min(0),
  items: z.array(ReturnedItem).max(RETURNED_FILE_LIMITS.items),
})
export type ReturnedDocument = z.infer<typeof ReturnedDocument>

export const ReturnedFileAnswer = z.strictObject({
  /** `this`: made from this document, alone or with others; `other`: from other documents; `unknown`: the file does not say. */
  madeFrom: z.enum(['this', 'other', 'unknown']),
  /** This document first, when the file is of it; then the others of the file that have something in it. */
  documents: z.array(ReturnedDocument).max(RETURNED_FILE_LIMITS.items + 1),
  /** Items on documents that are gone, or that the person may not comment on. */
  hidden: z.number().int().min(0),
  /** Whether the file has tracked changes of formatting, which are not brought back. */
  formatting: z.boolean(),
})
export type ReturnedFileAnswer = z.infer<typeof ReturnedFileAnswer>

export const AddReturnedItemsBody = z.strictObject({ items: z.array(z.strictObject(Item)).min(1).max(RETURNED_FILE_LIMITS.addedAtOnce) })
export type AddReturnedItemsBody = z.input<typeof AddReturnedItemsBody>
export type ReturnedItemInput = AddReturnedItemsBody['items'][number]

/**
 * Why an item was not added: it looks like it holds a credential (`secret`), it holds personal data the organisation does
 * not allow (`personal_data`), the document has as many threads or suggestions as it may (`limit`), or it is refused
 * otherwise (`refused`).
 */
export const RETURNED_ITEM_FAILURES = ['secret', 'personal_data', 'limit', 'refused'] as const
export type ReturnedItemFailure = (typeof RETURNED_ITEM_FAILURES)[number]

export const AddedReturnedItem = z.strictObject({
  key: Key,
  /** `already`: this item was added before. */
  outcome: z.enum(['added', 'already', 'failed']),
  threadId: Id.nullable(),
  suggestionId: Id.nullable(),
  failure: z.enum(RETURNED_ITEM_FAILURES).nullable(),
})
export type AddedReturnedItem = z.infer<typeof AddedReturnedItem>

const Params = z.strictObject({ orgId: Id, documentId: Id })

export const SPECS_RETURNED_FILE_ROUTES = {
  'specs.returnedFiles.read': defineRoute({
    id: 'specs.returnedFiles.read',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/documents/:documentId/returned-file',
    params: Params,
    response: ReturnedFileAnswer,
    auth: 'session',
    scope: 'org',
    maxBodyBytes: RETURNED_FILE_LIMITS.bytes,
    rawBody: { contentTypes: [DOCX_CONTENT_TYPE], timeoutSeconds: 120 },
  }),
  'specs.returnedFiles.add': defineRoute({
    id: 'specs.returnedFiles.add',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/documents/:documentId/returned-items',
    params: Params,
    body: AddReturnedItemsBody,
    response: z.strictObject({ items: z.array(AddedReturnedItem).max(RETURNED_FILE_LIMITS.addedAtOnce) }),
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
    maxBodyBytes: 8 * 1024 * 1024,
  }),
} as const
