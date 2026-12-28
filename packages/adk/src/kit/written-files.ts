/** Files that a program writes, in code: a template of Word, Excel or PowerPoint, and what a step makes of it (docs/agents/written-files.md). */
import { wordsOf } from '@nexgile/agent-spec/files'
import type { TemplateKind } from '@nexgile/agent-spec/schema'
import { DescriptionError, inWords, isGroup, makeEntry, needs, only, said, type Compiler, type Entry, type Ref } from './entry.ts'
import { expressionText, passedOn, templateText, type AnyExpr, type IntegerExpr, type Language, type ListExpr, type NamedExpr, type TextExpr, type UnknownExpr } from './expr.ts'
import type { Fields, FieldSpec, Shape } from './data.ts'
import type { Sent } from './map.ts'

export interface TemplateEntry<Kind extends TemplateKind = TemplateKind> extends Entry<'templates'> {
  readonly part: 'templates'
  readonly id: `${string}.${Kind}`
}

/**
 * A file of Word, Excel or PowerPoint with places such as `{{order}}` in it. A step `writeFile` fills them. The name has the ending of the file.
 *
 * @example
 * export const refundLetter = template('refund.docx', readFileSync(new URL('./templates/refund.docx', import.meta.url)))
 */
export function template<Kind extends TemplateKind>(name: `${string}.${Kind}`, file: Uint8Array): TemplateEntry<Kind> {
  return makeEntry('templates', name, {}, () => {
    if (!(file instanceof Uint8Array)) throw new DescriptionError(`A template is the file itself, as bytes: template('${name}', readFileSync(new URL('./templates/${name}', import.meta.url))). This is ${inWords(file)}.`)
    return wordsOf(file)
  }) as TemplateEntry<Kind>
}

/** One column of a table: a field of the entries, and what stands above it. */
export interface WrittenColumn<Field extends string = string> {
  field: Field
  /** The name of the field when nothing is written. */
  heading?: string
}

interface AnyFile {
  /** What the file is called, without its ending. In one case, a file with the name of an earlier one is the next version of it. */
  name: string | AnyExpr
  /** How numbers and days are written: `'de'` for 1.234,50. As in the data when nothing is said. */
  language?: Language
}
export interface FileFromTemplate<Kind extends TemplateKind = TemplateKind> extends AnyFile {
  /** The template, as `template()` gave it. */
  template: Ref<TemplateEntry<Kind>>
  /** `'pdf'`: a PDF of the filled template, with the filled template beside it. */
  as?: Kind | 'pdf'
  /** What the places are filled with. */
  with?: { readonly [name: string]: Sent }
  content?: never
  rows?: never
  columns?: never
}
export interface FileFromText extends AnyFile {
  /** The document itself, in Markdown. It has the same places as a template: `{{order}}`. */
  content: string
  /** `'docx'` when nothing is said. */
  as?: 'docx' | 'pdf' | 'pptx' | 'md' | 'txt'
  /** What the places are filled with. */
  with?: { readonly [name: string]: Sent }
  template?: never
  rows?: never
  columns?: never
}
export interface FileFromRows<Item extends FieldSpec = FieldSpec> extends AnyFile {
  /** A list. Each entry is one row of the table. */
  rows: ListExpr<Item> | UnknownExpr | string
  /** Which fields of an entry are written, in this order. All of them when nothing is said. */
  columns?: readonly WrittenColumn<Item extends Shape ? Extract<keyof Item, string> : string>[]
  /** `'xlsx'` when nothing is said. */
  as?: 'xlsx' | 'csv'
  template?: never
  content?: never
  with?: never
}
/** A file with places. One for each kind of template, so that one of Word cannot become a file of Excel. */
export type FileWithPlaces = { [Kind in TemplateKind]: FileFromTemplate<Kind> }[TemplateKind] | FileFromText

/** What a step gives that has written a file. */
export type WrittenFile<What = unknown> = NamedExpr<{ file: TextExpr; name: TextExpr; version: IntegerExpr } & (What extends { readonly as: 'pdf' } ? { /** The file that the PDF was made of. */ madeFrom: TextExpr } : unknown)>

export const WRITTEN_FIELDS = ['name', 'template', 'content', 'rows', 'columns', 'with', 'as', 'language'] as const
const WAYS = ['template', 'content', 'rows'] as const

/** The fields of a step `writeFile`, as they stand in its workflow. */
export function writtenFields(id: string, what: Record<string, unknown>, compiler: Compiler): object {
  needs(what, 'name')
  const { name, content, rows, columns, with: data, as, language } = what
  const ways = WAYS.filter((way) => what[way] !== undefined)
  if (ways.length !== 1) throw new DescriptionError(`The step "${id}" writes a file in one way: { template: claimLetter }, { content: '# Claim' } or { rows: list }. ${ways.length === 0 ? 'None is there.' : `Here are ${ways.map((way) => `"${way}"`).join(' and ')}.`}`)
  if (content !== undefined && typeof content !== 'string') throw new DescriptionError(`"content" of the step "${id}" is a text in Markdown, with places such as {{order}} that "with" fills. This is ${inWords(content)}.`)
  if (data !== undefined && !isGroup(data)) throw new DescriptionError(`"with" of the step "${id}" holds the values by the name of their place: { order: w.input.order }. This is ${inWords(data)}.`)
  if (columns !== undefined && !Array.isArray(columns)) throw new DescriptionError(`"columns" of the step "${id}" is a list, because the columns have an order: [{ field: 'part', heading: 'Part number' }]. This is ${inWords(columns)}.`)
  return said({
    name: templateText(name, `"name" of the step "${id}"`),
    template: what.template === undefined ? undefined : compiler.use(what.template as Ref<TemplateEntry>, `the template of the step "${id}"`, 'templates').id,
    content,
    rows: rows === undefined ? undefined : expressionText(rows, `"rows" of the step "${id}"`),
    columns: (columns as WrittenColumn[] | undefined)?.map((column) => {
      if (!isGroup(column)) throw new DescriptionError(`A column of the step "${id}" is { field: 'part', heading: 'Part number' }. This is ${inWords(column)}.`)
      only(column, `A column of the step "${id}"`, ['field', 'heading'])
      return said({ field: column.field, heading: column.heading })
    }),
    with: data === undefined ? undefined : passedOn(data, `"with" of the step "${id}"`),
    as,
    language,
  })
}

/** The shape of what the step gives. */
export const givenByWriting = (as: unknown): Fields => ({ file: 'text', name: 'text', version: 'integer', ...(as === 'pdf' && { madeFrom: 'text' }) })
