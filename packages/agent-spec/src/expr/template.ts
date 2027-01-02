/**
 * Texts and values with references: `"Refund for ${input.invoiceId}"`, `{ amount: "${steps.read.output.amount}" }`. Nothing is calculated
 * in them. A text that is one reference and nothing else is that value, with its type. In every other text the values are written into it.
 */
import { isCheckedNumber, spelled } from '../checked-numbers/index.ts'
import type { DataSchema } from '../schema/data.ts'
import { checkData } from '../schema/data-check.ts'
import { PACKAGE_LIMITS, VALUE_LIMIT } from '../schema/limits.ts'
import { unknownDataField } from '../schema/unknown-field.ts'
import { checkExpression } from './check.ts'
import type { CheckedExpression, ExprReference } from './check.ts'
import { evaluate } from './evaluate.ts'
import type { ExprResult, ExprValues } from './evaluate.ts'
import { notationWarnings, whyNotCalculated } from './notation.ts'
import { shown } from './problem.ts'
import type { ExprProblem } from './problem.ts'
import { commonType, valuesIn, whatMayLack, whyNotInto, whyTooLong } from './schema-types.ts'
import { sizeOf, TOO_LARGE } from './size.ts'
import { likeThousands } from './thousands.ts'
import { writeReference } from './tree.ts'
import type { Reference } from './tree.ts'
import { BOOLEAN, WHOLE, sayType } from './types.ts'
import type { ExprType, ExprTypes } from './types.ts'
import type { Json } from './values.ts'

/** A text with its references, checked. */
export interface CheckedTemplate {
  readonly text: string
  readonly type: ExprType
  readonly parts: ReadonlyArray<string | CheckedExpression>
}

export interface TemplateCheck {
  type: ExprType | null
  references: ExprReference[]
  errors: ExprProblem[]
  warnings: ExprProblem[]
  /** For a text that is one reference and nothing else: the warning that it may have no value. */
  mayBeMissing?: ExprProblem
  template: CheckedTemplate | null
}

/** The most texts that are written out to see whether they fit. Beyond, only the fixed parts of a text are looked at. */
const MOST_TEXTS = 200
/** Characters of all of them. A text that holds the one of an earlier step twice doubles with each step. */
const MOST_WRITTEN = 100_000
const UNKNOWN: ExprType = { kind: 'unknown' }
/**
 * The most values that one written value can hold, with everything inside the results that it hands on: as many as a whole file. A step that
 * hands on the result of the one before twice has reached this after 17 of them.
 */
const MOST_VALUES = PACKAGE_LIMITS.values

const moved = <T extends { from: number; to: number }>(at: number, items: readonly T[]): T[] => items.map((item) => ({ ...item, from: item.from + at, to: item.to + at }))

export function checkTemplate(text: string, types: ExprTypes): TemplateCheck {
  const result: TemplateCheck = { type: { kind: 'text' }, references: [], errors: [], warnings: [], template: null }
  const parts: Array<string | CheckedExpression> = []
  const notCalculated = whyNotCalculated(text)
  let at = 0
  const words = (part: string, from: number) => {
    if (part === '') return
    parts.push(part)
    result.warnings.push(...moved(from, notationWarnings(part, part === text ? types : {})))
  }
  for (let start = text.indexOf('${'); start >= 0; start = text.indexOf('${', at)) {
    const end = text.indexOf('}', start)
    if (end < 0) {
      result.errors.push({ code: 'unfinished', message: 'A reference begins with "${" and has no "}" at its end.', from: start, to: text.length })
      break
    }
    const isAlone = start === 0 && end === text.length - 1
    const { type, references, errors, warnings, mayBeMissing, expression } = checkExpression(text.slice(start, end + 1), types, { isInText: true })
    result.references.push(...moved(start, references))
    result.errors.push(...moved(start, errors))
    // alone it begins at 0, and stays the same warning
    result.warnings.push(...(isAlone ? warnings : moved(start, warnings)))
    if (isAlone) {
      result.type = type
      if (mayBeMissing) result.mayBeMissing = mayBeMissing
    }
    else if (type && (type.kind === 'list' || type.kind === 'object' || type.kind === 'unknown')) {
      result.errors.push({ code: 'wrong_type', message: notCalculated ?? `${sayType(type).replace(/^a/, 'A')} cannot be written into a text. Use one of its fields, or let the text be only this reference.`, from: start, to: end + 1 })
    }
    words(text.slice(at, start), at)
    if (expression) parts.push(expression)
    at = end + 1
  }
  words(text.slice(at), at)
  if (notCalculated !== null && result.errors.length === 0) result.warnings.push({ code: 'other_notation', message: notCalculated, from: 0, to: text.length })
  if (result.type && result.errors.length === 0) {
    const all = parts.length > 1 ? textsOf(parts) : null
    if (all) result.type = { kind: 'text', oneOf: all }
    result.template = { text, type: result.type, parts }
  }
  return result
}

type Parts = CheckedTemplate['parts']

/** The only texts that can come out, when every value that is written into it is one of a few. */
function textsOf(parts: Parts): string[] | null {
  let texts = ['']
  for (const part of parts) {
    const type: ExprType = typeof part === 'string' ? { kind: 'text', oneOf: [part] } : part.type
    if (type.kind !== 'text' || !type.oneOf || texts.length * type.oneOf.length > MOST_TEXTS) return null
    const { oneOf } = type
    texts = texts.flatMap((text) => oneOf.map((one) => text + one))
    if (texts.reduce((sum, { length }) => sum + length, 0) > MOST_WRITTEN) return null
  }
  return texts
}

/** Why a text that is put together can be none of the values that are possible, whatever is written into it, or null. */
function whyNever(parts: Parts, schema: DataSchema): string | null {
  if (schema.type !== 'string' || !schema.enum || schema.enum.some((one) => canBe(parts, one))) return null
  const fixed = parts.filter((part) => typeof part === 'string').map(shown)
  return `This text always holds ${fixed.slice(0, 5).join(' and ')} beside its values, so it is never one of the possible values: ${schema.enum.slice(0, 20).map((one) => `"${one}"`).join(', ')}. Write the reference alone, or a text that is one of them.`
}

/** Whether this text can come out when any text at all stands for each reference. */
function canBe(parts: Parts, text: string): boolean {
  let at = 0
  for (const [index, part] of parts.entries()) {
    if (typeof part !== 'string') continue
    const isLast = index === parts.length - 1
    const found = isLast ? text.length - part.length : text.indexOf(part, at)
    if (found < at || (index === 0 && found !== 0) || (isLast && !text.endsWith(part))) return false
    at = found + part.length
  }
  return true
}

/** True for a text that is one reference and nothing else. */
const isAlone = ({ parts }: CheckedTemplate): boolean => parts.length === 1 && typeof parts[0] !== 'string'

/** The text with its values, or the value itself when the text is only a reference. A value that is missing is an error. */
export function evaluateTemplate(template: CheckedTemplate, values: ExprValues): ExprResult {
  const [only] = template.parts
  if (isAlone(template)) return evaluate(only as CheckedExpression, values)
  let text = ''
  let at = 0
  for (const part of template.parts) {
    if (typeof part === 'string') {
      text += part
      at += part.length
      continue
    }
    const result = evaluate(part, values)
    if (!result.ok) return { ok: false, problem: moved(at, [result.problem])[0]! }
    text += String(result.value)
    if (text.length > VALUE_LIMIT) return { ok: false, problem: TOO_LARGE }
    at += part.text.length
  }
  return { ok: true, value: text, type: template.type }
}

/** JSON whose texts may hold references, checked: the `with` of a step, the `output` of a workflow, the `then` of a row. */
export type CheckedValue =
  | { kind: 'fixed'; json: Json }
  | { kind: 'template'; template: CheckedTemplate }
  | { kind: 'list'; items: readonly CheckedValue[]; of: ExprType }
  | { kind: 'object'; fields: ReadonlyArray<readonly [name: string, value: CheckedValue]> }

export interface ValueProblem extends ExprProblem {
  /** Where in the value: `['lines', 0, 'amount']`. */
  path: (string | number)[]
}

export interface ValueCheck {
  type: ExprType
  references: ExprReference[]
  errors: ValueProblem[]
  warnings: ValueProblem[]
  value: CheckedValue | null
}

/** Checks a value and, with `into`, whether each part of it fits the shape that receives it. `leavesOut`: whoever receives it takes the fields of the shape out of a whole result, and leaves the others. */
export function checkValue(json: Json, types: ExprTypes, into?: DataSchema, leavesOut = false): ValueCheck {
  const found: ValueCheck = { type: UNKNOWN, references: [], errors: [], warnings: [], value: null }
  const isTooMuch = (inside: readonly ExprType[], path: (string | number)[]): boolean => {
    if (inside.reduce((all, type) => all + valuesIn(type), 1) <= MOST_VALUES) return false
    found.errors.push({ code: 'too_many_values', message: `This holds more than ${MOST_VALUES} values, with those inside the results that it hands on. A step that hands on the same result twice makes it twice as large.`, from: 0, to: 0, path })
    return true
  }
  const look = (value: Json, schema: DataSchema | undefined, path: (string | number)[], isField: boolean): { checked: CheckedValue; type: ExprType; mayBeMissing?: ExprProblem } => {
    const complain = (code: ExprProblem['code'], message: string, at = path, to = 0) => found.errors.push({ code, message, from: 0, to, path: at })
    if (typeof value === 'string' && value.includes('${')) {
      const { type, references, errors, warnings, mayBeMissing, template } = checkTemplate(value, types)
      found.references.push(...references)
      found.errors.push(...errors.map((error) => ({ ...error, path })))
      const why = template && schema ? whyNotInto(template.type, schema, leavesOut) ?? whyNever(template.parts, schema) : null
      if (why) complain('wrong_type', why, path, value.length)
      const tooLong = template && schema && !why ? whyTooLong(template.type, schema) : null
      if (tooLong) found.warnings.push({ code: 'may_be_too_long', message: tooLong, from: 0, to: value.length, path })
      const lacks = template && schema && !why ? whatMayLack(template.type, schema) : null
      if (lacks) found.warnings.push({ code: 'may_be_missing', message: lacks, from: 0, to: value.length, path })
      const checked: CheckedValue = template ? { kind: 'template', template } : { kind: 'fixed', json: null }
      // a field that is only this reference is left out when there is no value
      const leftOut = isField && template ? mayBeMissing : undefined
      found.warnings.push(...warnings.filter((warning) => warning !== leftOut).map((warning) => ({ ...warning, path })))
      if (leftOut) return { checked, type: template!.type, mayBeMissing: leftOut }
      return { checked, type: type ?? UNKNOWN }
    }
    if (Array.isArray(value)) {
      if (schema && schema.type !== 'array') complain('wrong_type', checkData(schema, [])[0]?.message ?? 'A list does not fit here.')
      const items = value.map((item, index) => look(item, schema?.type === 'array' ? schema.items : undefined, [...path, index], false))
      const inside = [...new Set(items.map((item) => handedOn(item, [])))]
      const of = isTooMuch(inside, path) ? UNKNOWN : commonType(inside)
      return { checked: { kind: 'list', items: items.map(({ checked }) => checked), of }, type: { kind: 'list', of, ...(items.length > 0 && { least: items.length }) } }
    }
    if (typeof value === 'object' && value !== null) {
      if (schema && schema.type !== 'object') complain('wrong_type', checkData(schema, {})[0]?.message ?? 'A group of fields does not fit here.')
      const shape = schema?.type === 'object' ? schema : undefined
      for (const name of shape?.required ?? []) if (!Object.hasOwn(value, name)) complain('missing', `The field "${name}" is needed here.`)
      const fields = Object.entries(value).map(([name, item]) => {
        const at = [...path, name]
        const isKnown = !shape || Object.hasOwn(shape.properties, name)
        if (!isKnown) complain('unknown_field', unknownDataField(name, Object.keys(shape!.properties)), at)
        const inside = look(item, isKnown ? shape?.properties[name] : undefined, at, true)
        if (inside.mayBeMissing && shape?.required?.includes(name) && !shape.properties[name]?.nullable) {
          found.warnings.push({ ...inside.mayBeMissing, message: `${String(item).trim()} may be missing, and "${name}" is needed here: then this stops the run. Come here only when it is there: "when: not is_missing(${/^\$\{[^}]*\}/.exec(inside.mayBeMissing.message)![0]})".`, path: at })
        }
        return [name, inside] as const
      })
      return {
        checked: { kind: 'object', fields: fields.map(([name, { checked }]) => [name, checked] as const) },
        type: isTooMuch(fields.map(([, { type }]) => type), path) ? UNKNOWN : { kind: 'object', fields: Object.fromEntries(fields.map(([name, { type, checked, mayBeMissing }]) => [name, { type: handedOn({ type, checked }, fields), ...((mayBeMissing || value[name] === null) && { optional: true }) }])) },
      }
    }
    if (schema) for (const problem of checkData(schema, value)) complain(problem.code === 'wrong_value' ? 'wrong_value' : 'wrong_type', problem.message, [...path, ...problem.path])
    const isAmount = typeof value === 'string' && schema?.type === 'string' && schema.format === 'decimal' && (schema.currency ?? schema.currency_field) !== undefined
    const thousands = isAmount ? likeThousands(value, schema.currency) : null
    if (thousands) found.warnings.push({ code: 'like_thousands', message: thousands, from: 0, to: 0, path })
    if (typeof value === 'string') found.warnings.push(...notationWarnings(value, types).map((warning) => ({ ...warning, path })))
    const type: ExprType = typeof value === 'string' ? { kind: 'text', oneOf: [value] } : typeof value === 'number' ? WHOLE : typeof value === 'boolean' ? BOOLEAN : UNKNOWN
    return { checked: { kind: 'fixed', json: value }, type }
  }
  const { checked, type } = look(json, into, [], false)
  return { ...found, type, value: found.errors.length === 0 ? checked : null }
}

/** What stands in this field of a written value, when it is one reference and nothing else. */
function referenceIn(value: CheckedValue): Reference | null {
  const [only] = value.kind === 'template' ? value.template.parts : []
  return value.kind === 'template' && isAlone(value.template) && typeof only === 'object' && only.expr.kind === 'reference' ? only.expr.reference : null
}

interface Looked {
  type: ExprType
  checked: CheckedValue
}

/**
 * The type of a part of a written value for whoever gets it. An amount whose currency stood in the field beside it needs that field here too,
 * under any name: `{ total: "${input.sum}", money: "${input.currency}" }`.
 */
function handedOn({ type, checked }: Looked, beside: ReadonlyArray<readonly [name: string, field: Looked]>): ExprType {
  if (type.kind !== 'money' || type.currencyField === undefined) return type
  const amount = referenceIn(checked)
  if (!amount || !('path' in amount)) return type
  const says = writeReference({ ...amount, path: [...amount.path.slice(0, -1), type.currencyField] })
  const field = beside.find(([, other]) => { const one = referenceIn(other.checked); return one !== null && writeReference(one) === says }) ?? beside.find(([name, other]) => name === type.currencyField && other.type.kind === 'text')
  return { kind: 'money', currency: null, ...(field ? { currencyField: field[0] } : { lost: says }) }
}

/** An exact number is a text in JSON. A whole one that stands beside it in a written list becomes one too, so that all items are read in one way. */
function asWritten(json: Json, type: ExprType): Json {
  if (typeof json === 'number') return type.kind === 'decimal' || type.kind === 'money' ? String(json) : json
  if (Array.isArray(json)) return type.kind === 'list' ? json.map((item) => asWritten(item, type.of)) : json
  if (typeof json !== 'object' || json === null || type.kind !== 'object') return json
  return Object.fromEntries(Object.entries(json).map(([name, item]) => [name, Object.hasOwn(type.fields, name) ? asWritten(item, type.fields[name]!.type) : item]))
}

export type ValueResult = { ok: true; value: Json } | { ok: false; problem: ValueProblem }

/**
 * The value with everything filled in. A field that is only a reference to something missing is left out: whether it may be missing is
 * decided by the schema of the one who receives it, and `writeInto` writes null where that is what it wants. Inside a longer text and in a list a missing value is an error.
 */
export function evaluateValue(value: CheckedValue, values: ExprValues): ValueResult {
  return filled(value, values, { left: VALUE_LIMIT })
}

/** `room`: the characters that are left for the whole value. It is counted while the value grows, because a list is copied. */
function filled(value: CheckedValue, values: ExprValues, room: { left: number }): ValueResult {
  const fits = (json: Json): ValueResult => {
    room.left -= sizeOf(json, room.left)
    return room.left < 0 ? { ok: false, problem: { ...TOO_LARGE, path: [] } } : { ok: true, value: json }
  }
  switch (value.kind) {
    case 'fixed': return fits(value.json)
    case 'template': {
      const result = evaluateTemplate(value.template, values)
      return result.ok ? fits(result.value) : { ok: false, problem: { ...result.problem, path: [] } }
    }
    case 'list': {
      const items: Json[] = []
      for (const [index, item] of value.items.entries()) {
        const result = filled(item, values, room)
        if (!result.ok) return below(index, result.problem)
        items.push(result.value)
        room.left--
      }
      return { ok: true, value: items.map((item) => asWritten(item, value.of)) }
    }
    case 'object': {
      const fields: Array<[string, Json]> = []
      for (const [name, item] of value.fields) {
        const result = filled(item, values, room)
        if (!result.ok) {
          if (result.problem.code === 'missing' && item.kind === 'template' && isAlone(item.template)) continue
          return below(name, result.problem)
        }
        fields.push([name, result.value])
        room.left -= name.length + 4
      }
      return { ok: true, value: Object.fromEntries(fields) }
    }
  }
}

const below = (name: string | number, problem: ValueProblem): ValueResult => ({ ok: false, problem: { ...problem, path: [name, ...problem.path] } })

/**
 * A whole number as the text of an amount, where the schema wants an amount. A field without a value is null where it has to be there and
 * may be null, and is left out where it may be missing and may not be null, also inside a group that was handed on as a whole. A right number with
 * check digits is written without its spaces. Everything else stays as it is.
 */
export function writeInto(json: Json, schema: DataSchema): Json {
  if (typeof json === 'number' && schema.type === 'string' && schema.format === 'decimal') return String(json)
  if (typeof json === 'string' && schema.type === 'string' && isCheckedNumber(schema.format)) return spelled(schema.format, json)
  if (Array.isArray(json) && schema.type === 'array') return json.map((item) => writeInto(item, schema.items))
  if (typeof json === 'object' && json !== null && !Array.isArray(json) && schema.type === 'object') {
    const fields = Object.entries(json).flatMap(([name, item]): Array<[string, Json]> => {
      const field = Object.hasOwn(schema.properties, name) ? schema.properties[name]! : undefined
      if (item === null && field && !field.nullable && !schema.required?.includes(name)) return []
      return [[name, field ? writeInto(item, field) : item]]
    })
    for (const name of schema.required ?? []) if (!Object.hasOwn(json, name) && schema.properties[name]?.nullable) fields.push([name, null])
    return Object.fromEntries(fields)
  }
  return json
}

