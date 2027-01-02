/** The fields of one place of a file, with everything that a page needs to show them. See `index.ts`. */
import type { z } from 'zod'
import { lookAt } from '../files/look.ts'
import type { PackageFiles } from '../files/read.ts'
import { at, Here, withText } from '../hints/here.ts'
import { isFields, type JsonSchema } from '../hints/json-schema.ts'
import { columnsAt, connectionKindAt, fieldNamesAt, namesAt, type Name } from '../hints/names.ts'
import { placeFor, wantedAt } from '../hints/references.ts'
import { actionOf, appOf, type AppActionFacts, type KnownSystems } from '../apps/index.ts'
import { type QuestionId, questionsAt } from '../content-rules/judged/questions.ts'
import type { DataSchema } from '../schema/data.ts'
import { partOfPath, type PartName } from '../schema/package.ts'
import { PROTECT_DOES, type ProtectWay, waysFor } from '../protect/index.ts'
import { AnsweredBySchema } from '../schema/tests.ts'
import { FIELD_NAME_PATTERN, ID_PATTERN, RoleSchema, OwnerSchema } from '../schema/text.ts'
import { DecimalSchema, DurationSchema, KEPT_IN, type KeptIn, PositiveDecimalSchema, TIME_OR_DURATION_PATTERN, WholeDaysSchema } from '../schema/values.ts'
import type { Json } from '../schema/values.ts'
import { BASE_WAYS } from '../schema/files.ts'
import { KEY_RULE_FIELDS } from '../schema/key-rules.ts'
import { KEEPING_WAYS, kindsToWrite, kindToWrite, REMEMBER_WAYS, type StepPath, type WriteFileStep, WRITING_WAYS } from '../schema/workflows.ts'
import { kindOfTemplate, KINDS_OF_WAY, type WrittenKind } from '../schema/written-files.ts'
import { XML_PATTERN } from '../schema/xml.ts'
import { namedAt } from './names.ts'
import { choicesOf, formsOf, inWay, wayOf, waysOf, type Way } from './ways.ts'

/** What a text holds, so that a page can show the right field and an example. */
export type TextForm =
  | 'line' | 'lines' | 'expression' | 'duration' | 'days' | 'amount' | 'currency' | 'date' | 'moment' | 'role' | 'owner' | 'time_zone' | 'schedule' | 'time_or_duration' | 'id' | 'field_name'
  /** Something for machines, such as a digest or the path of an address. */
  | 'code'
  | 'xml'

export interface Named {
  part: PartName
  /** `read:` in the list of the tools of an agent. */
  before: string
  /** For a connection where only this kind of it fits: `knowledge` for a step that keeps a document. */
  kind?: string
}

export type Input =
  | { kind: 'text'; form: TextForm; most?: number }
  /** A whole number, unless it is a decimal. */
  | { kind: 'number'; isDecimal?: true; least?: number; most?: number }
  | { kind: 'yesNo' }
  | { kind: 'choice'; options: Json[] }
  /** The name of something. `names` are those that are there, `of` says what can be made new. */
  | { kind: 'name'; names: Name[]; of: Named[] }
  | { kind: 'list'; items: FormField[]; least?: number; most?: number }
  | { kind: 'group'; fields: FormField[] }
  /** Fields whose names a person chooses: an input, the connections. `form` is what a name looks like. */
  | { kind: 'named'; fields: FormField[]; form: 'id' | 'field_name' | 'any'; canAdd: boolean }
  /** A value of any shape: a fixed one, a reference, or a group of them. */
  | { kind: 'any' }
  /** A file that a person gives in a test: its name and its text, or a list of them. */
  | { kind: 'file'; isMany: boolean; most?: number; types?: string[] }
  /** Rows that have to come back in a test, each a list of values: a person pastes them as lines out of a spreadsheet. */
  | { kind: 'rows'; most: number }
  /** Steps are put in order in the picture. */
  | { kind: 'steps'; count: number }
  /** One of several forms, and nobody has said which. */
  | { kind: 'open' }

/** An expression, a reference or a sentence with references can stand here. `references.ts` says which ones. */
export interface Takes {
  form: 'expression' | 'template' | 'value' | 'xml'
  /** What the one who gets the value needs, when the package says it. */
  into: DataSchema | null
}

export interface FormField {
  /** Where it stands in the file, for `setField`. */
  path: StepPath
  /** Its name, or its place in a list. */
  name: string | number
  /** A person has chosen the name and can choose another one. */
  isFree: boolean
  /** What people call it, when the package says it. The words for the fields of the format are the page's. */
  title?: string
  /** What it means, in one or two sentences. */
  about?: string
  /** Something is missing without it. */
  isRequired: boolean
  /** Undefined: it is not in the file. */
  value: unknown
  /** What counts when it is not in the file, for a choice that a person should see before they make another one. */
  usual?: Json
  input: Input
  /** The forms that it can have, and the one that it has now. */
  ways: { id: string; blank: Json }[]
  way?: string
  takes?: Takes
  /** The form of the group rests on it, so an empty one is '' and never gone. */
  isMark?: boolean
  /** It says nothing beside what is there: a currency for a text that is no amount. A page does not offer it. */
  isIdle?: boolean
  /** This version of the format does not know it. It stays as it is. */
  isUnknown?: boolean
}

const patternOf = (schema: z.ZodType) => String(schema.meta()?.pattern)
const PATTERNS = new Map<string, TextForm>([
  [patternOf(DurationSchema), 'duration'], [patternOf(WholeDaysSchema), 'days'], [patternOf(DecimalSchema), 'amount'], [patternOf(PositiveDecimalSchema), 'amount'], [patternOf(RoleSchema), 'role'], [patternOf(AnsweredBySchema), 'role'], [patternOf(OwnerSchema), 'owner'],
  [ID_PATTERN.source, 'id'], [FIELD_NAME_PATTERN.source, 'field_name'], ['^[A-Z]{3}$', 'currency'], [XML_PATTERN, 'xml'], [TIME_OR_DURATION_PATTERN.source, 'time_or_duration'],
])
const BY_NAME: Readonly<Record<string, TextForm>> = { time_zone: 'time_zone', cron: 'schedule' }
/** These have room for long names, and are one line all the same. */
const ONE_LINE = new Set(['ref', 'source', 'place', 'table', 'column', 'function', 'version', 'tool', 'prompt', 'skill', 'key', 'name'])
/** So is each value of these groups. */
const LINES_OF = new Set(['headers', 'namespaces', 'examples'])
/** From here on, a text is more than a title. */
const LONG = 500

function textForm({ pattern, format, maxLength }: JsonSchema, path: StepPath): TextForm {
  const name = path.at(-1)
  if (typeof name === 'string' && BY_NAME[name]) return BY_NAME[name]
  if (format === 'date') return 'date'
  if (format === 'date-time') return 'moment'
  if (pattern !== undefined) return PATTERNS.get(pattern) ?? 'code'
  // so is what a word of a column means
  return (maxLength ?? 0) > LONG && !ONE_LINE.has(String(name)) && !LINES_OF.has(String(path.at(-2))) && path.at(-4) !== 'value_words' ? 'lines' : 'line'
}

/** How a value is filled in whose shape the package itself describes. */
function inputOfData(shape: DataSchema): Input {
  switch (shape.type) {
    case 'string': {
      if (shape.enum) return { kind: 'choice', options: shape.enum }
      const form: TextForm = shape.format === 'date' ? 'date' : shape.format === 'date-time' ? 'moment' : shape.format === 'decimal' ? 'amount' : (shape.maxLength ?? 0) > LONG || shape.format === 'sql' || shape.format === 'openapi' ? 'lines' : 'line'
      return { kind: 'text', form, ...(shape.maxLength !== undefined && { most: shape.maxLength }) }
    }
    case 'integer': return shape.enum ? { kind: 'choice', options: shape.enum } : { kind: 'number', ...(shape.minimum !== undefined && { least: shape.minimum }), ...(shape.maximum !== undefined && { most: shape.maximum }) }
    case 'boolean': return { kind: 'yesNo' }
    default: return { kind: 'any' }
  }
}
/** In a test stands the file itself where a workflow has its number: in the input, in an answer, and in what an event brings. Null: this place has none. */
function filesOfTestAt(part: PartName, path: StepPath, shape: DataSchema): Input | null {
  if (part !== 'tests' || !['input', 'answers', 'events'].includes(String(path[0]))) return null
  const one = shape.type === 'array' ? shape.items : shape
  if (one.type !== 'string' || one.format !== 'file') return null
  return { kind: 'file', isMany: shape.type === 'array', ...(shape.type === 'array' && shape.maxItems !== undefined && { most: shape.maxItems }), ...(one.types && { types: one.types }) }
}
const DATA_TYPES: readonly unknown[] = ['string', 'integer', 'boolean', 'array', 'object']
const isShape = (value: unknown): value is DataSchema => isFields(value) && DATA_TYPES.includes(value.type)

/** `talk[0].answer.rows` of a test. */
const isRowsBack = (part: PartName, path: StepPath) => part === 'tests' && path.length === 4 && path[0] === 'talk' && path[3] === 'rows'
const isStepList = (part: PartName, path: StepPath) => part === 'workflows' && path.at(-1) === 'steps'
/** `-9007199254740991` says only that it is a whole number. */
const bound = (value: number | undefined) => (value === undefined || !Number.isFinite(value) || Math.abs(value) >= Number.MAX_SAFE_INTEGER ? undefined : value)

type More = Pick<FormField, 'isRequired'> & Partial<Pick<FormField, 'isFree' | 'title' | 'about' | 'isMark' | 'isIdle' | 'usual'>> & { shape?: unknown }

const has = (value: Readonly<Record<string, unknown>>, name: string) => value[name] !== undefined && value[name] !== ''
/** A match finds the partner of each row, so nothing else says it. */
const BESIDE_NO_MATCH: readonly string[] = [...KEY_RULE_FIELDS, 'join', 'by_field', 'moved_to', 'first_by']

/** What an amount says of itself, and the rate of a currency never does. */
const COUNTED: readonly string[] = ['currency', 'currency_field', 'tax', 'unit', 'unit_field']

/** The fields that the format refuses beside others that are there. */
function idleIn(part: PartName, path: StepPath, value: Readonly<Record<string, unknown>>): string[] {
  if (value.type === 'string') {
    const ofOthers = [...(value.format === 'file' ? [] : ['types', 'max_bytes', 'reading']), ...(value.format === 'sql' ? [] : ['database'])]
    if (value.format !== 'date') ofOthers.push('written')
    if (value.format !== 'decimal') return ['minimum', 'maximum', 'currency', 'currency_field', 'sent_as', 'tax', 'kept_in', 'rate', 'unit', 'unit_field', ...ofOthers]
    // what a currency is worth is no amount and is counted in nothing
    if (has(value, 'rate')) return [...COUNTED.filter((name) => !has(value, name)), ...ofOthers]
    if (COUNTED.some((name) => has(value, name))) ofOthers.push('rate')
    // an amount of money is counted in its currency, and everything else in its unit
    const [one, other] = [['currency', 'currency_field'], ['unit', 'unit_field']].map((names) => names.filter((name) => has(value, name)))
    if (one!.length > 0) return [...['currency', 'currency_field'].filter((name) => !one!.includes(name)), 'unit', 'unit_field', ...ofOthers]
    return [...(other!.length > 0 ? ['currency', 'currency_field', ...['unit', 'unit_field'].filter((name) => !other!.includes(name))] : []), ...ofOthers]
  }
  if (value.type === 'integer' && part === 'objects') return has(value, 'unit') ? ['unit_field'] : has(value, 'unit_field') ? ['unit'] : []
  if (value.kind === 'wait') {
    const ways = ['for', 'until', 'event']
    return [...(ways.some((name) => has(value, name)) ? ways : []), ...(has(value, 'event') ? [] : ['key', 'deadline', 'output'])]
  }
  // a system of the catalogue is named by the kind "app" and by no other, and so is a knowledge base by its kind
  if (part === 'connections' && path.length === 2) {
    const ways: readonly string[] = BASE_WAYS
    const otherWays = value.kind !== 'knowledge' ? [...ways, 'test_documents'] : ways.some((name) => has(value, name)) ? ways.filter((name) => !has(value, name)) : []
    return [...(value.kind === 'app' ? [] : ['app']), ...otherWays, ...(value.kind === 'web' ? [] : ['sites'])]
  }
  if (part === 'workflows' && path.length === 2 && path[0] === 'kept') return has(value, 'entries') ? ['schema', 'begin'] : has(value, 'schema') ? ['entries'] : []
  if (value.kind === 'remember') {
    const ways: readonly string[] = REMEMBER_WAYS
    return [...(ways.some((name) => has(value, name)) ? ways.filter((name) => !has(value, name)) : []), ...(has(value, 'set') ? [] : ['only_if'])]
  }
  if (value.kind === 'keep-in-knowledge') {
    const ways: readonly string[] = KEEPING_WAYS
    const isDocument = has(value, 'file') || has(value, 'text')
    return [
      ...(ways.some((name) => has(value, name)) ? ways.filter((name) => !has(value, name)) : []), ...(isDocument || !ways.some((name) => has(value, name)) ? [] : ['name', 'fields', 'readers', 'hide']),
      ...(has(value, 'look') ? ['then', 'deadline'] : value.then === 'go_on' ? ['deadline'] : []),
    ]
  }
  // how much the age of a document counts: said in one way, and by one day
  if (path.at(-1) === 'age' && (part === 'reads' || has(value, 'counts') || has(value, 'half_after_days'))) {
    const hasDay = value.counts !== 'not_at_all'
    return [
      ...(has(value, 'half_after_days') ? ['counts'] : has(value, 'counts') ? ['half_after_days', 'never_below'] : ['never_below']),
      ...(!hasDay || has(value, 'field') ? ['day'] : []), ...(!hasDay || has(value, 'day') ? ['field'] : []),
    ]
  }
  // rows lie in each other where each of them leads to one other row of its own object, and always does
  if (part === 'links' && path.length === 0) {
    const [from, to] = [value.from, value.to].map((side) => (isFields(side) ? side.object : undefined))
    return has(value, 'inside') ? ['when'] : from !== undefined && from === to && value.many === 'from' && !has(value, 'when') ? [] : ['inside']
  }
  // a side of a link and a number name an object or a thing
  if ((part === 'links' && path.length === 1 && (path[0] === 'from' || path[0] === 'to')) || (part === 'numbers' && path.length === 0)) return has(value, 'thing') ? ['object'] : has(value, 'object') ? ['thing'] : []
  // only a key of several fields is put together
  if (part === 'things' && path.length === 2 && path[0] === 'in') return has(value, 'match') ? [...BESIDE_NO_MATCH] : [...(Array.isArray(value.key) ? ['moved_to'] : ['join', 'by_field']), ...(BESIDE_NO_MATCH.some((name) => has(value, name)) ? ['match'] : [])]
  if (value.kind === 'protect') return idleInProtect(value)
  if (value.kind === 'write-file') {
    const step = value as unknown as WriteFileStep
    const way = WRITING_WAYS.find((name) => has(value, name))
    const kind = way === undefined ? null : kindToWrite(step)
    const isValue = way === 'value'
    return [
      ...(way === undefined ? [] : WRITING_WAYS), ...(way === 'rows' ? [] : ['columns']), ...(isValue ? (kind === 'jsonl' ? ['layout'] : []) : ['shape', 'amounts', 'layout']),
      ...(kind === 'html' ? [] : ['html']), ...(kind === 'pdf' ? [] : ['retry']), ...(isValue || kind === 'xml' ? ['language'] : []), ...(isValue || way === 'rows' ? ['with'] : []),
    ]
  }
  if (part === 'agents' && path[0] === 'write_files' && path[1] === 'templates' && path.length === 3) return kindOfTemplate(String(value.template)) === 'html' ? [] : ['html']
  if (part === 'agents' && path[0] === 'write_files' && path[1] === 'data' && path.length === 3) return value.as === 'jsonl' ? ['layout'] : []
  // only rows have an order
  if (part === 'tests' && path[0] === 'talk' && path.at(-1) === 'answer' && !has(value, 'rows')) return ['in_order']
  if (part === 'tests' && path.length === 0) {
    const tested = ['workflow', 'agent', 'rule', 'action']
    return tested.some((name) => has(value, name)) ? tested : []
  }
  return []
}

/** The fields of a step `protect` that belong to something else than what it does here. The rest of the reasons stand in `../schema/protect-step.ts`. */
export function idleInProtect(value: Readonly<Record<string, unknown>>): string[] {
  const { do: does, way } = value
  const isPgp = way === 'openpgp'
  const isLocking = does === 'encrypt' || does === 'decrypt'
  const isInside = does === 'check' && isPgp && !has(value, 'signature') && !has(value, 'fields')
  return [
    ...(isPgp && does !== 'decrypt' ? [] : ['more_keys']), ...(isPgp && does === 'encrypt' ? [] : ['sign_with']), ...(isPgp && does === 'decrypt' ? [] : ['signed_by']),
    ...(does === 'check' && !has(value, 'fields') ? [] : ['signature']), ...(isPgp ? ['layout'] : []), ...(isLocking && !isPgp ? [] : ['bound_to']),
    ...(does === 'decrypt' ? (has(value, 'fields') ? ['output'] : []) : ['output', 'agents_may_read']), ...(isLocking || isInside ? [] : ['file_name']),
  ]
}

/** The choices that what stands around a place leaves of all of them: the kinds of files that fit beside `as`, the questions that a law has, the smallest coin only beside a currency. Null: nothing there says it, or this place is another one. */
function choicesBeside(part: PartName, path: StepPath, file: unknown): readonly (WrittenKind | QuestionId | ProtectWay | KeptIn)[] | null {
  // the format has one list of all ready questions, and each law some of them
  if (part === 'manifest' && path[0] === 'content_rules') return questionsAt(path)?.map(({ id }) => id) ?? null
  if (part === 'objects' && path.at(-1) === 'kept_in') {
    const beside = at(file, path.slice(0, -1))
    // a currency that stands in another table is not one of this row
    return isFields(beside) && (has(beside, 'currency') || (has(beside, 'currency_field') && !String(beside.currency_field).includes('.'))) ? null : KEPT_IN.filter((one) => one !== 'minor_units')
  }
  // each thing that the step does has ways of its own
  if (path.at(-1) === 'way') {
    const beside = at(file, path.slice(0, -1))
    const does = isFields(beside) && (beside.kind === 'protect' || part === 'tests') ? PROTECT_DOES.find((one) => one === beside.do) : undefined
    return does ? waysFor(does) : null
  }
  if (path.at(-1) !== 'as') return null
  const beside = at(file, path.slice(0, -1))
  if (!isFields(beside)) return null
  const ofTemplate = part === 'agents' && path[0] === 'write_files' && path[1] === 'templates' ? kindOfTemplate(String(beside.template)) : null
  const kinds = ofTemplate !== null ? KINDS_OF_WAY.template[ofTemplate] : part === 'workflows' && beside.kind === 'write-file' ? kindsToWrite(beside as unknown as WriteFileStep) : []
  return kinds.length > 0 ? kinds : null
}

/** What a step does when it does not say it, where a person should know it before they choose. */
const usualIn = (value: Readonly<Record<string, unknown>>, name: string): Pick<FormField, 'usual'> =>
  value.kind === 'keep-in-knowledge' && name === 'then' ? { usual: 'wait' } : value.kind === 'write-file' && name === 'amounts' ? { usual: 'text' } : value.kind === 'write-file' && name === 'layout' ? { usual: 'readable' } : {}

class Form {
  private readonly here: Here
  /** Every field that an expression or a reference could fill. */
  private readonly open: FormField[] = []

  private readonly files: PackageFiles

  constructor(files: PackageFiles, here: Here) {
    this.files = files
    this.here = here
  }

  /** The places of expressions and references come from the same list as the check. It names only what is written, so the rest counts as an empty text. */
  finish(): void {
    const { part, id, file } = this.here
    const missing = this.open.filter(({ value }) => value === undefined || value === null)
    const filled = new Here(this.files, part, id, missing.reduce((now, { path }) => withText(now, path), file), this.here.systems)
    for (const field of this.open) {
      const place = placeFor(filled, field.path)
      if (!place) {
        // A condition in a cell of a decision table
        if (part === 'rules' && field.name === 'expr') field.takes = { form: 'expression', into: null }
        // A condition over the rows of a table, or a formula
        else if (field.input.kind === 'text' && columnsAt(filled, field.path)) {
          field.takes = { form: 'expression', into: null }
          field.input.form = 'expression'
        }
        continue
      }
      field.takes = { form: place.form, into: wantedAt(filled, place, field.path) }
      if (place.form === 'expression' && field.input.kind === 'text') field.input.form = 'expression'
    }
  }

  field(path: StepPath, more: More): FormField {
    const { part, file } = this.here
    const value = at(file, path)
    const schemas = formsOf(part, file, path)
    const { shape, ...said } = more
    const base = { path, name: path.at(-1) ?? '', isFree: false, ...said, value }
    const about = said.about ?? schemas.find(({ description }) => description !== undefined)?.description
    const whole = (input: Input, ways: Way[] = [], way?: Way): FormField => ({
      ...base, ...(about !== undefined && { about }), input, ways: ways.map(({ id, blank }) => ({ id, blank })), ...(way && { way: way.id }),
    })
    const open = (input: Input, ways: Way[] = [], way?: Way): FormField => {
      const field = whole(input, ways, way)
      this.open.push(field)
      return field
    }
    if (isStepList(part, path)) return whole({ kind: 'steps', count: Array.isArray(value) ? value.length : 0 })
    const choices = choicesOf(schemas)
    // one that does not fit stays there to be seen, and the check says why
    const fitting = choices && choicesBeside(part, path, file)
    if (choices) return whole({ kind: 'choice', options: fitting ? choices.filter((one) => one === value || (fitting as readonly Json[]).includes(one)) : choices })
    const ways = waysOf(schemas)
    const way = wayOf(ways, value)
    if (ways.length > 0 && !way) return whole({ kind: 'open' }, ways)
    const schema = way?.schema ?? (schemas.length === 1 ? schemas[0]! : {})
    const { type } = schema
    // A word such as "stop", or nothing at all, says everything
    if (way && (type === 'null' || schema.const !== undefined || schema.enum !== undefined)) return whole({ kind: 'choice', options: [way.blank] }, ways, way)
    if (type === 'object') return whole(schema.properties ? this.group(path, schema, ways, way) : this.named(path, schema), ways, way)
    if (type === 'array' && isRowsBack(part, path)) return whole({ kind: 'rows', most: schema.maxItems! }, ways, way)
    if (type === 'array') {
      const items = Array.isArray(value) ? value.map((_, index) => this.field([...path, index], { isRequired: false })) : []
      const [least, most] = [bound(schema.minItems), bound(schema.maxItems)]
      return whole({ kind: 'list', items, ...(least !== undefined && { least }), ...(most !== undefined && { most }) }, ways, way)
    }
    if (type === 'boolean') return open({ kind: 'yesNo' }, ways, way)
    if (type === 'integer' || type === 'number') {
      const [least, most] = [bound(schema.minimum), bound(schema.maximum)]
      return open({ kind: 'number', ...(type === 'number' && { isDecimal: true }), ...(least !== undefined && { least }), ...(most !== undefined && { most }) }, ways, way)
    }
    if (type === 'string') {
      const kind = connectionKindAt(this.here, path)
      const of = namedAt(part, path).map((one): Named => (one.part === 'connections' && kind !== undefined ? { ...one, kind } : one))
      const names = this.names(path, value)
      if (of.length > 0 || names) return whole({ kind: 'name', names: this.fitting(names ?? [], schema), of }, ways, way)
      return open({ kind: 'text', form: textForm(schema, path), ...(schema.maxLength !== undefined && { most: schema.maxLength }) }, ways, way)
    }
    const known = shape ?? this.shapeAt(path)
    const files = isShape(known) ? filesOfTestAt(part, path, known) : null
    if (files) return whole(files, ways, way)
    return open(isShape(known) ? inputOfData(known) : { kind: 'any' }, ways, way)
  }

  /** What the package itself says about a value: the input of a step, or of a rule for a cell of its table. */
  private shapeAt(path: StepPath): unknown {
    // The entries of a list and the ends of a range are values of the same input as the cell
    const isInCell = this.here.part === 'rules' && path[0] === 'table' && path[3] === 'when'
    const [names, name] = isInCell ? [path.slice(0, 4), path[4]] : [path.slice(0, -1), path.at(-1)]
    return name === undefined ? undefined : fieldNamesAt(this.here, names)?.find((one) => one.name === name)?.shape
  }

  /** Of a list where each name stands once, the one that stands here can stay too. */
  private names(path: StepPath, value: unknown): Name[] | null {
    const names = namesAt(this.here, path)
    if (!names || typeof value !== 'string' || value === '' || names.some(({ name }) => name === value)) return names
    const { part, id, file } = this.here
    return namesAt(new Here(this.files, part, id, withText(file, path), this.here.systems), path)
  }

  /** "object:invoice" is something that an agent knows and no tool. */
  private fitting(names: Name[], { pattern }: JsonSchema): Name[] {
    const form = pattern === undefined ? null : new RegExp(pattern, 'u')
    return form ? names.filter(({ name }) => form.test(name)) : names
  }

  private group(path: StepPath, { properties = {}, required = [] }: JsonSchema, ways: Way[], way: Way | undefined): Input {
    const value = at(this.here.file, path)
    const own = way && ways.length > 1 && isFields(way.blank) ? Object.keys(way.blank)[0] : undefined
    // A range begins with "more", and stays one with another end alone
    const mark = own !== undefined && (required.includes(own) || !isFields(value) || Object.keys(value).every((name) => name === own)) ? own : undefined
    const call = this.callOf(path, value)
    const there = isFields(value) ? value : {}
    const fields = Object.keys(properties).map((name) => this.field([...path, name], {
      ...usualIn(there, name),
      isRequired: required.includes(name) || this.isAskedFor([...path, name]) || (name === 'limit' && call?.isList === true),
      ...(name === mark && { isMark: true }),
      ...(there[name] === undefined && (idleIn(this.here.part, path, there).includes(name) || (name === 'limit' && call?.isList === false)) && { isIdle: true }),
    }))
    const unknown = isFields(value) ? Object.keys(value).filter((name) => !Object.hasOwn(properties, name)) : []
    return { kind: 'group', fields: [...fields, ...unknown.map((name): FormField => ({ path: [...path, name], name, isFree: false, isRequired: false, value: (value as Record<string, unknown>)[name], input: { kind: 'any' }, ways: [], isUnknown: true }))] }
  }

  /** What the catalogue says about the call of a read, when it goes to a ready connection: a list needs to know how long it may be. */
  private callOf(path: StepPath, call: unknown): AppActionFacts | undefined {
    const { part, file, systems } = this.here
    if (part !== 'reads' || path.length !== 1 || path[0] !== 'call' || !systems || !isFields(call)) return undefined
    const connection = this.here.connection(String((file as { connection?: unknown }).connection))
    return actionOf(appOf(systems.apps, String(connection?.app)), { action: String(call.action), version: String(call.version) })
  }

  /** The input of what a step uses or a test tries, when it cannot be without one of its fields. */
  private isAskedFor(path: StepPath): boolean {
    const { part } = this.here
    if (part === 'connections') return path.length === 3 && path[2] === 'app' && at(this.here.file, [...path.slice(0, 2), 'kind']) === 'app'
    // as long as it names no thing, a side of a link is an object with its fields, and a number has one table
    if (part === 'links') return path.length === 2 && (path[0] === 'from' || path[0] === 'to') && (path[1] === 'object' || path[1] === 'fields') && at(this.here.file, [path[0], 'thing']) === undefined
    if (part === 'numbers') return path.length === 1 && path[0] === 'object' && at(this.here.file, ['thing']) === undefined
    const isInput = part === 'workflows' ? path.at(-1) === 'with' : part === 'tests' ? path.at(-1) === 'input' : (part === 'reads' || part === 'actions') && path.join('.') === 'call.values'
    return isInput && (fieldNamesAt(this.here, path) ?? []).some((one) => one.isRequired)
  }

  /** The names that are there, and those that the one who gets the group takes. */
  private named(path: StepPath, { propertyNames }: JsonSchema): Input {
    const value = at(this.here.file, path)
    const there = isFields(value) ? Object.keys(value) : []
    const known = fieldNamesAt(this.here, path)
    const names: Name[] = [...(known ?? []), ...there.filter((name) => !known?.some((one) => one.name === name)).map((name) => ({ name }))]
    // A row of a decision table says only what matters to it
    const isRow = this.here.part === 'rules' && path.at(-1) === 'when'
    const fields = names.map(({ name, title, about, isRequired = false, shape }) => this.field([...path, name], { isRequired: isRequired && !isRow, isFree: !known?.some((one) => one.name === name), title, about, shape }))
    const form = propertyNames?.pattern === ID_PATTERN.source ? 'id' : propertyNames?.pattern === FIELD_NAME_PATTERN.source ? 'field_name' : 'any'
    return { kind: 'named', fields, form, canAdd: known === null }
  }
}

export function hereIn(files: PackageFiles, file: string, systems?: KnownSystems): Here | null {
  const { part, id } = partOfPath(file) ?? {}
  if (part === undefined) return null
  const value = files.has(file) ? lookAt(files, file)?.value : {}
  return value === undefined ? null : new Here(files, part, id, value ?? {}, systems)
}

/**
 * The form of a place in a file: of a step with `['steps', 2]`, of the whole file with `[]`. Null when nobody can read the file, or when
 * there is no such kind of file. A file that is not there yet has an empty form. `systems`: what is known of the ready connections.
 */
export function formAt(files: PackageFiles, file: string, path: StepPath = [], systems?: KnownSystems): FormField | null {
  const here = hereIn(files, file, systems)
  if (!here) return null
  if (here.part === 'policies') return { path: [], name: '', isFree: false, isRequired: true, value: here.file, input: { kind: 'text', form: 'code' }, ways: [] }
  const form = new Form(files, here)
  const field = form.field(path, { isRequired: true })
  form.finish()
  return field
}

/** The value of a field when a person takes another form for it. */
export function valueInWay(files: PackageFiles, file: string, path: StepPath, id: string): Json | undefined {
  const here = hereIn(files, file)
  const ways = here ? waysOf(formsOf(here.part, here.file, path)) : []
  const way = ways.find((one) => one.id === id)
  return way ? inWay(ways, way, at(here!.file, path)) : undefined
}
