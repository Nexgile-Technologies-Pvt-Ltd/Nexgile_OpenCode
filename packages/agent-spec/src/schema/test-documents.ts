/**
 * The documents with which a test begins (EVL-1, #1528): what stands below `start` for a connection of the kind `sharepoint`. SharePoint is
 * only read, so nobody has to build a system for each test: its documents stand in the test itself.
 *
 * The same holds for the files of a connection to SharePoint and of a server for files (FIL-5): what the package fetches, and what stands there already.
 *
 * The rows of tables that agents may ask stand there too (`test-rows.ts`).
 *
 * `start` is free in the file of a test, because each system has a form of its own. The check of a package knows from `connections.yaml`
 * which connection leads to documents, and holds what stands there against this.
 */
import { z } from 'zod'
import { DocumentFieldsSchema } from './files.ts'
import { PACKAGE_LIMITS } from './limits.ts'
import { MadeUpRowsSchema } from './test-rows.ts'
import { FieldNameSchema, IdSchema, RoleSchema, TitleSchema, text } from './text.ts'
import { DateSchema, DurationSchema, MomentSchema } from './values.ts'
import { TestPagesSchema } from './web.ts'

const TextSchema = text({ max: PACKAGE_LIMITS.documentText }).describe('Its text. A line with "#" is a heading, and lines with "> " are quoted from elsewhere.')
const VersionSchema = text({ max: 100, lines: 'one' }).describe('Its version, in quotes: "3.0". "1.0" when nothing is written.')
const SeenBySchema = z.array(text({ max: PACKAGE_LIMITS.title, lines: 'one' })).max(PACKAGE_LIMITS.expectations).describe('Who may read it, by the name in "person.account" of a test. Everybody when nothing is written, and nobody for an empty list.')

export const TestApprovalSchema = z.strictObject({
  owner: RoleSchema.describe('Who has approved it, and is asked when another document says something else.'),
  version: VersionSchema.describe('The approved version, when it is another one than the document has now.').optional(),
  from: DateSchema.describe('The first day. It holds already when nothing is written.').optional(),
  until: DateSchema.describe('The last day. One year after the test begins when nothing is written.').optional(),
  for: z
    .record(FieldNameSchema, z.array(text({ max: PACKAGE_LIMITS.value, lines: 'one' })).min(1).max(PACKAGE_LIMITS.choices))
    .describe('Only for these cases: { country: [DE, AT] }. For every case when nothing is written.')
    .optional(),
})

const ChangeSchema = z
  .strictObject({
    after: DurationSchema.describe('So long after the test has begun.'),
    title: TitleSchema.optional(),
    text: TextSchema.optional(),
    version: VersionSchema.describe('The new version. A new text or title needs one.').optional(),
    seen_by: SeenBySchema.optional(),
  })
  .superRefine(({ title, text, version, seen_by }, ctx) => {
    if ([title, text, version, seen_by].every((one) => one === undefined)) ctx.addIssue({ code: 'custom', message: 'Say what is different from then on: "text", "title", "version" or "seen_by".' })
    if (version === undefined && (title !== undefined || text !== undefined)) ctx.addIssue({ code: 'custom', message: 'Say the "version" too: SharePoint gives a changed document a new one.' })
  })

export const TestDocumentSchema = z.strictObject({
  title: TitleSchema,
  text: TextSchema,
  version: VersionSchema.optional(),
  changed_at: MomentSchema.describe('When this version was made. When the test begins, if nothing is written.').optional(),
  seen_by: SeenBySchema.optional(),
  approved: TestApprovalSchema.describe('Its owner has approved it for decisions. Without this field, nobody has.').optional(),
  changes: z.array(ChangeSchema).max(PACKAGE_LIMITS.expectations).describe('What becomes different while the test runs. A new version is not approved: its owner would have to look at it first.').optional(),
})
export type TestDocument = z.infer<typeof TestDocumentSchema>

/** A fact of a document, in the words in which a read with `ask_facts` gives it. */
export const TestFactSchema = z.strictObject({
  from: TitleSchema.describe('A thing, as the document calls it: "P-20".'),
  from_kind: TitleSchema.describe('What it is: "Part".'),
  relation: TitleSchema.describe('How the two belong together: "is built into". It always joins things of the same two kinds.'),
  to: TitleSchema.describe('The other thing: "U-1".'),
  to_kind: TitleSchema.describe('What that is: "Unit".'),
  words: text({ max: PACKAGE_LIMITS.reason }).describe('The words of the text that say it, exactly as they stand there.'),
})
export type TestFact = z.infer<typeof TestFactSchema>

/**
 * What stands in a knowledge base of the area (KBS-2) when a test begins, for a connection of the kind `knowledge`. The base makes the versions
 * itself, a run keeps the one with which it began, and its owner approves a version as a whole: in a test they have.
 */
export const TestBaseDocumentSchema = TestDocumentSchema.pick({ title: true, text: true, changed_at: true, seen_by: true }).extend({
  made_at: MomentSchema.describe('When it was made first, for a read whose "age" goes by that day.').optional(),
  base: IdSchema.describe('For a connection that searches several knowledge bases as one: in which of them it stands. In the first one when nothing is written, or in one that is called like the label.').optional(),
  key: text({ max: 500, lines: 'one' }).describe('Its key, when a step "keep-in-knowledge" of this package has brought it before: "ticket-2091". The step finds it by that, and may replace it.').optional(),
  fields: DocumentFieldsSchema.describe('What is known about it beside its text, for a read with "where": "country: [DE, AT]".').optional(),
  facts: z.array(TestFactSchema).max(PACKAGE_LIMITS.factsOfDocument).describe('What it says about the things of the company, for a read with "ask_facts". A person has approved all of it. Its kinds of things and links are those of the base in this test.').optional(),
})
export type TestBaseDocument = z.infer<typeof TestBaseDocumentSchema>
export const TestBaseDocumentsSchema = z
  .array(TestBaseDocumentSchema)
  .max(PACKAGE_LIMITS.expectations)
  .superRefine((all, ctx) => {
    for (const [at, { key, base }] of all.entries()) if (key !== undefined && all.findIndex((one) => one.key === key && one.base === base) !== at) ctx.addIssue({ code: 'custom', path: [at, 'key'], message: `Two documents have the key "${key}", and the second one would replace the first.` })
  })

export const TestDocumentsSchema = z.array(TestDocumentSchema).max(PACKAGE_LIMITS.expectations)

export const TestStoredFileSchema = z.strictObject({
  name: text({ max: PACKAGE_LIMITS.title, lines: 'one' }).describe('Its name there: "Contract.txt".'),
  folder: text({ max: PACKAGE_LIMITS.value, lines: 'one' }).describe('The folder below the one of the settings, such as "Claims/2026". Without this field it lies in that one itself.').optional(),
  text: text({ max: PACKAGE_LIMITS.documentText }).describe('What stands in it. These signs are its bytes, whatever its name says.'),
  changed_at: MomentSchema.describe('When it was changed last. When the test begins, if nothing is written.').optional(),
  whole_from: MomentSchema.describe('From when on it is whole. Until then somebody still writes it: a server for files shows it and has only a part of it, and SharePoint does not show it. Without this field it is whole from the beginning.').optional(),
  replaced_by: text({ max: PACKAGE_LIMITS.documentText }).describe('What stands in the file that somebody puts in its place as soon as the run has fetched this one.').optional(),
})
export type TestStoredFile = z.infer<typeof TestStoredFileSchema>
const StoredFilesSchema = z.array(TestStoredFileSchema).max(PACKAGE_LIMITS.expectations)

/** What lies on a server for files (`sftp`) when a test begins. */
export const TestServerSchema = z.strictObject({ files: StoredFilesSchema.describe('The files that are there.') })
/** What is in SharePoint when a test begins, when files belong to it. With documents alone, a list of them is enough. */
export const TestSitesSchema = z.strictObject({ documents: TestDocumentsSchema.describe('The pages and documents that a search finds.').optional(), files: StoredFilesSchema.describe('The files in the folder that the settings name.').optional() })

/** What stands in a repository (`git`) when a test begins, and what its server says while the test runs. */
export const TestRepositorySchema = z.strictObject({
  name: text({ max: PACKAGE_LIMITS.value, lines: 'one' }).describe('Its name on the server: "acme/shop".'),
  branch: text({ max: 200, lines: 'one' }).describe('Its main branch. "main" when nothing is written.').optional(),
  files: z
    .record(text({ max: PACKAGE_LIMITS.value, lines: 'one' }), z.string().max(PACKAGE_LIMITS.documentText))
    .refine((files) => Object.keys(files).length <= PACKAGE_LIMITS.expectations, { error: `A repository of a test has at most ${PACKAGE_LIMITS.expectations} files.` })
    .describe('Its files with their paths, as one commit: { src/price.js: "..." }.'),
  issues: z
    .array(z.strictObject({
      number: text({ max: 20, lines: 'one' }).describe('Its number, in quotes: "214".'),
      title: TitleSchema,
      text: TextSchema.optional(),
    }))
    .max(PACKAGE_LIMITS.expectations)
    .describe('Issues that a read can fetch.')
    .optional(),
  checks: z
    .array(z.strictObject({
      name: text({ max: PACKAGE_LIMITS.title, lines: 'one' }).describe('What checks each push: "tests".'),
      red_first: z.int().min(0).max(PACKAGE_LIMITS.triesOfChecks + 1).describe('So many pushes are red, and those after them are green. 0 when nothing is written.').optional(),
      words: text({ max: PACKAGE_LIMITS.reason }).describe('What it says when it is red.').optional(),
      takes: DurationSchema.describe('How long it works on each push. A minute when nothing is written.').optional(),
      never_answers: z.literal(true).describe('It begins, and never says how it ended.').optional(),
    }))
    .max(PACKAGE_LIMITS.expectations)
    .describe('What the server checks after each push. Without it, nothing.')
    .optional(),
  comments: z
    .array(z.strictObject({
      author: text({ max: PACKAGE_LIMITS.title, lines: 'one' }).describe('Who writes it.'),
      text: TextSchema,
      file: text({ max: PACKAGE_LIMITS.value, lines: 'one' }).describe('The file of the change under which it stands.').optional(),
      line: z.int().min(1).optional(),
    }))
    .max(PACKAGE_LIMITS.expectations)
    .describe('What people write under a pull request as soon as it is open.')
    .optional(),
})
export type TestRepository = z.infer<typeof TestRepositorySchema>
export const TestRepositoriesSchema = z.strictObject({
  repositories: z.array(TestRepositorySchema).min(1).max(PACKAGE_LIMITS.repositoriesAtOnce).describe('The repositories on the server.'),
})

/** The form of what a test writes below `start` for a connection of this kind. Null: the system behind it says what it takes. */
export function startSchemaOf(kind: string | null, value: unknown): z.ZodType | null {
  if (kind === 'knowledge') return TestBaseDocumentsSchema
  if (kind === 'sftp') return TestServerSchema
  if (kind === 'web') return TestPagesSchema
  if (kind === 'git') return TestRepositoriesSchema
  if (kind === 'tables') return MadeUpRowsSchema
  // what else a system for tests begins with, the place where it is made knows
  if (kind === 'sql') return typeof value === 'object' && value !== null && Object.values(value).every((rows) => Array.isArray(rows)) ? MadeUpRowsSchema : null
  if (kind !== 'sharepoint') return null
  // whoever has forgotten the list hears of the list
  const hasNames = typeof value === 'object' && value !== null && ['documents', 'files'].some((name) => Object.hasOwn(value, name))
  return hasNames ? TestSitesSchema : TestDocumentsSchema
}
