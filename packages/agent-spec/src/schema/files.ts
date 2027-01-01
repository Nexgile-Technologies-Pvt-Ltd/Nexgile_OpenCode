/** The files that a package has once, and those that are no entry of the map: the head, the connections, the models, skills and policies. */
import { z } from 'zod'
import { INFORMATION_CLASSES } from '../classes/schemes.ts'
import { FIELD_LIMITS } from '../documents/fields.ts'
import { PackageContentRulesSchema } from './content-rules.ts'
import { PACKAGE_FORMAT } from './format.ts'
import { PACKAGE_LIMITS } from './limits.ts'
import { DescriptionSchema, DocumentFieldNameSchema, IdSchema, OwnerSchema, TitleSchema, noneTwice, text, textProblem, characterCount } from './text.ts'
import { didYouMean } from './unknown-field.ts'
import { DateSchema, durationMs, WholeDaysSchema } from './values.ts'
import { SiteSchema } from './web.ts'

const VERSION_PATTERN = /^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})(-[0-9A-Za-z-]{1,40}(\.[0-9A-Za-z-]{1,40}){0,5})?$/

export const VersionSchema = z
  .string({ error: (issue) => (typeof issue.input === 'number' ? `A version is a text with three numbers: "${issue.input}${Number.isInteger(issue.input) ? '.0' : ''}.0".` : undefined) })
  .regex(VERSION_PATTERN, { error: 'A version has three numbers, such as "1.4.0". A draft may add a word: "1.4.0-draft.2".' })
  .describe('Three numbers in quotes: "1.4.0". A released version is never changed.')

const DAY_MS = 86_400_000
/** So many days a package wants the files of its cases to be kept after their end. Null: it says nothing. */
export const daysOfFiles = ({ keep_files: keep }: Pick<Manifest, 'keep_files'>): number | null => (keep === undefined ? null : durationMs(keep)! / DAY_MS)

/** `agent-package.yaml` */
export const ManifestSchema = z
  .strictObject({
    format: z.literal(PACKAGE_FORMAT).describe('The version of this format.'),
    name: IdSchema.describe('The name of the package. It stays the same for all versions.'),
    version: VersionSchema,
    title: TitleSchema,
    description: DescriptionSchema,
    owner: OwnerSchema,
    content_rules: PackageContentRulesSchema.describe('What the content checks do more for the runs of this package. The rules of the organization and of the area hold beside them, and the stricter one wins. An older Runtime does not know this field, and refuses the package.').optional(),
    keep_files: WholeDaysSchema.describe('For how long after the end of a case its files are kept, in whole days: "30d". An area can keep them for less, and a package never for more than the area. Without it, the time of the area holds. An older Runtime does not know this field, and refuses the release.').optional(),
  })
  .meta({ id: 'Manifest', title: 'Head of the package' })
export type Manifest = z.infer<typeof ManifestSchema>

export const CONNECTION_KINDS = ['http', 'mcp', 'a2a', 'sql', 'sharepoint', 'servicenow', 'worker', 'documents', 'app', 'knowledge', 'web', 'sftp', 'git', 'tables'] as const
/** Those that hold documents. A test has these itself, in `start` or in the package, and they are searched as in real work. */
export const DOCUMENT_KINDS: ReadonlySet<string> = new Set(['documents', 'knowledge', 'sharepoint', 'web'])
/** Those that lead to what the package itself has: no address, no account, and nothing to set up in an area. */
export const OWN_KINDS: ReadonlySet<string> = new Set(['documents', 'tables'])
/** Those of which a test records no answer: what they hold stands in the test or in the package, and is searched or asked as in real work. */
export const HELD_KINDS: ReadonlySet<string> = new Set([...DOCUMENT_KINDS, ...OWN_KINDS])
export type ConnectionKind = (typeof CONNECTION_KINDS)[number]
/** How a connection of the kind "knowledge" says where it searches: one base, several as one, or all that carry a label. It says exactly one of them. */
export const BASE_WAYS = ['base', 'bases', 'label'] as const

export const ConnectionSchema = z
  .strictObject({
    kind: z.enum(CONNECTION_KINDS).describe('How the system is reached. "a2a" is an agent of another platform, over the open protocol A2A. "worker" runs own functions of the company. "documents" are those of this package, in the folder documents/: they need no address and no account. "app" is one of the catalogue of ready connections. "knowledge" is a knowledge base of the area, which many agents share. "web" are the sites that the area allows, with a search, their pages and a browser. "sftp" is a server that keeps files in folders. "tables" are the tables of this package, in the folder tables/, that came as files: agents answer questions about them, and they need no address and no account.'),
    app: IdSchema.describe('For the kind "app": which system of the catalogue it is, such as "todoist".').optional(),
    base: IdSchema.describe('For the kind "knowledge": the name of the knowledge base in the area, such as "refund-rules".').optional(),
    bases: z.array(IdSchema).min(2).max(PACKAGE_LIMITS.basesAsOne).superRefine(noneTwice).describe('For the kind "knowledge", in place of "base": several knowledge bases of the area that are searched as one, such as [travel, it-help, purchasing]. Up to four are all asked. Of more, the Runtime chooses for each question those whose descriptions fit it.').optional(),
    label: IdSchema.describe('For the kind "knowledge", in place of "base": all knowledge bases of the area that carry this label are searched as one, such as "service". One that gets the label later is searched from then on, when it lets this package search in it.').optional(),
    test_documents: z.array(IdSchema).max(PACKAGE_LIMITS.documents).superRefine(noneTwice).describe('For the kind "knowledge": the documents of this package, by their names in the folder documents/, that stand in for the knowledge base when somebody tries a draft and in tests. Nothing else of the package reads them.').optional(),
    sites: z.array(SiteSchema).min(1).max(PACKAGE_LIMITS.sites).superRefine(noneTwice).describe('For the kind "web": only these sites, as "customs.example.com", or "*.example.com" for everything below it. A site that the area does not allow is not reached by standing here. Without this field, every site that the area allows.').optional(),
    title: TitleSchema.optional(),
    description: DescriptionSchema.optional(),
    access: z.enum(['person', 'itself']).describe('"person": with the rights of the person for whom the agent works. "itself": with an account of the agent. The two never mix.'),
  })
  .superRefine((value, ctx) => {
    if (value.kind === 'app' && value.app === undefined) ctx.addIssue({ code: 'custom', message: 'Say which system of the catalogue it is: "app: todoist".', path: ['app'] })
    if (value.kind !== 'app' && value.app !== undefined) ctx.addIssue({ code: 'custom', message: `Only a connection of the kind "app" names a system of the catalogue. Take "app" out, or write "kind: app".`, path: ['app'] })
    const named = BASE_WAYS.filter((field) => value[field] !== undefined)
    if (value.kind === 'knowledge' && named.length === 0) ctx.addIssue({ code: 'custom', message: 'Say which knowledge base of the area it is: "base: refund-rules". Several are searched as one with "bases: [travel, it-help]", or with "label: service".', path: ['base'] })
    if (value.kind === 'knowledge' && named.length > 1) ctx.addIssue({ code: 'custom', message: `A connection names one base ("base"), several ("bases") or a label ("label"). Take "${named[1]}" out, or "${named[0]}".`, path: [named[1]!] })
    for (const field of [...BASE_WAYS, 'test_documents'] as const) {
      if (value.kind !== 'knowledge' && value[field] !== undefined) ctx.addIssue({ code: 'custom', message: `Only a connection of the kind "knowledge" has "${field}". Take it out, or write "kind: knowledge".`, path: [field] })
    }
    if (value.kind !== 'web' && value.sites !== undefined) ctx.addIssue({ code: 'custom', message: 'Only a connection of the kind "web" names sites. Take "sites" out, or write "kind: web".', path: ['sites'] })
  })
  .meta({ id: 'Connection' })
export type Connection = z.infer<typeof ConnectionSchema>

/** Several knowledge bases that are searched as one. `bases` in the order of the package. */
export type BasesAsOne = { bases: readonly string[] } | { label: string }
/** Null: it leads to one base, or to none. */
export const basesAsOne = ({ kind, bases, label }: Pick<Connection, 'kind' | 'bases' | 'label'>): BasesAsOne | null => (kind !== 'knowledge' ? null : bases ? { bases } : label !== undefined ? { label } : null)
/** Where a document of several bases stands that says no base: in the first one, or in one that is called like the label. */
export const firstBaseOf = (group: BasesAsOne): string => ('label' in group ? group.label : group.bases[0]!)
/**
 * The documents of the package that stand in the base `id` in tests, tries and `nexgile-agents dev`. Of several bases a document that is called like one of them stands in that one, and
 * every other in the first. So an agent that may look into one of them alone finds there what it would find in the area.
 */
export function testDocumentsIn(connection: Pick<Connection, 'kind' | 'bases' | 'label' | 'test_documents'>, id: string): string[] {
  const { test_documents: own = [] } = connection
  const group = basesAsOne(connection)
  if (group === null) return own
  const ids = 'bases' in group ? group.bases : []
  return own.filter((one) => (ids.includes(one) ? one : firstBaseOf(group)) === id)
}

/** Named things of one kind, with a maximum. */
const named = <T extends z.ZodType>(item: T, max: number, what: string) =>
  z.record(IdSchema, item).superRefine((value, ctx) => {
    const count = Object.keys(value).length
    if (count > max) ctx.addIssue({ code: 'custom', message: `At most ${max} ${what} are possible. There are ${count}.` })
  })

/** `connections.yaml` */
export const ConnectionsSchema = z
  .strictObject({
    connections: named(ConnectionSchema, PACKAGE_LIMITS.connections, 'connections').describe('The business systems by name. The settings of the area say where each one is and with which account.'),
  })
  .meta({ id: 'Connections', title: 'Connections' })
export type Connections = z.infer<typeof ConnectionsSchema>

export const ModelSchema = z
  .strictObject({
    description: DescriptionSchema.optional(),
    tested_with: text({ max: PACKAGE_LIMITS.title, lines: 'one' }).describe('The exact name of the model with which the package was tested. The settings of the area decide which one is used.').optional(),
    reserve: IdSchema.describe('The role that is used when this model cannot be reached. Never because an answer is bad.').optional(),
  })
  .meta({ id: 'Model' })
export type Model = z.infer<typeof ModelSchema>

/** `models.yaml` */
export const ModelsSchema = z
  .strictObject({
    models: named(ModelSchema, PACKAGE_LIMITS.models, 'models').describe('Models by the role they have here: "main", "reserve", "judge".'),
  })
  .superRefine((value, ctx) => {
    for (const [role, model] of Object.entries(value.models)) {
      if (model.reserve === undefined) continue
      if (model.reserve === role) ctx.addIssue({ code: 'custom', message: 'A model cannot be its own reserve.', path: ['models', role, 'reserve'] })
      else if (!Object.hasOwn(value.models, model.reserve)) ctx.addIssue({ code: 'custom', message: `There is no model "${model.reserve}" in this file.${didYouMean(model.reserve, Object.keys(value.models).filter((one) => one !== role))}`, path: ['models', role, 'reserve'] })
    }
  })
  .meta({ id: 'Models', title: 'Models' })
export type Models = z.infer<typeof ModelsSchema>

/** A long text of its own file, such as a policy or the body of a skill. */
const fileText = (max: number) =>
  z
    .string()
    .superRefine((value, ctx) => {
      if (value.trim() === '') ctx.addIssue({ code: 'custom', message: 'This file is empty.' })
      const count = characterCount(value)
      if (count > max) ctx.addIssue({ code: 'custom', message: `This text has ${count} characters. At most ${max} are possible.` })
      const problem = textProblem(value, 'many')
      if (problem) ctx.addIssue({ code: 'custom', message: problem })
    })
    .meta({ minLength: 1, maxLength: max })

/** The text below the head of a file in Markdown. Between the two, empty lines say nothing: whoever reads the file leaves them out. */
const bodyText = (max: number) => fileText(max).refine((value) => !/^[ \t]*\r?\n/.test(value), { error: 'This text begins with an empty line, and the file cannot keep that. Begin with its first words.' })

/** `policies/<id>.cedar`: who may do what, in the language Cedar (GTW-2 checks what is in it). */
export const PolicySchema = fileText(PACKAGE_LIMITS.policyText)
  // whoever reads the file takes this mark for the sign of how it is written, and leaves it out
  .refine((value) => !value.startsWith('\uFEFF'), { error: 'This text begins with the invisible mark U+FEFF. Take it out.' })
  .meta({ id: 'Policy', title: 'Policy' })

/** `scripts/<id>.py` and `scripts/<id>.js`: a short program that a step of the kind `script` runs in a sealed box (../scripts reads it). */
const script = (language: string) =>
  fileText(PACKAGE_LIMITS.scriptText)
    .refine((value) => !value.startsWith('\uFEFF'), { error: 'This text begins with the invisible mark U+FEFF. Take it out.' })
    .meta({ id: `Script${language}`, title: `Script in ${language}` })
export const PythonScriptSchema = script('Python')
export const JavaScriptScriptSchema = script('JavaScript')

/** `skills/<name>/SKILL.md`: the head between two lines of `---`, and the text below it. */
export const SkillSchema = z
  .strictObject({
    name: IdSchema.describe('The same as the name of the folder.'),
    description: DescriptionSchema.describe('When this know-how is needed. The model decides by it whether to read the text.'),
    // the other fields of the open form of skills: they come along with a skill that somebody else has written, and change nothing here
    license: text({ max: PACKAGE_LIMITS.skillNote, lines: 'many' }).describe('Under which licence it may be used. For people.').optional(),
    compatibility: text({ max: PACKAGE_LIMITS.skillNote, lines: 'many' }).describe('What it needs where it is used, in the words of its author. For people.').optional(),
    metadata: z.record(z.string().min(1).max(PACKAGE_LIMITS.title), z.string().max(PACKAGE_LIMITS.value)).refine((all) => Object.keys(all).length <= PACKAGE_LIMITS.skillMetadata, `At most ${PACKAGE_LIMITS.skillMetadata} entries are possible.`).describe('What its author keeps beside it, such as an own version. For people.').optional(),
    'allowed-tools': text({ max: PACKAGE_LIMITS.value, lines: 'many' }).describe('What other programs may let a model use without a question. It gives no right here: an agent has the tools of its own file.').optional(),
    body: bodyText(PACKAGE_LIMITS.skillText).describe('The text below the head, in Markdown.'),
  })
  .meta({ id: 'Skill', title: 'Skill' })
export type Skill = z.infer<typeof SkillSchema>

const fieldValue = z.union([z.string().max(FIELD_LIMITS.value), z.number(), z.boolean()], { error: 'A field has a text, a number, true or false, or a list of them.' })
/** What is known about a document beside its text (../documents/fields.ts). */
export const DocumentFieldsSchema = z
  .record(DocumentFieldNameSchema, z.union([fieldValue, z.array(fieldValue).min(1).max(FIELD_LIMITS.values)], { error: 'A field has a text, a number, true or false, or a list of them.' }))
  .refine((fields) => Object.keys(fields).length <= FIELD_LIMITS.fields, { error: `A document has at most ${FIELD_LIMITS.fields} fields.` })
  .meta({ maxProperties: FIELD_LIMITS.fields })
  .describe('What is known about the document beside its text: "country: DE" or "country: [DE, AT]". For a read with "where" in tests and tries, in which this document stands in for one of a knowledge base (`test_documents`).')

/** `documents/<id>.md`: a text that agents search. It explains, and gives no right. */
export const DocumentSchema = z
  .strictObject({
    id: IdSchema.describe('The same as the name of the file.'),
    title: TitleSchema.describe('What an answer names as its source.'),
    source: text({ max: PACKAGE_LIMITS.value, lines: 'one' }).describe('Where it comes from: the name of the file, or an address.').optional(),
    date: DateSchema.describe('From which day the text is. An agent hears it with each part.').optional(),
    class: z.enum(INFORMATION_CLASSES).describe('The class of its information, such as "protected". The rules of the organisation for this class hold for the document and for every case that uses it. A marking in its text counts too: the higher one holds.').optional(),
    fields: DocumentFieldsSchema.optional(),
    body: bodyText(PACKAGE_LIMITS.documentBody).describe('The text below the head, in Markdown. A line with "#" is a heading: an answer names it as the place.'),
  })
  .meta({ id: 'Document', title: 'Document' })
export type PackageDocument = z.infer<typeof DocumentSchema>
