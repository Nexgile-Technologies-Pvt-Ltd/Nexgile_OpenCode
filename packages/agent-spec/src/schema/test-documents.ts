/**
 * The documents with which a test begins (EVL-1, #1528): what stands below `start` for a connection of the kind `sharepoint`. SharePoint is
 * only read, so nobody has to build a system for each test: its documents stand in the test itself.
 *
 * `start` is free in the file of a test, because each system has a form of its own. The check of a package knows from `connections.yaml`
 * which connection leads to documents, and holds what stands there against this.
 */
import { z } from 'zod'
import { DocumentFieldsSchema } from './files.ts'
import { PACKAGE_LIMITS } from './limits.ts'
import { FieldNameSchema, RoleSchema, TitleSchema, text } from './text.ts'
import { DateSchema, DurationSchema, MomentSchema } from './values.ts'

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

/**
 * What stands in a knowledge base of the area (KBS-2) when a test begins, for a connection of the kind `knowledge`. The base makes the versions
 * itself, a run keeps the one with which it began, and its owner approves a version as a whole: in a test they have.
 */
export const TestBaseDocumentSchema = TestDocumentSchema.pick({ title: true, text: true, changed_at: true, seen_by: true }).extend({ fields: DocumentFieldsSchema.describe('What is known about it beside its text, for a read with "where": "country: [DE, AT]".').optional() })
export type TestBaseDocument = z.infer<typeof TestBaseDocumentSchema>
export const TestBaseDocumentsSchema = z.array(TestBaseDocumentSchema).max(PACKAGE_LIMITS.expectations)

export const TestDocumentsSchema = z.array(TestDocumentSchema).max(PACKAGE_LIMITS.expectations)
