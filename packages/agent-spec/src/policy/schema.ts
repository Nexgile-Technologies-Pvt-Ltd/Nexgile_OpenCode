/**
 * What Cedar knows about a package: who may ask, for which action, about which object and with which input. The same schema tells the check
 * whether a policy names something that is not there, and says how the input of a call is written for Cedar.
 *
 * Plain data, so it needs no engine and runs in a browser. docs/agents/policies.md is the guide for people.
 */
import type { AgentPackage, DataSchema, Json, ObjectData } from '../schema/index.ts'

export type CedarType =
  | { type: 'String' | 'Long' | 'Boolean' }
  | { type: 'Extension'; name: 'decimal' | 'datetime' }
  | { type: 'Set'; element: CedarType }
  | { type: 'Entity'; name: string }
  | CedarRecord
export interface CedarRecord {
  type: 'Record'
  attributes: Record<string, CedarType & { required: boolean }>
}
export interface CedarSchema {
  /** The namespace without a name: a policy writes `Agent::"reader"`. */
  '': {
    entityTypes: Record<string, { memberOfTypes?: string[] }>
    actions: Record<string, { appliesTo: { principalTypes: string[]; resourceTypes: string[]; context: CedarRecord } }>
  }
}

export const AREA_TYPE = 'Area'
const PRINCIPALS = ['Agent', 'Workflow', 'Person']
/** Words of Cedar that cannot be the name of a type. */
const RESERVED = new Set(['true', 'false', 'if', 'then', 'else', 'in', 'is', 'like', 'has', '__cedar'])

/**
 * The type of a business object in a policy: `resource is customer_record` for the object `customer-record`. An id has small letters only,
 * so it is never one of the types with a capital, and no two ids have the same type.
 */
export function resourceTypeOf(object: string): string {
  const name = object.replaceAll('-', '_')
  return /^[0-9]/.test(name) || RESERVED.has(name) ? `_${name}` : name
}

/** Cedar takes a field with such a name for something of its own. */
const isCedarsOwn = (name: string): boolean => name.startsWith('__')

function typeOf(schema: DataSchema): CedarType {
  switch (schema.type) {
    case 'string':
      if (schema.format === 'decimal') return { type: 'Extension', name: 'decimal' }
      return schema.format === 'date' || schema.format === 'date-time' ? { type: 'Extension', name: 'datetime' } : { type: 'String' }
    case 'integer':
      return { type: 'Long' }
    case 'boolean':
      return { type: 'Boolean' }
    case 'array':
      return { type: 'Set', element: typeOf(schema.items) }
    case 'object':
      return recordOf(schema)
  }
}
function recordOf({ properties, required = [] }: ObjectData): CedarRecord {
  const fields = Object.entries(properties).filter(([name]) => !isCedarsOwn(name))
  // Cedar has no null: a field that may be null may be missing
  return { type: 'Record', attributes: Object.fromEntries(fields.map(([name, field]) => [name, { ...typeOf(field), required: required.includes(name) && field.nullable !== true }])) }
}

/** The schema of a package. An action and a read are both an `Action`, by their id. */
export function cedarSchemaOf(pkg: Pick<AgentPackage, 'actions' | 'reads' | 'objects'>): CedarSchema {
  const entityTypes: CedarSchema['']['entityTypes'] = { Agent: {}, Workflow: {}, Role: {}, Person: { memberOfTypes: ['Role'] }, [AREA_TYPE]: {} }
  for (const id of Object.keys(pkg.objects)) entityTypes[resourceTypeOf(id)] = {}
  const actions: CedarSchema['']['actions'] = {}
  for (const [id, { object, input }] of [...Object.entries(pkg.reads), ...Object.entries(pkg.actions)]) {
    const resource = object === undefined ? AREA_TYPE : resourceTypeOf(object)
    // an object that the package does not have is a finding of its own
    entityTypes[resource] ??= {}
    actions[id] = {
      appliesTo: {
        principalTypes: PRINCIPALS,
        resourceTypes: [resource],
        context: {
          type: 'Record',
          attributes: {
            input: { ...recordOf(input), required: true },
            area: { type: 'String', required: true },
            mode: { type: 'String', required: true },
            time: { type: 'Extension', name: 'datetime', required: true },
            person: { type: 'Entity', name: 'Person', required: false },
          },
        },
      },
    }
  }
  return { '': { entityTypes, actions } }
}

// --- Values -------------------------------------------------------------------------------------------------------------------------------

/** A value as Cedar reads it from JSON. */
export type CedarValue = string | number | boolean | CedarValue[] | { [name: string]: CedarValue } | { __extn: { fn: 'decimal' | 'datetime'; arg: string } }

/** A value of the input that Cedar cannot hold as it is. No policy may decide about it. */
export class NotForCedar extends Error {
  readonly path: readonly (string | number)[]

  constructor(path: readonly (string | number)[], why: string) {
    super(`${path.join('.')}: ${why}`)
    this.path = path
    this.name = 'NotForCedar'
  }
}

const MOST_DECIMAL = 2n ** 63n
/** With four digits after the point at most, which are all that Cedar has. Zeros behind them say nothing. */
function decimalOf(value: string, path: readonly (string | number)[]): CedarValue {
  const [whole = '', digits = ''] = value.split('.')
  const fraction = digits.replace(/0+$/, '')
  if (fraction.length > 4) throw new NotForCedar(path, 'a policy can compare an amount with at most four digits after the point.')
  const count = BigInt(whole.replace('-', '') + fraction.padEnd(4, '0'))
  if (count > (value.startsWith('-') ? MOST_DECIMAL : MOST_DECIMAL - 1n)) throw new NotForCedar(path, 'this amount is too large for a policy.')
  return { __extn: { fn: 'decimal', arg: `${whole}.${fraction || '0'}` } }
}

/** `2027-01-31T14:30:00+01:00` as the same moment in UTC, to the millisecond. */
export function cedarMoment(value: string, path: readonly (string | number)[] = []): CedarValue {
  const at = new Date(value)
  const text = Number.isNaN(at.getTime()) ? '' : at.toISOString()
  if (!/^\d{4}-/.test(text)) throw new NotForCedar(path, 'a policy cannot compare this moment.')
  return { __extn: { fn: 'datetime', arg: text } }
}

/** A checked value of this shape for Cedar. What is null or not there is left out. Throws `NotForCedar`. */
export function cedarValue(schema: DataSchema, value: Json, path: readonly (string | number)[] = []): CedarValue {
  const wrong = () => new NotForCedar(path, 'this value does not have the type of its field.')
  switch (schema.type) {
    case 'string':
      if (typeof value !== 'string') throw wrong()
      if (schema.format === 'decimal') return decimalOf(value, path)
      if (schema.format === 'date') return { __extn: { fn: 'datetime', arg: value } }
      return schema.format === 'date-time' ? cedarMoment(value, path) : value
    case 'integer':
      if (!Number.isSafeInteger(value)) throw wrong()
      return value as number
    case 'boolean':
      if (typeof value !== 'boolean') throw wrong()
      return value
    case 'array':
      if (!Array.isArray(value)) throw wrong()
      return value.flatMap((item, index) => (item === null ? [] : [cedarValue(schema.items, item, [...path, index])]))
    case 'object': {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) throw wrong()
      const fields: { [name: string]: CedarValue } = {}
      for (const [name, item] of Object.entries(value)) {
        if (item === null) continue
        const field = Object.hasOwn(schema.properties, name) ? schema.properties[name] : undefined
        if (!field || isCedarsOwn(name)) throw new NotForCedar([...path, name], 'a policy cannot see this field.')
        fields[name] = cedarValue(field, item, [...path, name])
      }
      return fields
    }
  }
}
