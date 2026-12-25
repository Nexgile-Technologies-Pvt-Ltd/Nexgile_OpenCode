/** From the shape of an input or an output (`DataSchema` of the package) to the type of an expression, and back to whether it fits. */
import type { DataSchema } from '../schema/data.ts'
import { sayType } from './types.ts'
import type { ExprField, ExprType } from './types.ts'

/** The type of a value of this shape. `nullable` and `required` belong to the field: `fieldOfData`. */
export function typeOfData(schema: DataSchema): ExprType {
  switch (schema.type) {
    case 'integer': return { kind: 'whole' }
    case 'boolean': return { kind: 'boolean' }
    case 'array': return { kind: 'list', of: typeOfData(schema.items) }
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
      return schema.enum ? { kind: 'text', oneOf: schema.enum } : { kind: 'text' }
  }
}

export function fieldOfData(schema: DataSchema, isRequired: boolean): ExprField {
  const type = typeOfData(schema)
  return isRequired && !schema.nullable ? { type } : { type, optional: true }
}

/**
 * Why a value of this type cannot stand where the schema wants another one, or null. Exact numbers, dates and times are texts in JSON, so
 * they may stand in a field for any text. A whole number may stand in a field for an amount: `writeInto` makes a text of it.
 */
export function whyNotInto(type: ExprType, schema: DataSchema): string | null {
  const wanted = typeOfData(schema)
  const wrong = (hint = '') => `This has to be ${sayType(wanted)}, and it is ${sayType(type)}.${hint}`
  if (type.kind === 'unknown') return `This has to be ${sayType(wanted)}, and no schema says what it is. Describe it in the schema where it comes from.`
  switch (wanted.kind) {
    case 'text': {
      if (type.kind === 'whole' || type.kind === 'boolean' || type.kind === 'list' || type.kind === 'object') return wrong()
      const never = type.kind === 'text' && wanted.oneOf && type.oneOf?.find((one) => !wanted.oneOf!.includes(one))
      return never ? `"${never.slice(0, 60)}" is not one of the possible values: ${wanted.oneOf!.slice(0, 20).map((one) => `"${one}"`).join(', ')}.` : null
    }
    case 'decimal': return type.kind === 'decimal' || type.kind === 'whole' || type.kind === 'money' ? null : wrong(type.kind === 'text' ? ' Write "format: decimal" in the schema where it comes from.' : '')
    case 'money':
      if (type.kind === 'money') return wanted.currency !== null && type.currency !== null && wanted.currency !== type.currency ? wrong(' Nothing is converted.') : null
      return type.kind === 'decimal' || type.kind === 'whole' ? null : wrong(type.kind === 'text' ? ' Write "format: decimal" in the schema where it comes from.' : '')
    case 'list': return type.kind === 'list' && schema.type === 'array' ? whyNotInto(type.of, schema.items) && wrong(` Its items do not fit: ${whyNotInto(type.of, schema.items)}`) : wrong()
    case 'object': {
      if (type.kind !== 'object' || schema.type !== 'object') return wrong()
      for (const name of schema.required ?? []) if (!Object.hasOwn(type.fields, name)) return `The field "${name}" is needed here, and this object does not have it.`
      for (const [name, field] of Object.entries(type.fields)) {
        if (!Object.hasOwn(schema.properties, name)) return `This object has a field "${name}" that is not known here. Name the fields one by one.`
        const why = whyNotInto(field.type, schema.properties[name]!)
        if (why) return `Its field "${name}" does not fit. ${why}`
      }
      return null
    }
    default: return type.kind === wanted.kind ? null : wrong()
  }
}
