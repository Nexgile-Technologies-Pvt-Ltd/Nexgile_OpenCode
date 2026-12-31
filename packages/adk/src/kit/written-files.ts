/** Files that a program writes, in code: a template of Word, Excel, PowerPoint, HTML or XML, blocks, a list or a value, and what a step makes of them (docs/agents/written-files.md). */
import { wordsOf } from '@nexgile/agent-spec/files'
import { type AmountsAs, isOfficeKind, type JsonLayout, kindOfTemplate, type TemplateKind } from '@nexgile/agent-spec/schema'
import { DescriptionError, inWords, isGroup, makeEntry, needs, only, said, type Compiler, type Entry, type Ref } from './entry.ts'
import { expressionText, passedOn, templateText, type AnyExpr, type IntegerExpr, type Language, type ListExpr, type NamedExpr, type TextExpr, type UnknownExpr } from './expr.ts'
import { dataOf, type Fields, type FieldSpec, type Shape } from './data.ts'
import type { Sent } from './map.ts'

export interface TemplateEntry<Kind extends TemplateKind = TemplateKind> extends Entry<'templates'> {
  readonly part: 'templates'
  readonly id: `${string}.${Kind}`
}

/**
 * A file of Word, Excel, PowerPoint, HTML or XML with places such as `{{order}}` in it. A step `writeFile` fills them. The name has the ending of the file.
 * A page of HTML and a file of XML can be given as a text too.
 *
 * @example
 * export const refundLetter = template('refund.docx', readFileSync(new URL('./templates/refund.docx', import.meta.url)))
 * export const orderFeed = template('order.xml', '<Order id="{{id}}"><Total>{{total}}</Total></Order>')
 */
export function template<Kind extends TemplateKind>(name: `${string}.${Kind}`, file: Uint8Array | (Kind extends 'html' | 'xml' ? string : never)): TemplateEntry<Kind> {
  return makeEntry('templates', name, {}, () => {
    if (typeof file === 'string' && !isOfficeKind(kindOfTemplate(name) ?? 'docx')) return file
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

/** What a page of HTML may have beside its words. */
export interface PageRulesOfFile {
  /** The scripts that stand in the template stay in the file. Whoever says yes to a version of the package says yes to them. */
  scripts?: true
  /** Servers whose pictures can stand in the page with their address: `['img.shop.example']`. Whoever opens the file asks them for the pictures. */
  picturesFrom?: readonly string[]
}

/** One piece of a document. Its words have the same places as a template: `{{order}}`. */
export type FileBlock =
  /** The first heading is the title of the document, and every other one stands at level 2, when nothing is said. */
  | { heading: string; level?: 1 | 2 | 3 | 4 }
  /** Paragraphs, lists and links, in Markdown. */
  | { text: string }
  /** A few figures beside each other: `{ figures: [{ label: 'Price', value: '{{price}} EUR' }] }`. */
  | { figures: readonly { label: string; value: string }[] }
  /** The name of a list in `with`. It becomes a table with a row for each entry. */
  | { table: string; columns: readonly WrittenColumn[] }
  /** The name of a file in `with`: a picture of the case. `alt` is what it shows, for whoever cannot see it. */
  | { picture: string; alt: string }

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
  /** What the places are filled with. A place in `src` of an `img` takes a file: a picture of the case. */
  with?: { readonly [name: string]: Sent }
  /** Of a page of HTML. */
  html?: Kind extends 'html' ? PageRulesOfFile : never
  content?: never
  blocks?: never
  rows?: never
  columns?: never
  value?: never
  shape?: never
}
export interface FileFromText extends AnyFile {
  /** The document itself, in Markdown. It has the same places as a template: `{{order}}`. */
  content: string
  /** `'docx'` when nothing is said. */
  as?: 'docx' | 'pdf' | 'pptx' | 'md' | 'txt' | 'html'
  /** What the places are filled with. */
  with?: { readonly [name: string]: Sent }
  /** Of a page of HTML. */
  html?: Omit<PageRulesOfFile, 'scripts'>
  template?: never
  blocks?: never
  rows?: never
  columns?: never
  value?: never
  shape?: never
}
export interface FileFromBlocks extends AnyFile {
  /** The document in its pieces: headings, texts, figures, tables and pictures. */
  blocks: readonly FileBlock[]
  /** `'html'` when nothing is said. */
  as?: 'html' | 'docx' | 'pdf' | 'pptx' | 'md' | 'txt'
  /** What the places are filled with, and the lists and pictures that the blocks name. */
  with?: { readonly [name: string]: Sent }
  /** Of a page of HTML. */
  html?: Omit<PageRulesOfFile, 'scripts'>
  template?: never
  content?: never
  rows?: never
  columns?: never
  value?: never
  shape?: never
}
export interface FileFromRows<Item extends FieldSpec = FieldSpec> extends AnyFile {
  /** A list. Each entry is one row of the table. */
  rows: ListExpr<Item> | UnknownExpr | string
  /** Which fields of an entry are written, in this order. All of them when nothing is said. */
  columns?: readonly WrittenColumn<Item extends Shape ? Extract<keyof Item, string> : string>[]
  /** `'xlsx'` when nothing is said. */
  as?: 'xlsx' | 'csv' | 'html'
  template?: never
  content?: never
  blocks?: never
  with?: never
  html?: never
  value?: never
  shape?: never
}
/** How a file of JSON is written. */
export interface JsonOfFile {
  /** `'jsonl'`: a list with one entry in each line. `'json'` when nothing is said. */
  as?: 'json' | 'jsonl'
  /** `'number'` writes 1234.50, for a program that wants it so. As `"1234.50"` when nothing is said, which keeps every digit in every program. */
  amounts?: AmountsAs
  /** `'compact'`: everything in one line. Each field has a line of its own when nothing is said. */
  layout?: JsonLayout
}
export interface FileOfData extends Omit<AnyFile, 'language'>, JsonOfFile {
  /** What stands in the file: a value of the case, or an object with such values. */
  value: Sent
  /** What the next program expects. The fields come in this order, and what stands nowhere in it is left out. A value that does not fit is not written. */
  shape: FieldSpec
  template?: never
  content?: never
  blocks?: never
  rows?: never
  columns?: never
  with?: never
  html?: never
  language?: never
}
/** A file with places. One for each kind of template, so that one of Word cannot become a file of Excel. */
export type FileWithPlaces = { [Kind in TemplateKind]: FileFromTemplate<Kind> }[TemplateKind] | FileFromText | FileFromBlocks

/** What a step gives that has written a file. */
export type WrittenFile<What = unknown> = NamedExpr<{ file: TextExpr; name: TextExpr; version: IntegerExpr } & (What extends { readonly as: 'pdf' } ? { /** The file that the PDF was made of. */ madeFrom: TextExpr } : unknown)>

export const WRITTEN_FIELDS = ['name', 'template', 'content', 'blocks', 'rows', 'columns', 'value', 'shape', 'amounts', 'layout', 'with', 'as', 'html', 'language'] as const
const WAYS = ['template', 'content', 'blocks', 'rows', 'value'] as const

/** `html`, as it stands in the package. */
export function pageRulesOf(html: unknown, where: string): object | undefined {
  if (html === undefined) return undefined
  if (!isGroup(html)) throw new DescriptionError(`${where} says what a page may have beside its words: { picturesFrom: ['img.shop.example'] }. This is ${inWords(html)}.`)
  only(html, where, ['scripts', 'picturesFrom'])
  if (html.picturesFrom !== undefined && !Array.isArray(html.picturesFrom)) throw new DescriptionError(`"picturesFrom" of ${where} is a list of servers: ['img.shop.example']. This is ${inWords(html.picturesFrom)}.`)
  return said({ scripts: html.scripts, pictures_from: html.picturesFrom && [...(html.picturesFrom as string[])] })
}

function columnsOf(columns: unknown, where: string): object[] {
  if (!Array.isArray(columns)) throw new DescriptionError(`"columns" of ${where} is a list, because the columns have an order: [{ field: 'part', heading: 'Part number' }]. This is ${inWords(columns)}.`)
  return columns.map((column) => {
    if (!isGroup(column)) throw new DescriptionError(`A column of ${where} is { field: 'part', heading: 'Part number' }. This is ${inWords(column)}.`)
    only(column, `A column of ${where}`, ['field', 'heading'])
    return said({ field: column.field, heading: column.heading })
  })
}

const BLOCKS = { heading: ['heading', 'level'], text: ['text'], figures: ['figures'], table: ['table', 'columns'], picture: ['picture', 'alt'] } as const
function blocksOf(blocks: unknown, step: string): object[] {
  if (!Array.isArray(blocks)) throw new DescriptionError(`"blocks" of ${step} is a list: [{ heading: 'Order {{order}}' }, { text: 'It is on its way.' }]. This is ${inWords(blocks)}.`)
  return blocks.map((block, index) => {
    const where = `The block ${index + 1} of ${step}`
    const kinds = isGroup(block) ? (Object.keys(BLOCKS) as Array<keyof typeof BLOCKS>).filter((kind) => block[kind] !== undefined) : []
    if (!isGroup(block) || kinds.length !== 1) throw new DescriptionError(`${where} is one of these: { heading: '…' }, { text: '…' }, { figures: [{ label: '…', value: '…' }] }, { table: 'lines', columns: [{ field: 'part' }] } or { picture: 'photo', alt: '…' }.`)
    const [kind] = kinds
    only(block, where, BLOCKS[kind!])
    if (kind === 'table') return said({ table: block.table, columns: columnsOf(block.columns, `the block ${index + 1} of ${step}`) })
    if (kind !== 'figures') return said({ ...block })
    if (!Array.isArray(block.figures)) throw new DescriptionError(`${where} has a list of figures: [{ label: 'Price', value: '{{price}} EUR' }]. This is ${inWords(block.figures)}.`)
    return { figures: block.figures.map((figure) => {
      if (!isGroup(figure)) throw new DescriptionError(`A figure of the block ${index + 1} of ${step} is { label: 'Price', value: '{{price}} EUR' }. This is ${inWords(figure)}.`)
      only(figure, `A figure of the block ${index + 1} of ${step}`, ['label', 'value'])
      return said({ label: figure.label, value: figure.value })
    }) }
  })
}

/** The fields of a step `writeFile`, as they stand in its workflow. */
export function writtenFields(id: string, what: Record<string, unknown>, compiler: Compiler): object {
  needs(what, 'name')
  const { name, content, blocks, rows, columns, value, shape, amounts, layout, with: data, as, html, language } = what
  const step = `the step "${id}"`
  const ways = WAYS.filter((way) => what[way] !== undefined)
  if (ways.length !== 1) throw new DescriptionError(`The step "${id}" writes a file in one way: { template: claimLetter }, { content: '# Claim' }, { blocks: [{ heading: 'Claim' }] }, { rows: list } or { value: list, shape: list({ part: 'text' }) }. ${ways.length === 0 ? 'None is there.' : `Here are ${ways.map((way) => `"${way}"`).join(' and ')}.`}`)
  if (content !== undefined && typeof content !== 'string') throw new DescriptionError(`"content" of the step "${id}" is a text in Markdown, with places such as {{order}} that "with" fills. This is ${inWords(content)}.`)
  if (data !== undefined && !isGroup(data)) throw new DescriptionError(`"with" of the step "${id}" holds the values by the name of their place: { order: w.input.order }. This is ${inWords(data)}.`)
  if (value !== undefined && shape === undefined) throw new DescriptionError(`The step "${id}" writes a value for another program, so "shape" says what that one expects: { value: w.input.order, shape: { id: 'text', total: 'decimal' } }.`)
  return said({
    name: templateText(name, `"name" of the step "${id}"`),
    template: what.template === undefined ? undefined : compiler.use(what.template as Ref<TemplateEntry>, `the template of the step "${id}"`, 'templates').id,
    content,
    blocks: blocks === undefined ? undefined : blocksOf(blocks, step),
    rows: rows === undefined ? undefined : expressionText(rows, `"rows" of the step "${id}"`),
    columns: columns === undefined ? undefined : columnsOf(columns, step),
    value: value === undefined ? undefined : passedOn(value, `"value" of ${step}`),
    shape: shape === undefined ? undefined : dataOf(shape as FieldSpec),
    amounts,
    layout,
    with: data === undefined ? undefined : passedOn(data, `"with" of the step "${id}"`),
    as,
    html: pageRulesOf(html, `"html" of ${step}`),
    language,
  })
}

/** The shape of what the step gives. */
export const givenByWriting = (as: unknown): Fields => ({ file: 'text', name: 'text', version: 'integer', ...(as === 'pdf' && { madeFrom: 'text' }) })
