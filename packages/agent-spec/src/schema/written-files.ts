/**
 * Files that a program writes (FIL-4, BLD-5): which kinds there are, and the templates of a package, `templates/claim.docx`. A template is a file of Word,
 * Excel or PowerPoint, or a page of HTML or a file of XML, so a model of a package holds it as `wordsOf` of ../files makes it. What is in it, ../file-templates reads.
 */
import { z } from 'zod'
import { PACKAGE_LIMITS } from './limits.ts'
import { FieldNameSchema, idProblem, text } from './text.ts'

export const OFFICE_KINDS = ['docx', 'xlsx', 'pptx'] as const
/** A template that an Office program writes. The others are texts, which a person writes in an editor. */
export type OfficeKind = (typeof OFFICE_KINDS)[number]
export const TEMPLATE_KINDS = [...OFFICE_KINDS, 'html', 'xml'] as const
export type TemplateKind = (typeof TEMPLATE_KINDS)[number]
export const isOfficeKind = (kind: string): kind is OfficeKind => (OFFICE_KINDS as readonly string[]).includes(kind)

export const WRITTEN_KINDS = ['docx', 'xlsx', 'pptx', 'pdf', 'md', 'txt', 'csv', 'html', 'json', 'jsonl', 'xml'] as const
export type WrittenKind = (typeof WRITTEN_KINDS)[number]

/** A picture is the one file that no program writes: a model makes it, and the model of the agent says what is on it (docs/agents/pictures.md). */
export const PICTURE_KIND = 'picture'
/** What an agent can be allowed to make in its own words. A file for a program needs a shape or a template, which the package says. */
export const KINDS_OF_AGENT = ['docx', 'xlsx', 'pptx', 'pdf', 'md', 'txt', 'csv', 'html', PICTURE_KIND] as const satisfies ReadonlyArray<WrittenKind | typeof PICTURE_KIND>
export type KindOfAgent = (typeof KINDS_OF_AGENT)[number]

/** What each way of writing a file can make, the usual one first. */
export const KINDS_OF_WAY = {
  /** A template of Word can be a file of Word, or a PDF of it, and never one of Excel. */
  template: { docx: ['docx', 'pdf'], xlsx: ['xlsx', 'pdf'], pptx: ['pptx', 'pdf'], html: ['html'], xml: ['xml'] },
  content: ['docx', 'pdf', 'pptx', 'md', 'txt', 'html'],
  blocks: ['html', 'docx', 'pdf', 'pptx', 'md', 'txt'],
  rows: ['xlsx', 'csv', 'html'],
  /** `jsonl`: a list with one entry in each line. */
  value: ['json', 'jsonl'],
} as const satisfies { template: Record<TemplateKind, readonly WrittenKind[]> } & Record<'content' | 'blocks' | 'rows' | 'value', readonly WrittenKind[]>

export const TemplateFileSchema = z.string().max(PACKAGE_LIMITS.skillFileText).meta({ id: 'TemplateFile', title: 'Template of a file' })

/** The kind of a template, by the ending of its name: "claim.docx" is one of Word. Null for any other name. */
export function kindOfTemplate(id: string): TemplateKind | null {
  const ending = id.slice(id.lastIndexOf('.') + 1)
  return id.includes('.') && (TEMPLATE_KINDS as readonly string[]).includes(ending) ? (ending as TemplateKind) : null
}

/** Word, Excel and PowerPoint have endings of their own for what somebody saves there as a template or as a show. Inside it is the same file. */
const SAVED_AS: Readonly<Record<string, TemplateKind>> = { dotx: 'docx', xltx: 'xlsx', potx: 'pptx', ppsx: 'pptx', htm: 'html' }
/** The ending that a template has in a package: "Letter.DOTX" becomes "Letter.docx". */
export const templateFileName = (file: string): string => file.replace(/\.([^./\\]*)$/, (ending, name: string) => `.${SAVED_AS[name.toLowerCase()] ?? name.toLowerCase()}`)
/** What a person can choose for a template of these kinds, as a browser wants to have it: ".docx,.dotx". */
export const filesForTemplates = (kinds: readonly TemplateKind[] = TEMPLATE_KINDS): string => kinds.flatMap((kind) => [kind, ...Object.keys(SAVED_AS).filter((other) => SAVED_AS[other] === kind)]).map((ending) => `.${ending}`).join()

export function templateIdProblem(id: string): string | null {
  if (id.startsWith('~$')) return 'Word, Excel and PowerPoint put such a file beside one that they have open. Close it there, and this file is gone.'
  const kind = kindOfTemplate(id)
  if (kind !== null) return idProblem(id.slice(0, -kind.length - 1))
  const [, other = ''] = /\.(dotx|xltx|potx|ppsx)$/i.exec(id) ?? []
  if (other !== '') return `Here the name of this file ends with ".${SAVED_AS[other.toLowerCase()]}". Change the ending, and leave the file as it is.`
  if (/\.(?:docm|dotm|xlsm|xltm|pptm|potm|ppsm|doc|dot|xls|xlt|ppt|pot|pps)$/i.test(id)) return 'A template is a file .docx, .xlsx, .pptx, .html or .xml. Open this one in Word, Excel or PowerPoint, and save it as one of them.'
  if (/\.(?:htm|xhtml)$/i.test(id)) return 'The name of a template of HTML ends with ".html".'
  return /\.(?:docx|xlsx|pptx|html|xml)$/i.test(id) ? 'The ending of a template has small letters: ".docx", ".xlsx", ".pptx", ".html" or ".xml".' : 'A template is a file of Word, Excel or PowerPoint, a page of HTML or a file of XML, and its name ends with ".docx", ".xlsx", ".pptx", ".html" or ".xml".'
}

/** The name of a template with its ending, where a step or an agent says which one. */
export const TemplateNameSchema = z
  .string()
  .superRefine((value, ctx) => {
    const problem = templateIdProblem(value)
    if (problem !== null) ctx.addIssue({ code: 'custom', message: problem })
  })
  .meta({ maxLength: PACKAGE_LIMITS.id + 5 })

// --- What only some kinds have (BLD-5) --------------------------------------------------------------------------------------------------------

/** A name in `with`, as a place says it: `lines` or `order.lines`. */
const NAME_IN_WITH = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)*$/
const nameInWith = (what: string) => z.string().max(PACKAGE_LIMITS.value).regex(NAME_IN_WITH, { error: `Write the name of ${what} in "with", without signs around it, such as "lines".` })

/** One column of a table that a step writes. Above it stands the heading, or the name of the field when nothing is written. */
export interface WrittenColumn { field: string; heading?: string }
export const WrittenColumnsSchema = z
  .array(z.strictObject({
    field: FieldNameSchema.describe('A field of an entry.'),
    heading: text({ max: 255, lines: 'one' }).describe('What stands above the column. The name of the field when nothing is written.').optional(),
  }))
  .min(1)
  .max(PACKAGE_LIMITS.resultFields)
  .superRefine((columns, ctx) => {
    columns.forEach(({ field }, index) => {
      if (columns.findIndex((one) => one.field === field) < index) ctx.addIssue({ code: 'custom', message: `The column "${field}" is there twice.`, path: [index, 'field'] })
    })
  })

/** A piece of a document that somebody puts together, instead of writing it as one text. */
export type WrittenBlock =
  | { heading: string; level?: 1 | 2 | 3 | 4 }
  | { text: string }
  | { figures: Array<{ label: string; value: string }> }
  | { table: string; columns: WrittenColumn[] }
  | { picture: string; alt: string }
/** What each block is called, and what else it has. */
export const BLOCK_KINDS = ['heading', 'text', 'figures', 'table', 'picture'] as const
export type BlockKind = (typeof BLOCK_KINDS)[number]
export const kindOfBlock = (block: object): BlockKind | null => BLOCK_KINDS.find((kind) => Object.hasOwn(block, kind)) ?? null

const words = (max: number) => text({ max, lines: 'one' })
export const WrittenBlocksSchema: z.ZodType<WrittenBlock[]> = z
  .array(z.union([
    z.strictObject({
      heading: words(500).describe('A heading. It can have places: "{{product.name}}".'),
      level: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).describe('How deep it stands: 1 for the title of the document. Without it, the first block is 1 and every other one 2.').optional(),
    }),
    z.strictObject({ text: text({ max: PACKAGE_LIMITS.writtenContent }).describe('Paragraphs, lists and links, as Markdown with places.') }),
    z.strictObject({
      figures: z.array(z.strictObject({ label: words(200).describe('What the figure is: "Price".'), value: words(500).describe('The figure, with places: "{{price}} EUR".') })).min(1).max(12).describe('A few figures beside each other, each with its name.'),
    }),
    z.strictObject({ table: nameInWith('a list').describe('The name of a list in "with". It becomes a table with a row for each entry.'), columns: WrittenColumnsSchema.describe('Which fields of an entry are written, in this order.') }),
    z.strictObject({ picture: nameInWith('a file').describe('The name of a file in "with": a picture of the case. It stands in a page of HTML. In every other kind, its words stand there.'), alt: words(500).describe('What is on the picture, for whoever cannot see it: "{{product.name}}, from the front".') }),
  ], { error: (issue) => (issue.code === 'invalid_union' ? 'A block has one of "heading", "text", "figures", "table" with its "columns", and "picture" with its "alt".' : undefined) }))
  .min(1)
  .max(PACKAGE_LIMITS.choices)
  .meta({ id: 'WrittenBlocks' })

const HOST = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+(?::\d{1,5})?$/
/** What a page of HTML may have beside its words. Without it, whatever could run or fetch something is taken out of it. */
export interface PageRules { scripts?: true; pictures_from?: string[] }
export const PageRulesSchema = z.strictObject({
  scripts: z.literal(true).describe('The scripts that stand in the template stay in the file. Whoever says yes to a version of the package says yes to them. Without it, they are taken out.').optional(),
  pictures_from: z
    .array(z.string().regex(HOST, { error: 'Write the name of a server in small letters, such as "pictures.example.com", without "https://" and without a path.' }))
    .min(1)
    .max(20)
    .describe('Servers whose pictures can stand in the page with their address. Whoever opens the file asks them for the pictures. Without it, only pictures of the case are there, inside the file.')
    .optional(),
})

export const AMOUNTS_AS = ['text', 'number'] as const
export type AmountsAs = (typeof AMOUNTS_AS)[number]
export const LAYOUTS = ['readable', 'compact'] as const
export type JsonLayout = (typeof LAYOUTS)[number]
export const AmountsAsSchema = z.enum(AMOUNTS_AS).describe('How exact amounts stand there: "text" for "1234.50", which keeps every digit in every program, or "number" for 1234.50. "text" when nothing is written.')
export const JsonLayoutSchema = z.enum(LAYOUTS).describe('"readable" for each field in a line of its own, "compact" for everything in one line without a space. "readable" when nothing is written.')
