/**
 * What an editor can offer while somebody writes a file of a package (STU-6): the fields and the values that the format has at this place,
 * the names of the things in the package, and what an expression can refer to. And what a field means, for the pointer that rests on it.
 *
 *   const found = hintsAt(files, 'workflows/refund.yaml', text, offset)
 *   found?.hints                              // [{ label: 'kind', kind: 'field', insert: 'kind: ', … }, …], written over found.from to found.to
 *
 * `files` is the package. `text` is the open file as it stands in the editor, which may be no YAML at that moment. Everything comes from
 * the same schemas and the same list of places as the check, so what is offered is what the check takes.
 */
import type { KnownSystems } from '../apps/index.ts'
import { partOfPath, PACKAGE_PARTS, type ProblemPath } from '../schema/index.ts'
import { splitMarkdown, type PackageFiles } from '../files/read.ts'
import { isKeptWord } from '../expr/index.ts'
import { NUMBER_HELP, ROW_HELP } from '../meanings/index.ts'
import { at, Here, listAt, textAt, withText } from './here.ts'
import { isFields, schemasAt, type JsonSchema } from './json-schema.ts'
import { columnsAt, fieldNamesAt, namesAt, namesInPolicy, type Name } from './names.ts'
import { placeAt, type Place } from './place.ts'
import { around, fits, FUNCTIONS, type Referred } from './references.ts'
import { aboutInScript, hintsInScript } from './scripts.ts'

export { jsonSchemaOf } from './json-schema.ts'

/** What a value is, for one word beside a hint. */
export type HintType = 'text' | 'whole' | 'decimal' | 'money' | 'date' | 'time' | 'boolean' | 'list' | 'group' | 'any'

export interface Hint {
  label: string
  kind: 'field' | 'value' | 'name' | 'reference' | 'function'
  /** What is written, when it is more than the label. */
  insert?: string
  /** What a person calls the thing with this name, or how a function is used. */
  title?: string
  /** What it means, in one or two sentences. */
  about?: string
  type?: HintType
  isRequired?: boolean
  /** The value may be missing in a run. */
  isOptional?: boolean
  /** It fits this place better than the others. */
  isBest?: boolean
  /** Behind it stands something that has hints of its own. */
  goesOn?: boolean
}
export interface Hints {
  from: number
  to: number
  hints: Hint[]
}

const TYPES: Readonly<Record<string, HintType>> = { string: 'text', integer: 'whole', number: 'whole', boolean: 'boolean', array: 'list', object: 'group' }
function typeOf(schemas: readonly JsonSchema[]): HintType {
  const types = new Set(schemas.map(({ type }) => TYPES[type ?? ''] ?? 'any'))
  return types.size === 1 ? [...types][0]! : 'any'
}

/** A text as YAML takes it: `yes` and `12` would be read as something else. */
function written(value: unknown): string {
  if (typeof value !== 'string') return String(value)
  return /^[A-Za-z][\w./-]*(?::[\w./-]+)*$/.test(value) && !/^(?:true|false|null|yes|no|on|off)$/i.test(value) ? value : JSON.stringify(value)
}

const TIME_ZONES = () => Intl.supportedValuesOf('timeZone')
const CURRENCIES = () => Intl.supportedValuesOf('currency')

class Writer {
  /** The columns before the word, so that what is inside begins two further on. */
  private readonly column: number
  /** Nothing stands before the word in its line, except the "- " of a list. */
  private readonly ownLine: boolean
  readonly inQuotes: boolean

  private readonly place: Place

  constructor(text: string, place: Place, from: number) {
    this.place = place
    const start = text.lastIndexOf('\n', from - 1) + 1
    const before = text.slice(start, from)
    this.ownLine = /^[ \t]*(?:- +)*$/.test(before)
    this.column = this.ownLine ? before.length : /^[ \t]*(?:- +)*/.exec(before)![0].length
    this.inQuotes = /["']/.test(text[from - 1] ?? '')
  }

  /** The name of a field, and the beginning of what it holds. */
  field(name: string, schemas: readonly JsonSchema[]): string {
    const { inFlow, hasColon } = this.place
    if (hasColon) return name
    const types = new Set(schemas.map(({ type }) => type))
    if (inFlow || types.size !== 1) return `${name}: `
    if (types.has('object')) return `${name}:\n${' '.repeat(this.column + 2)}`
    return types.has('array') ? `${name}:\n${' '.repeat(this.column + 2)}- ` : `${name}: `
  }

  /** Something inside a field whose line holds only its name: it goes to a line of its own. */
  inside(insert: string, isItem: boolean): string {
    const item = isItem ? '- ' : ''
    if (this.ownLine) return item + (isItem ? insert.replaceAll('\n', '\n  ') : insert)
    const indent = ' '.repeat(this.column + 2)
    return `\n${indent}${item}${insert.replaceAll('\n', `\n  ${isItem ? '  ' : ''}`)}`
  }

  value(value: unknown): string {
    return this.inQuotes && typeof value === 'string' ? value : written(value)
  }

  /** `${…}` for a whole value. Between brackets YAML would take its "{" for the beginning of a group. */
  reference(name: string): string {
    const reference = `\${${name}}`
    return this.place.inFlow && !this.inQuotes ? JSON.stringify(reference) : reference
  }
}

/** The fields that a group can still get, those that it needs first. */
function fieldHints(here: Here, schemas: readonly JsonSchema[], path: ProblemPath, writer: Writer): Hint[] {
  const there = at(here.file, path)
  const has = (name: string) => isFields(there) && Object.hasOwn(there, name)
  // The text of a skill stands below its head
  const names = [...new Set(schemas.flatMap(({ properties = {} }) => Object.keys(properties)))].filter((name) => !has(name) && !(here.part === 'skills' && name === 'body'))
  const own = names.map((name): Hint => {
    const inner = schemasAt(here.part, here.file, [...path, name])
    // The format lets `with` away, and what the step uses does not
    const isRequired = schemas.every(({ required = [] }) => required.includes(name)) || (fieldNamesAt(here, [...path, name]) ?? []).some((one) => one.isRequired)
    return { label: name, kind: 'field', insert: writer.field(name, inner), about: inner.find(({ description }) => description)?.description, type: typeOf(inner), ...(isRequired && { isRequired }), goesOn: true }
  })
  const others = (fieldNamesAt(here, path) ?? []).filter(({ name }) => !has(name) && !names.includes(name)).map(({ name, title, about, isRequired }): Hint => (
    { label: name, kind: 'field', insert: writer.field(name, []), title, about, ...(isRequired && { isRequired }), goesOn: true }))
  return [...own, ...others].sort((a, b) => Number(b.isRequired ?? false) - Number(a.isRequired ?? false))
}

const nameHint = (writer: Writer) => ({ name, title, about }: Name): Hint => ({ label: name, kind: 'name', insert: writer.value(name), title, about })

const TYPE_OF_EXPR = { text: 'text', whole: 'whole', decimal: 'decimal', money: 'money', boolean: 'boolean', date: 'date', time: 'time', list: 'list', object: 'group', unknown: 'any' } as const
const referenceHint = ({ name, type, isOptional }: Referred, insert: string, isBest: boolean): Hint => ({ label: name, kind: 'reference', insert, type: TYPE_OF_EXPR[type.kind], ...(isOptional && { isOptional }), ...(isBest && { isBest }) })

/** The values that one place can have. */
function valueHints(here: Here, schemas: readonly JsonSchema[], path: ProblemPath, writer: Writer): Hint[] {
  const hints: Hint[] = []
  // Without a schema the kind of the step is missing or wrong: the name of the field says enough
  const fitsPattern = (name: string) => schemas.length === 0 || schemas.some(({ type, pattern }) => type === 'string' && (pattern === undefined || new RegExp(pattern, 'u').test(name)))
  hints.push(...(namesAt(here, path) ?? []).filter(({ name }) => fitsPattern(name)).map(nameHint(writer)))
  for (const { type, enum: values, const: only, description } of schemas) {
    const all = only === undefined ? (values ?? (type === 'boolean' ? [true, false] : type === 'null' ? [null] : [])) : [only]
    for (const value of all) if (!hints.some(({ label }) => label === String(value))) hints.push({ label: String(value), kind: 'value', insert: writer.value(value), ...(only === undefined && description !== undefined && { about: description }) })
  }
  // The other kinds of steps, while the fields of the old kind are still there
  const isKnown = new Set(hints.map(({ label }) => label))
  for (const { const: only } of schemasAt(here.part, here.file, path, true)) if (typeof only === 'string' && !isKnown.has(only) && !hints.some(({ label }) => label === only)) hints.push({ label: only, kind: 'value', insert: writer.value(only) })
  if (hints.length > isKnown.size) for (const hint of hints) if (isKnown.has(hint.label)) hint.isBest = true
  const last = path.at(-1)
  if (last === 'time_zone' || last === 'currency') for (const name of last === 'currency' ? CURRENCIES() : TIME_ZONES()) if (fitsPattern(name)) hints.push({ label: name, kind: 'value', insert: writer.value(name) })
  // What the input of something else takes: the format of the package says nothing about it
  const { into, references } = around(here, path) ?? { into: null, references: [] }
  if (into?.type === 'boolean') for (const value of ['true', 'false']) hints.push({ label: value, kind: 'value' })
  if (into?.type === 'string') for (const value of into.enum ?? []) hints.push({ label: value, kind: 'value', insert: writer.value(value) })
  if (into) hints.push(...references.filter((one) => fits(one, into)).map((one) => referenceHint(one, writer.reference(one.name), one.name.endsWith(`.${last}`))))
  return hints
}

const REFERENCE = /\$\{\s*([^${}\n]*)$/
const WORD = /[A-Za-z_]*$/

/** Inside a condition over rows, or a formula: the columns by their bare names, and what a database can do with them. */
function inRows(here: Here, place: Place, text: string, offset: number): Hints | null {
  const found = columnsAt(here, place.path)
  if (!found) return null
  const open = REFERENCE.exec(text.slice(place.from, offset))
  if (open) {
    const rest = /^[\w.-]*/.exec(text.slice(offset))![0]
    const close = text[offset + rest.length] === '}' ? '' : '}'
    const person = found.hasPerson ? ([['person.email', 'The address of the person who asks.'], ['person.id', 'The name under which the area knows the person who asks.']] as const) : []
    return { from: offset - open[1]!.length, to: offset + rest.length, hints: person.map(([name, about]) => ({ label: name, kind: 'reference', insert: name + close, type: 'text', about })) }
  }
  const word = /\w*$/.exec(text.slice(place.from, offset))![0]
  const columns = found.columns.map(({ name, title, about }): Hint => ({ label: name, kind: 'name', insert: isKeptWord(name) ? `\${row.${name}}` : name, title, about }))
  const functions = Object.entries(found.isFormula ? { ...NUMBER_HELP, ...ROW_HELP } : ROW_HELP).map(([name, { usage, help }]): Hint => ({ label: name, kind: 'function', insert: `${name}(`, title: usage, about: help }))
  const words = ['and', 'or', 'not', 'true', 'false'].map((label): Hint => ({ label, kind: 'value' }))
  return { from: offset - word.length, to: offset, hints: [...columns, ...functions, ...words] }
}

/** Inside a text: behind `${`, and the functions of an expression. Null when it is an ordinary value. */
function inText(here: Here, place: Place, writer: Writer, text: string, offset: number): Hints | null | undefined {
  const rows = inRows(here, place, text, offset)
  if (rows) return rows
  const open = REFERENCE.exec(text.slice(place.from, offset))
  const found = around(here, place.path)
  if (open) {
    if (!found) return null
    const rest = /^[\w.-]*/.exec(text.slice(offset))![0]
    const close = text[offset + rest.length] === '}' ? '' : '}'
    const from = offset - open[1]!.length
    return { from, to: offset + rest.length, hints: found.references.map((one) => referenceHint(one, one.name + close, found.into !== null && fits(one, found.into))) }
  }
  if (found?.form !== 'expression') return undefined
  const word = WORD.exec(text.slice(place.from, offset))![0]
  // What is calculated needs quotes there around all of it
  if (place.inFlow && !writer.inQuotes) return { from: place.from, to: place.to, hints: found.references.map((one) => referenceHint(one, writer.reference(one.name), false)) }
  const functions = FUNCTIONS.map(({ name, usage, help }): Hint => ({ label: name, kind: 'function', insert: `${name}(`, title: usage, about: help }))
  const words = ['and', 'or', 'not', 'true', 'false'].map((label): Hint => ({ label, kind: 'value' }))
  return { from: offset - word.length, to: offset, hints: [...found.references.map((one) => referenceHint(one, `\${${one.name}}`, false)), ...functions, ...words] }
}

function inYaml(files: PackageFiles, part: Here['part'], id: string | undefined, text: string, offset: number, systems?: KnownSystems): Hints | null {
  // A name that is just begun, in the line above another field: only its colon makes it one
  const line = text.slice(text.lastIndexOf('\n', offset - 1) + 1, offset)
  const rest = /^[^\n]*/.exec(text.slice(offset))![0]
  const isBegun = /^[ \t]*(?:- +)*[^\s"'#{}[\],]*$/.test(line) && rest.trim() === ''
  const place = placeAt(isBegun ? `${text.slice(0, offset)}:${text.slice(offset)}` : text, offset)
  if (!place || (place.is === 'field' && place.isLong)) return null
  const here = new Here(files, part, id, place.file, systems)
  const { path, from, to } = place
  const writer = new Writer(text, place, from)
  const schemas = schemasAt(part, place.file, path)
  const groups = schemas.filter(({ type, properties, additionalProperties }) => type === 'object' && (properties || additionalProperties))
  const simple = schemas.filter(({ type }) => type !== 'object' && type !== 'array')
  // Where the format wants a value or a list, the word is one of them, although a colon behind it would make it a field
  // The answer of a system can be anything for the format, and the read says which fields it has
  const isAnything = schemas.every(({ type }) => type === undefined) && fieldNamesAt(here, path) !== null
  if (place.is === 'field' && (groups.length > 0 || schemas.length === 0 || isAnything)) return { from, to, hints: fieldHints(here, groups, path, place.hasColon && isBegun ? new Writer(text, { ...place, hasColon: false }, from) : writer) }

  // What is being typed counts as a text for the list of places, although it says nothing yet
  const typed = new Here(files, part, id, withText(place.file, path), systems)
  const inside = inText(typed, place, writer, text, offset)
  if (inside !== undefined) return inside
  if (place.isLong) return null
  const hints = valueHints(typed, simple, path, writer)
  // A group or a list, and nothing of it is there yet
  if (!place.inFlow && !writer.inQuotes) {
    if (groups.length > 0) hints.push(...fieldHints(here, groups, path, writer).map((hint) => ({ ...hint, insert: writer.inside(hint.insert ?? hint.label, false) })))
    if (schemas.some(({ type }) => type === 'array')) {
      const item = [...path, 0]
      const items = schemasAt(part, place.file, item)
      const inItem = [...valueHints(typed, items.filter(({ type }) => type !== 'object' && type !== 'array'), item, writer), ...fieldHints(here, items.filter(({ type }) => type === 'object'), item, writer)]
      hints.push(...inItem.map((hint) => ({ ...hint, insert: writer.inside(hint.insert ?? hint.label, true) })))
    }
  }
  return { from, to, hints }
}

/**
 * What can be written at this place. Null when nothing is known about it: in a comment, in a sentence, in a file of another kind. `systems`: the
 * ready connections, for whoever may use them.
 */
export function hintsAt(files: PackageFiles, path: string, text: string, offset: number, systems?: KnownSystems): Hints | null {
  const { part, id } = partOfPath(path) ?? {}
  if (part === undefined) return null
  const none = (found: Hints | null) => (found && found.hints.length > 0 ? found : null)
  switch (PACKAGE_PARTS[part].format) {
    case 'yaml': return none(inYaml(files, part, id, text, offset, systems))
    case 'markdown': {
      const head = splitMarkdown(text)
      if (!head || offset < head.headStart || offset > head.headStart + head.head.length) return null
      const found = none(inYaml(files, part, id, head.head, offset - head.headStart, systems))
      return found && { ...found, from: found.from + head.headStart, to: found.to + head.headStart }
    }
    // a file of a skill can be anything, and its words are its own
    case 'file': return null
    case 'text': {
      if (part === 'python' || part === 'javascript') return none(hintsInScript(files, part, id!, text, offset))
      const found = namesInPolicy(new Here(files, part, id, undefined), text.slice(text.lastIndexOf('\n', offset - 1) + 1, offset))
      if (!found) return null
      const rest = /^[^"\n]*/.exec(text.slice(offset))![0]
      return none({ from: offset - found.word.length, to: offset + rest.length, hints: found.names.map(({ name, title, about }) => ({ label: name, kind: 'name', title, about })) })
    }
  }
}

export interface About {
  from: number
  to: number
  /** The field, or what a name stands for. */
  title: string
  about?: string
  type?: HintType
}
/** What the field under the pointer means, or the thing whose name it is. */
export function aboutAt(files: PackageFiles, path: string, text: string, offset: number, systems?: KnownSystems): About | null {
  const { part, id } = partOfPath(path) ?? {}
  if (part === 'python' || part === 'javascript') return aboutInScript(files, part, id!, text, offset)
  if (part === undefined || PACKAGE_PARTS[part].format === 'text' || PACKAGE_PARTS[part].format === 'file') return null
  const head = PACKAGE_PARTS[part].format === 'markdown' ? splitMarkdown(text) : { head: text, headStart: 0 }
  if (!head || offset < head.headStart || offset > head.headStart + head.head.length) return null
  const place = placeAt(head.head, offset - head.headStart)
  if (!place || place.isLong) return null
  const { from, to } = place
  const word = head.head.slice(from, to)
  const spot = { from: from + head.headStart, to: to + head.headStart }
  const here = new Here(files, part, id, place.file, systems)
  if (place.is === 'value') {
    const thing = (namesAt(here, place.path) ?? []).find(({ name }) => name === word)
    return thing?.title === undefined ? null : { ...spot, title: thing.title, about: thing.about }
  }
  const inner = schemasAt(part, place.file, [...place.path, word])
  const field = (fieldNamesAt(here, place.path) ?? []).find(({ name }) => name === word)
  const about = inner.find(({ description }) => description)?.description ?? field?.about
  if (about === undefined && field?.title === undefined) return null
  return { ...spot, title: field?.title ?? word, about, ...(inner.length > 0 && { type: typeOf(inner) }) }
}
