/**
 * Writes the examples and the lists of fields of docs/agents/package-format.md:
 *
 *   bun packages/agent-spec/scripts/format-page.ts           # write the page
 *   bun packages/agent-spec/scripts/format-page.ts --check   # exit 1 when the page is old
 *
 * Between `<!-- example: refund/agents/letter-reader.yaml -->` and `<!-- end -->` stands that file of fixtures/v1. Between
 * `<!-- fields: agents -->` and `<!-- end -->` stands every field of that kind with the sentence of its schema. Write everything else by
 * hand.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import * as format from '../src/schema/index.ts'

const root = resolve(import.meta.dir, '../../..')
const page = join(root, 'docs/agents/package-format.md')
const fixtures = join(root, 'packages/agent-spec/fixtures/v1')

type Schema = z.core.$ZodType
type Def = { type: string; shape?: Record<string, Schema>; element?: Schema; valueType?: Schema; options?: Schema[]; getter?: () => Schema; innerType?: Schema; values?: unknown[]; entries?: Record<string, string>; format?: string }
const defOf = (schema: Schema) => schema._zod.def as unknown as Def
/** A schema with a sentence of its own (`Data.describe(…)`) is a copy: the name of a kind of data is the one of its parent. */
const idOf = (schema: Schema): string | undefined => (z.globalRegistry.get(schema) as { id?: string } | undefined)?.id ?? (schema._zod.parent ? idOf(schema._zod.parent as Schema) : undefined)
const metaOf = (schema: Schema) => ({ ...z.globalRegistry.get(schema), id: idOf(schema) }) as { id?: string; description?: string; format?: string }

/** What other sections of the page describe. */
const SECTIONS: Record<string, string> = {
  Data: '[shape](#shapes-of-data)',
  ObjectData: '[shape](#shapes-of-data) of the type `object`',
  ActionInput: '[shape](#shapes-of-data) of the type `object`, in which a text can be [the person](#the-person-in-an-action)',
  Step: '[step](#the-kinds-of-steps)',
  Source: '[source](#what-every-entry-says)',
  Validity: '[days](#what-every-entry-says)',
  Approved: '[approval of the entry](#what-every-entry-says)',
  KeyRule: '[key rule](#key-rules)',
  KeyReading: '[key rule](#key-rules)',
  Limit: '[limit](#limits)',
  Approval: '[approval](#approvals)',
  Check: '[check](#the-check)',
  ReadCall: '[call](#calls)',
  ActionCall: '[call](#calls)',
  JudgeCheck: '[check by a program](#checks-by-a-program)',
}

const open = (schema: Schema): Schema => {
  const def = defOf(schema)
  if (metaOf(schema).id !== undefined) return schema
  if (def.type === 'optional' || def.type === 'nullable') return open(def.innerType!)
  if (def.type === 'lazy') return open(def.getter!())
  return schema
}
const nullable = (schema: Schema): boolean => defOf(schema).type === 'nullable' || (defOf(schema).type === 'optional' && nullable(defOf(schema).innerType!))

function kind(schema: Schema): string {
  const inner = open(schema)
  const { id, format: textFormat } = metaOf(inner)
  if (id !== undefined && SECTIONS[id]) return SECTIONS[id]
  const def = defOf(inner)
  const orNull = nullable(schema) ? ' or `null`' : ''
  switch (def.type) {
    case 'enum':
      return `${Object.values(def.entries!).map((value) => `\`${value}\``).join(', ')}${orNull}`
    case 'literal':
      return `\`${String(def.values![0])}\``
    case 'boolean':
      return `\`true\`, \`false\`${orNull}`
    case 'number':
      return `${def.format === undefined ? '' : 'whole '}number${orNull}`
    case 'array':
      return `list: ${kind(def.element!)}`
    case 'record':
      return `by name: ${kind(def.valueType!)}`
    case 'object':
      return 'fields'
    case 'union': {
      const kinds = [...new Set(def.options!.map(kind))]
      return kinds.join(' or ')
    }
    case 'unknown':
      return 'any value'
    default:
      return `${textFormat === 'date' ? 'day' : textFormat === 'date-time' ? 'moment' : 'text'}${orNull}`
  }
}

interface Row { name: string; needed: boolean; kind: string; what: string }

function rows(shape: Record<string, Schema>, before = ''): Row[] {
  return Object.entries(shape).flatMap(([field, schema]) => {
    const name = `${before}${field}`
    const outer = defOf(schema)
    const needed = outer.type !== 'optional'
    const inner = open(schema)
    const what = metaOf(schema).description ?? metaOf(inner).description ?? metaOf(outer.innerType ?? inner).description ?? ''
    const row: Row = { name, needed, kind: kind(schema), what }
    if (metaOf(inner).id !== undefined && SECTIONS[metaOf(inner).id!]) return [row]
    const def = defOf(inner)
    if (def.shape) return [row, ...rows(def.shape, `${name}.`)]
    if (def.type === 'array' || def.type === 'record') {
      const item = open((def.element ?? def.valueType)!)
      const itemDef = defOf(item)
      const inside = `${name}${def.type === 'array' ? '[]' : '.<name>'}.`
      if (!(metaOf(item).id !== undefined && SECTIONS[metaOf(item).id!]) && itemDef.shape) return [row, ...rows(itemDef.shape, inside)]
      // A result of a step `data`: a text, or one of two groups of fields
      if (name === 'results') return [row, ...itemDef.options!.map(open).filter((option) => defOf(option).shape).flatMap((option) => rows(defOf(option).shape!, inside))]
    }
    if (def.type === 'union') {
      const groups = def.options!.map(open).filter((option) => !SECTIONS[idOf(option) ?? ''] && defOf(option).shape)
      return [row, ...groups.flatMap((group) => rows(defOf(group).shape!, `${name}.`))]
    }
    return [row]
  })
}

const cell = (text: string) => text.replaceAll('|', '\\|').replaceAll('\n', ' ').replace(/</g, '&lt;')

function table(list: Row[], part = ''): string {
  const needed = (row: Row) => { const other = NEEDED_WITHOUT[`${part} ${row.name}`]; return row.needed ? 'yes' : other ? `yes, without \`${other}\`` : '' }
  return ['| Field | Needed | What stands there | Meaning |', '| --- | --- | --- | --- |', ...list.map((row) => `| \`${row.name}\` | ${needed(row)} | ${row.kind.replaceAll('|', '\\|')} | ${cell(row.what)} |`)].join('\n')
}

const shapeOf = (schema: Schema) => defOf(open(schema)).shape!
const withoutFields = (list: Row[], names: readonly string[]) => list.filter((row) => !names.includes(row.name.split('.')[0]!))
/** A part of a thing has the fields of a key rule right beside its key. They have a list of their own. */
const withoutRule = (list: Row[]) => list.filter((row) => !Object.keys(format.keyReadingFields).some((field) => row.name.replace('[]', '.').startsWith(`in.<name>.${field}`) && !row.name.startsWith('in.<name>.fields')))
const kindOf = (option: Schema) => String(defOf(shapeOf(option).kind!).values![0])
/** A field that is only needed as long as another one is not there. */
const NEEDED_WITHOUT: Record<string, string> = { 'links from.object': 'from.thing', 'links from.fields': 'from.thing', 'links to.object': 'to.thing', 'links to.fields': 'to.thing', 'numbers object': 'thing' }
const ENTRY = ['id', 'title', 'description', ...Object.keys(format.entryFields)]

/** One list for the fields that all forms have, one for those that several have, and one for each form with the rest. */
function forms(union: Schema, all: string): string {
  const options = defOf(open(union)).options!.map((option) => ({ name: kindOf(option), rows: rows(shapeOf(option)).filter((row) => row.name !== 'kind') }))
  const line = (row: Row) => JSON.stringify(row)
  const used = new Map<string, { row: Row; by: string[] }>()
  for (const { name, rows: list } of options) for (const row of list) used.set(line(row), { row, by: [...(used.get(line(row))?.by ?? []), name] })
  const shared = [...used.values()]
  const everywhere = shared.filter(({ by }) => by.length === options.length).map(({ row }) => row)
  const several = shared.filter(({ by }) => by.length >= 3 && by.length < options.length)
  const parts = everywhere.length === 0 ? [all] : [`${all}\n\n${table(everywhere)}`]
  const groups = new Map<string, Row[]>()
  for (const { row, by } of several) groups.set(by.join(' '), [...(groups.get(by.join(' ')) ?? []), row])
  for (const [by, list] of groups) parts.push(`For ${by.split(' ').map((name) => `\`${name}\``).join(', ')}:\n\n${table(list)}`)
  for (const { name, rows: list } of options) {
    const own = list.filter((row) => used.get(line(row))!.by.length < 3)
    parts.push(own.length === 0 ? `**\`kind: ${name}\`** has no other fields.` : `**\`kind: ${name}\`**\n\n${table(own)}`)
  }
  return parts.join('\n\n')
}

/** The lists that the page can ask for. */
function fields(name: string): string {
  if (name === 'entry') return table(rows({ ...format.entryHead, ...format.entryFields }).concat(rows(shapeOf(format.SourceSchema), 'source.'), rows(shapeOf(format.ValiditySchema), 'valid.'), rows(shapeOf(format.ApprovedSchema), 'approved.')))
  if (name === 'steps') return forms(format.StepSchema as unknown as Schema, 'Every step has `kind` and these fields:')
  if (name === 'triggers') return forms(format.TriggerSchema as unknown as Schema, 'Every start has `kind` and these fields:')
  if (name === 'form') return forms(format.FormFieldSchema as unknown as Schema, 'Every field of a form has `kind` and these fields:')
  if (name === 'judge-check') return forms(format.JudgeCheckSchema as unknown as Schema, 'Every check has `kind`.')
  const single: Record<string, Schema> = {
    'key-rule': format.KeyReadingSchema,
    limit: format.SumLimitSchema,
    count: format.CountLimitSchema,
    approval: format.NeededApprovalSchema,
    check: format.CheckSchema,
    'http-call': format.HttpActionCallSchema,
    'tool-call': format.ToolCallSchema,
    'skill-call': format.SkillReadCallSchema,
    'table-call': format.TableReadCallSchema,
    'query-call': format.QueryReadCallSchema,
    'question-call': format.QuestionReadCallSchema,
    'search-call': format.SearchReadCallSchema,
    'facts-call': format.FactsReadCallSchema,
    'ask-facts-call': format.AskFactsReadCallSchema,
    'ask-web-call': format.AskWebReadCallSchema,
    'record-call': format.RecordActionCallSchema,
    'function-call': format.FunctionCallSchema,
    'files-call': format.FilesReadCallSchema,
    'fetch-call': format.FetchFileCallSchema,
    'put-call': format.PutFileCallSchema,
    'make-folder-call': format.MakeFolderCallSchema,
    'remove-file-call': format.RemoveFileCallSchema,
    'app-call': format.AppReadCallSchema,
    table: format.TableSchema,
    'test-documents': format.TestDocumentSchema,
    'test-base-documents': format.TestBaseDocumentSchema,
    file: format.TestFileSchema,
  }
  if (single[name]) return table(rows(shapeOf(single[name])))
  const part = format.PACKAGE_PARTS[name as format.PartName]
  if (!part) throw new Error(`docs/agents/package-format.md asks for the fields of "${name}", which this script does not know`)
  const list = name === 'things' ? withoutRule(rows(shapeOf(part.schema))) : rows(shapeOf(part.schema))
  // the text of a word is its title, and what it means is its description
  const ofEntry = name === 'words' ? ENTRY.filter((field) => field !== 'title' && field !== 'description') : ENTRY
  return table(['objects', 'links', 'things', 'words', 'matches', 'reads', 'rules', 'actions', 'numbers', 'examples'].includes(name) ? withoutFields(list, ofEntry) : list, name)
}

function limits(): string {
  const names: [keyof typeof format.PACKAGE_LIMITS, string][] = [
    ['files', 'Files in a package'], ['fileBytes', 'Bytes of one file'], ['packageBytes', 'Bytes of all files'], ['agents', 'Agents'], ['workflows', 'Workflows'], ['entries', 'Objects, links, things, words, matches, reads, rules, actions, numbers and examples, each'],
    ['steps', 'Steps of a workflow, with those inside others'], ['branches', 'Branches of a step'], ['rounds', 'Rounds of `repeat`'], ['id', 'Characters of an id'], ['title', 'Characters of a title'], ['instructions', 'Characters of instructions'],
    ['expression', 'Characters of an expression'], ['template', 'Characters of a text with `${…}`'], ['tools', 'Tools of an agent'], ['fields', 'Fields of an object, an input or an output'], ['rows', 'Rows of a decision table'], ['readRows', 'Rows that one read asks for'], ['tables', 'Files with rows of tables'],
    ['templates', 'Templates of files'], ['writtenContent', 'Characters of the text of a file that a step writes'], ['otherNames', 'Other words for a table, a column or a number'], ['exampleValues', 'Example values of a column'], ['valueWords', 'Words for the values of a column'], ['roleRows', 'Roles with rows of a table'], ['partsOfThing', 'Parts of a thing'], ['keyParts', 'Fields of a key'], ['keyValues', 'Lines of the table of a key rule'],
  ]
  return ['| What | At most |', '| --- | --- |', ...names.map(([name, words]) => `| ${words} | ${format.PACKAGE_LIMITS[name].toLocaleString('en-US')} |`)].join('\n')
}

function example(path: string): string {
  const text = readFileSync(join(fixtures, path), 'utf8').replaceAll('\r\n', '\n').trimEnd()
  const language = path.endsWith('.yaml') ? 'yaml' : path.endsWith('.md') ? 'markdown' : ''
  return `\`\`\`${language}\n${text}\n\`\`\``
}

/** The page with everything between its marks written again. */
export function writtenPage(text: string): string {
  return text.replace(/(<!-- (example|fields|limits)(?:: ([^ ]+))? -->\n)[\s\S]*?(<!-- end -->)/g, (_, start: string, what: string, name: string | undefined, end: string) => {
    const content = what === 'example' ? example(name!) : what === 'limits' ? limits() : fields(name!)
    return `${start}\n${content}\n\n${end}`
  })
}

export const readPage = () => readFileSync(page, 'utf8').replaceAll('\r\n', '\n')

if (import.meta.main) {
  const before = readPage()
  const after = writtenPage(before)
  if (process.argv.includes('--check')) {
    if (before !== after) {
      console.error('docs/agents/package-format.md is old. Run: bun packages/agent-spec/scripts/format-page.ts')
      process.exit(1)
    }
    console.log('The page is up to date.')
  } else {
    writeFileSync(page, after)
    console.log(before === after ? 'Nothing changed.' : 'Written: docs/agents/package-format.md')
  }
}
