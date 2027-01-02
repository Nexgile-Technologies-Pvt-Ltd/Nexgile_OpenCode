/**
 * What a package says about data, in words that leave nothing out: an input, an output, the fields of an object, a form for a person, and
 * the limit of an action. The page of an entry of the business map and the side page of a step show them, and a person approves by both.
 */
import type { TFunction } from 'i18next'
import type { Json } from '@nexgile/agent-spec/expr'
import { formatLanguageName } from '../format'
import * as v from './changes/values'
import type { Phrase, Speaker } from './changes/values'
import type { Column } from './reshape/recipes'
import { expressionWords, fixedCondition, type StepTitles } from './words'

type Fields = { [name: string]: Json | undefined }
const fieldsOf = (value: Json | undefined): Fields => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {})
const itemsOf = (value: Json | undefined): readonly Json[] => (Array.isArray(value) ? value : [])
const textOf = (value: Json | undefined): string => (typeof value === 'string' ? value : '')
const sentences = (parts: readonly string[]): string => parts.filter((part) => part !== '').join(' ')

const ENDS = { atLeast: 'studio.words.data.atLeast', atMost: 'studio.words.data.atMost', notBefore: 'studio.words.data.notBefore', notAfter: 'studio.words.data.notAfter' } as const
type Bound = [value: Json | undefined, phrase: Phrase, end: keyof typeof ENDS]
const boundWords = (bounds: readonly Bound[], say: Speaker): string[] =>
  bounds.filter(([bound]) => bound !== undefined).map(([bound, phrase, end]) => say.t(ENDS[end], { value: phrase(bound, say) }))

const typeWords: Phrase = (value, say) => {
  const { enum: choices, format } = fieldsOf(value)
  if (!Array.isArray(choices)) return v.dataType(value, say)
  return format === undefined ? v.cell(choices, say) : `${v.cell(choices, say)} (${v.dataType(value, say)})`
}
/** Everything about a value except its type and what is inside it: how small and how large it may be, and what somebody wrote about it. */
function detailWords(value: Json | undefined, say: Speaker): string {
  const { title, description, nullable, minimum, maximum, minLength, maxLength, minItems, maxItems, from_person, currency_field, sent_as, types, max_bytes, reading, database, column, written: way, kept_in: kept, rate, tax, unit, unit_field, ignore_changes, personal, also, agents_may, examples, value_words } = fieldsOf(value)
  return sentences([
    ...boundWords([
      [minimum, v.bound, 'atLeast'], [maximum, v.bound, 'atMost'],
      [minLength, v.count('characters'), 'atLeast'], [maxLength, v.count('characters'), 'atMost'],
      [minItems, v.count('items'), 'atLeast'], [maxItems, v.count('items'), 'atMost'],
      [max_bytes, v.bytes, 'atMost'],
    ], say),
    from_person === undefined ? '' : say.t('studio.words.data.fromPerson', { field: v.word('ofPerson')(from_person, say) }),
    types === undefined ? '' : say.t('studio.words.data.fileTypes', { types: v.names(types, say) }),
    reading === undefined ? '' : say.t('studio.words.data.reading', { reading: v.word('reading')(reading, say) }),
    database === undefined ? '' : say.t('studio.words.data.database', { database: v.word('database')(database, say) }),
    nullable === true ? say.t('studio.words.data.nullable') : '',
    currency_field === undefined ? '' : say.t('studio.words.data.currencyField', { field: v.plain(currency_field, say) }),
    kept === undefined ? '' : say.t('studio.words.data.kept', { value: v.word('keptIn')(kept, say) }),
    rate === undefined ? '' : say.t('studio.words.data.rate', { value: v.rateOfRow(rate, say) }),
    tax === undefined ? '' : say.t(`studio.words.data.tax.${tax}`),
    unit === undefined ? '' : say.t('studio.words.data.unit', { unit: v.plain(unit, say) }),
    unit_field === undefined ? '' : say.t('studio.words.data.unitField', { field: v.plain(unit_field, say) }),
    textOf(title) && say.t('studio.words.data.titled', { title: textOf(title) }),
    textOf(description),
    personal === true ? say.t('studio.words.data.personal') : '',
    column === undefined ? '' : say.t('studio.words.data.column', { column: v.plain(column, say) }),
    way === undefined ? '' : say.t('studio.words.data.written', { day: v.word('writtenDay')(way, say) }),
    sent_as === undefined ? '' : say.t('studio.words.data.sentAs', { form: v.word('sentAs')(sent_as, say) }),
    ignore_changes === true ? say.t('studio.words.data.ignoreChanges') : '',
    agents_may === undefined ? '' : agents_may === 'never' ? say.t('studio.words.data.agentsNever') : say.t('studio.words.data.agentsMay', { rights: v.rights(agents_may, say) }),
    also === undefined ? '' : say.t('studio.words.data.also', { words: v.names(also, say) }),
    examples === undefined ? '' : say.t('studio.words.data.examples', { values: v.names(examples, say) }),
    ...itemsOf(value_words).map((one) => `${v.wordOfValues(one, say)}.`),
  ])
}
/** One line for a value, and one for each that is inside it: "sku of each of lines: text." */
function valueLines(name: string, value: Json | undefined, isOptional: boolean, say: Speaker): string[] {
  return [
    sentences([say.t(isOptional ? 'studio.words.data.fieldOptional' : 'studio.words.data.field', { name, type: typeWords(value, say) }), detailWords(value, say)]),
    ...insideLines(value, say, say.t('studio.words.data.eachOf', { list: name }), (field) => say.t('studio.words.data.fieldOf', { field, of: name })),
  ]
}
/** What is in a list, and the fields of a value that has some. A field that is not in `required` can be left out. */
function insideLines(value: Json | undefined, say: Speaker, item: string, nameOf: (field: string) => string): string[] {
  const { items, properties, required } = fieldsOf(value)
  const needed = new Set(itemsOf(required))
  return [
    ...(items === undefined ? [] : valueLines(item, items, false, say)),
    ...Object.entries(fieldsOf(properties)).flatMap(([name, field]) => valueLines(nameOf(name), field, !needed.has(name), say)),
  ]
}

/** Each field of a business object. */
export const objectLines = (fields: Json | undefined, say: Speaker): string[] => Object.entries(fieldsOf(fields)).flatMap(([name, field]) => valueLines(name, field, false, say))

/** An input or an output: each field with its name, what it is, and all that holds for it. */
export function shapeLines(value: Json | undefined, say: Speaker): string[] {
  const inside = insideLines(value, say, say.t('studio.words.data.eachItem'), (name) => name)
  // that an input has fields goes without saying
  const type = inside.length === 0 || fieldsOf(value).type !== 'object' ? typeWords(value, say) : ''
  return [type, detailWords(value, say), ...inside].filter((line) => line !== '')
}

const CELLS: Readonly<Record<string, string>> = { text: 'studio.words.cell.text', whole: 'studio.words.cell.whole', decimal: 'studio.words.cell.decimal', date: 'studio.words.cell.date', time: 'studio.words.cell.time', boolean: 'studio.words.cell.boolean' }
function cellsOf(t: TFunction, field: string, by: 'column' | 'columnAt', from: string, type: string, isOptional: boolean): string {
  const words = by === 'column' ? t('studio.canvas.result.column', { field, heading: from, type }) : t('studio.canvas.result.columnAt', { field, column: from, type })
  return isOptional ? t('studio.canvas.result.mayBeEmpty', { column: words }) : words
}
/** One column of the form for the rows of a file. */
export const columnWords = (t: TFunction, { field, by, from, type, optional }: Column): string => cellsOf(t, field, by === 'column' ? 'columnAt' : 'column', by === 'column' ? from.trim().toUpperCase() : from.trim(), t(CELLS[type]!), optional)

/** The rows of a file: which sheet, and where each field comes from. */
function rowsWords(result: Fields, file: string, say: Speaker): string {
  const { sheet, header, language, columns, where: only } = result
  const where = [
    sheet === undefined ? say.t('studio.canvas.result.sheetFirst') : typeof sheet === 'number' ? say.t('studio.canvas.result.sheetAt', { number: sheet }) : say.t('studio.canvas.result.sheet', { sheet: v.plain(sheet, say) }),
    header === undefined ? '' : say.t('studio.canvas.result.header', { number: v.plain(header, say) }),
    language === undefined ? '' : say.t('studio.canvas.result.language', { language: formatLanguageName(v.plain(language, say)) }),
    ...Object.entries(fieldsOf(only)).map(([field, is]) => say.t('studio.canvas.result.where', { field, value: typeof is === 'string' ? expressionWords(say.t, is, say.titles) : v.any(is, say) })),
  ]
  const lines = Object.entries(fieldsOf(columns)).map(([field, one]) => {
    const { heading = field, column, type = 'text', optional } = fieldsOf(one)
    return cellsOf(say.t, field, column === undefined ? 'column' : 'columnAt', v.plain(column ?? heading, say), Object.hasOwn(CELLS, String(type)) ? say.t(CELLS[String(type)]!) : v.plain(type, say), optional === true)
  })
  return say.t('studio.canvas.result.rows', { file, where: where.filter((one) => one !== '').join(', '), columns: lines.join('; ') })
}

/** One result of a step `data`: its value, what it takes out of each item, the rows of a file, or a value and the shape that it has to have. */
export function resultWords(value: Json | undefined, say: Speaker): string {
  const said = (one: Json | undefined): string => {
    if (typeof one !== 'string' || one === '') return v.any(one, say)
    return v.yesNo(fixedCondition(one) ?? expressionWords(say.t, one, say.titles), say)
  }
  const { each, fields, only, value: inside, schema, rows_of: file } = fieldsOf(value)
  if (file !== undefined) return rowsWords(fieldsOf(value), said(file), say)
  if (each !== undefined) {
    return say.t(only === true ? 'studio.canvas.result.only' : 'studio.canvas.result.each', { list: said(each), fields: Object.entries(fieldsOf(fields)).map(([name, one]) => `${name} = ${said(one)}`).join('; ') })
  }
  return schema !== undefined ? say.t('studio.canvas.result.shaped', { value: said(inside), shape: shapeLines(schema, say).join(' ') }) : said(value)
}

/** One field of a form: "Which one (has to be filled in): one of these: The X (x), The Y (y). Take one." */
export function formLine(value: Json, say: Speaker): string {
  const { label, kind, required, help, options, min, max, max_length, max_bytes, types, reading } = fieldsOf(value)
  const name = required === true ? say.t('studio.canvas.required', { label: textOf(label) }) : textOf(label)
  if (typeof kind !== 'string') return name
  return sentences([
    say.t('studio.words.data.field', { name, type: Array.isArray(options) ? say.t('studio.words.data.choice', { choices: v.choices(options, say) }) : v.word('form')(kind, say) }),
    ...boundWords([[min, v.bound, kind === 'date' ? 'notBefore' : 'atLeast'], [max, v.bound, kind === 'date' ? 'notAfter' : 'atMost'], [max_length, v.count('characters'), 'atMost'], [max_bytes, v.bytes, 'atMost']], say),
    types === undefined ? '' : say.t('studio.words.data.fileTypes', { types: v.names(types, say) }),
    reading === undefined ? '' : say.t('studio.words.data.reading', { reading: v.word('reading')(reading, say) }),
    textOf(help),
  ])
}

/** Each limit of an action, and which value it adds up. The speaker is one for an action: the value is one that the action gets. */
export const limitLines = (value: Json | undefined, say: Speaker): string[] =>
  (Array.isArray(value) ? value : [value]).map((one) => {
    const { sum_of } = fieldsOf(one)
    return sentences([v.limit(one, say), typeof sum_of === 'string' ? say.t('studio.words.limit.adds', { value: v.any(sum_of, say) }) : ''])
  })
