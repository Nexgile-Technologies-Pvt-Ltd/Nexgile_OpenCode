/** From the shape of an input or an output (`DataSchema` of the package) to the type of an expression, and back to whether it fits. */
import { startOf } from '../cut/index.ts'
import type { DataSchema } from '../schema/data.ts'
import { written } from '../signs/index.ts'
import { wider } from './comparable.ts'
import { isNumber, sayType } from './types.ts'
import type { ExprField, ExprType } from './types.ts'

/** A schema is made once and never changed, and many steps ask for the type of the same one. */
const typesOfData = new WeakMap<DataSchema, ExprType>()

/** The type of a value of this shape. `nullable` and `required` belong to the field: `fieldOfData`. */
export function typeOfData(schema: DataSchema): ExprType {
  let type = typesOfData.get(schema)
  if (!type) typesOfData.set(schema, (type = madeOf(schema)))
  return type
}

function madeOf(schema: DataSchema): ExprType {
  switch (schema.type) {
    case 'integer': return { kind: 'whole' }
    case 'boolean': return { kind: 'boolean' }
    case 'array': return {
      kind: 'list',
      of: typeOfData(schema.items),
      ...(schema.maxItems !== undefined && { most: schema.maxItems }),
      ...(schema.minItems !== undefined && { least: schema.minItems }),
      ...(schema.items.nullable && { gaps: true }),
    }
    case 'object': return {
      kind: 'object',
      fields: Object.fromEntries(Object.entries(schema.properties).map(([name, field]) => [name, fieldOfData(field, schema.required?.includes(name) ?? false)])),
    }
    case 'string':
      if (schema.format === 'date') return { kind: 'date' }
      if (schema.format === 'date-time') return { kind: 'time' }
      if (schema.format === 'decimal') {
        if (schema.currency !== undefined) return { kind: 'money', currency: schema.currency }
        return schema.currency_field === undefined ? { kind: 'decimal' } : { kind: 'money', currency: null, currencyField: schema.currency_field }
      }
      if (schema.enum) return { kind: 'text', oneOf: schema.enum }
      return { kind: 'text', ...(schema.maxLength !== undefined && { most: schema.maxLength }), ...(schema.format === 'file' && { isFile: true }) }
  }
}

export function fieldOfData(schema: DataSchema, isRequired: boolean): ExprField {
  const type = typeOfData(schema)
  return isRequired && !schema.nullable ? { type } : { type, optional: true }
}

/** The shape of a value of this type: the way back of `typeOfData`. Null when a part of it is not known, unless `unknown` says what stands there. */
export function dataOfType(type: ExprType, unknown: DataSchema | null = null): DataSchema | null {
  switch (type.kind) {
    case 'text': return type.isFile ? { type: 'string', format: 'file' } : { type: 'string', ...(type.oneOf && { enum: [...type.oneOf] }) }
    case 'whole': return { type: 'integer' }
    case 'decimal': return { type: 'string', format: 'decimal' }
    case 'money': return { type: 'string', format: 'decimal', ...(type.currency !== null && { currency: type.currency }), ...(type.currency === null && type.currencyField !== undefined && { currency_field: type.currencyField }) }
    case 'boolean': return { type: 'boolean' }
    case 'date': return { type: 'string', format: 'date' }
    case 'time': return { type: 'string', format: 'date-time' }
    case 'list': {
      const items = dataOfType(type.of, unknown)
      return items && { type: 'array', items }
    }
    case 'object': {
      const properties: Record<string, DataSchema> = {}
      for (const [name, field] of Object.entries(type.fields)) {
        const inside = dataOfType(field.type, unknown)
        if (!inside) return null
        properties[name] = inside
      }
      const required = Object.keys(type.fields).filter((name) => !type.fields[name]!.optional)
      return { type: 'object', properties, ...(required.length > 0 && { required }) }
    }
    case 'unknown': return unknown
  }
}

/** Exact numbers, amounts, dates and times are texts in JSON. */
const IS_TEXT_IN_JSON = new Set<ExprType['kind']>(['text', 'decimal', 'money', 'date', 'time'])

/**
 * How many values a type describes, with those inside it. The same type can stand in many places of another one, and then it counts each time:
 * whoever goes through the type meets it there each time too.
 */
export function valuesIn(type: ExprType): number {
  if (type.kind !== 'list' && type.kind !== 'object') return 1
  let count = counted.get(type)
  if (count === undefined) {
    count = type.kind === 'list' ? 1 + valuesIn(type.of) : Object.values(type.fields).reduce((all, field) => all + valuesIn(field.type), 1)
    counted.set(type, count)
  }
  return count
}
const counted = new WeakMap<ExprType, number>()

/** What two results have in common, for the steps that hand on both of them again and again. */
const pairs = new WeakMap<ExprType, WeakMap<ExprType, ExprType>>()

/** One type for several values, such as the items of a written list: what holds for each of them. `unknown` when nothing does. */
export function commonType(types: readonly ExprType[]): ExprType {
  const [first, second] = types
  if (!first) return { kind: 'unknown' }
  // the same value several times says nothing more than once
  if (!second || types.every((type) => type === first)) return first
  if (types.length > 2) return commonOf(types)
  let withFirst = pairs.get(first)
  if (!withFirst) pairs.set(first, (withFirst = new WeakMap()))
  let common = withFirst.get(second)
  if (!common) withFirst.set(second, (common = commonOf(types)))
  return common
}

function commonOf(types: readonly ExprType[]): ExprType {
  const every = <K extends ExprType['kind']>(kind: K): Extract<ExprType, { kind: K }>[] | null => (types.every((type) => type.kind === kind) ? (types as Extract<ExprType, { kind: K }>[]) : null)
  const largest = (all: readonly { most?: number }[]) => (all.every(({ most }) => most !== undefined) ? { most: all.reduce((so, { most }) => Math.max(so, most!), 0) } : {})

  const texts = every('text')
  if (texts) return texts.every(({ oneOf }) => oneOf) ? { kind: 'text', oneOf: [...new Set(texts.flatMap(({ oneOf }) => oneOf!))] } : { kind: 'text', ...largest(texts), ...(texts.every(({ isFile }) => isFile) && { isFile: true }) }
  const lists = every('list')
  if (lists) {
    const least = lists.reduce((so, list) => Math.min(so, list.least ?? 0), Infinity)
    return { kind: 'list', of: commonType(lists.map((list) => list.of)), ...largest(lists), ...(least > 0 && { least }), ...(lists.some(({ gaps }) => gaps) && { gaps: true }) }
  }
  const objects = every('object')
  if (objects) {
    const names = new Set(objects.flatMap(({ fields }) => Object.keys(fields)))
    const field = (name: string): ExprField => {
      const there: ExprType[] = []
      let isSure = true
      for (const { fields } of objects) {
        const one = Object.hasOwn(fields, name) ? fields[name]! : undefined
        if (one) there.push(one.type)
        if (!one || one.optional) isSure = false
      }
      const type = commonType(there)
      return isSure ? { type } : { type, optional: true }
    }
    return { kind: 'object', fields: Object.fromEntries([...names].map((name) => [name, field(name)])) }
  }
  if (types.every((type) => isNumber(type) || type.kind === 'money')) {
    const currencies = new Set(types.flatMap((type) => (type.kind === 'money' ? [type.currency] : [])))
    const lost = types.find((type) => type.kind === 'money' && type.lost !== undefined)
    return currencies.size > 1 ? { kind: 'unknown' } : (lost ?? types.reduce(wider))
  }
  if (types.every(({ kind }) => kind === types[0]!.kind)) return types[0]!
  return { kind: types.every(({ kind }) => IS_TEXT_IN_JSON.has(kind)) ? 'text' : 'unknown' }
}

/**
 * Why a value of this type cannot stand where the schema wants another one, or null. Exact numbers, dates and times are texts in JSON, so
 * they may stand in a field for any text. A whole number may stand in a field for an amount: `writeInto` makes a text of it.
 */
export function whyNotInto(type: ExprType, schema: DataSchema, leavesOut = false): string | null {
  const wanted = typeOfData(schema)
  const wrong = (hint = '') => `This has to be ${sayType(wanted)}, and it is ${sayType(type)}.${hint}`
  if (type.kind === 'unknown') return `This has to be ${sayType(wanted)}, and no schema says what it is. Describe it in the schema where it comes from.`
  switch (wanted.kind) {
    case 'text': {
      if (type.kind === 'whole' || type.kind === 'boolean' || type.kind === 'list' || type.kind === 'object') return wrong()
      const never = type.kind === 'text' && wanted.oneOf && type.oneOf?.find((one) => !wanted.oneOf!.includes(one))
      return never ? `"${written(startOf(never, 60))}" is not one of the possible values: ${wanted.oneOf!.slice(0, 20).map((one) => `"${written(one)}"`).join(', ')}.` : null
    }
    case 'decimal': return type.kind === 'decimal' || type.kind === 'whole' || type.kind === 'money' ? null : wrong(type.kind === 'text' ? ' Write "format: decimal" in the schema where it comes from.' : '')
    case 'money':
      if (type.kind === 'money') return wanted.currency !== null && type.currency !== null && wanted.currency !== type.currency ? wrong(' Nothing is converted.') : null
      return type.kind === 'decimal' || type.kind === 'whole' ? null : wrong(type.kind === 'text' ? ' Write "format: decimal" in the schema where it comes from.' : '')
    case 'list': {
      if (type.kind !== 'list' || schema.type !== 'array') return wrong()
      const why = whyNotInto(type.of, schema.items, leavesOut)
      return why && wrong(` Its items do not fit: ${why}`)
    }
    case 'object': {
      if (type.kind !== 'object' || schema.type !== 'object') return wrong()
      for (const name of schema.required ?? []) if (!Object.hasOwn(type.fields, name)) return `The field "${name}" is needed here, and this object does not have it.`
      for (const [name, field] of Object.entries(type.fields)) {
        if (!Object.hasOwn(schema.properties, name)) {
          if (leavesOut) continue
          return `This object has a field "${name}" that is not known here. Name the fields one by one.`
        }
        const why = whyNotInto(field.type, schema.properties[name]!, leavesOut)
        if (why) return `Its field "${name}" does not fit. ${why}`
      }
      return null
    }
    default: return type.kind === wanted.kind ? null : wrong()
  }
}

/**
 * Why a value of this type can be longer than the schema takes, or null. Only where both say a length: then the value fits as long as it is
 * short, and the first long one stops the run.
 */
export function whyTooLong(type: ExprType, schema: DataSchema): string | null {
  if (type.kind === 'text' && schema.type === 'string') return tooMany(type.most, schema.maxLength, 'text', 'characters', 'maxLength')
  if (type.kind === 'list' && schema.type === 'array') return tooMany(type.most, schema.maxItems, 'list', 'items', 'maxItems') ?? within('In its items', whyTooLong(type.of, schema.items))
  if (type.kind !== 'object' || schema.type !== 'object') return null
  for (const [name, field] of Object.entries(type.fields)) {
    const why = Object.hasOwn(schema.properties, name) ? whyTooLong(field.type, schema.properties[name]!) : null
    if (why) return within(`In its field "${name}"`, why)
  }
  return null
}

/**
 * What a list or a group of fields may lack that the schema needs, or null: `writeInto` leaves out a field without a value, and here it is
 * inside something that is handed on as a whole, so nobody can ask about it.
 */
export function whatMayLack(type: ExprType, schema: DataSchema): string | null {
  if (type.kind === 'list' && schema.type === 'array') {
    if (type.gaps && !schema.items.nullable) return 'An item of this list may be null, and a value is needed here: then this stops the run. Take "nullable" out of the items where the list comes from, or write it into the items here.'
    return within('In its items', whatMayLack(type.of, schema.items))
  }
  if (type.kind !== 'object' || schema.type !== 'object') return null
  for (const [name, field] of Object.entries(type.fields)) {
    if (!Object.hasOwn(schema.properties, name)) continue
    const taken = schema.properties[name]!
    if (field.optional && !taken.nullable && schema.required?.includes(name)) {
      return `The field "${name}" may be missing, and it is needed here: then this stops the run. Name "${name}" under "required" where it comes from, or take it out of "required" here.`
    }
    const why = whatMayLack(field.type, taken)
    if (why) return within(`In its field "${name}"`, why)
  }
  return null
}

const within = (where: string, why: string | null): string | null => why && `${where}: ${why.charAt(0).toLowerCase()}${why.slice(1)}`

const tooMany = (can: number | undefined, taken: number | undefined, what: string, of: string, word: string): string | null =>
  can === undefined || taken === undefined || can <= taken
    ? null
    : `This ${what} can have ${can} ${of}, and only ${taken} are taken here. A longer one stops the run. Write "${word}: ${taken}" in the schema where it comes from, or a larger number in the schema that takes it.`
