/**
 * What an answer in XML says, in the same shape as JSON, by a rule that is written down (docs/agents/xml.md). XML does not say of itself what
 * is a list and what is a number, so the shape that the package names for the answer decides it: one entry of a list stays a list.
 */
import type { DataSchema, ObjectData } from '../schema/data.ts'
import type { Json } from '../schema/values.ts'
import type { XmlElement } from './read.ts'

const INSTANCE = 'http://www.w3.org/2001/XMLSchema-instance'
/** The text of an element that has attributes too. */
export const OWN_TEXT = '_text'
/** Stands in front of the name of an attribute. */
export const ATTRIBUTE_SIGN = '_'

/** Short names of namespaces, for elements of the same name in two of them: `{ b: "http://acme.test/bank" }` makes `b_Id` of an `Id` there. */
export type NamespaceNames = Readonly<Record<string, string>>

/** The name of a field for a name in XML: every sign that a field cannot have is "_". */
export const fieldOfName = (name: string): string => name.replaceAll(/[^A-Za-z0-9_]/g, '_')

/** There is no value: the element is not there, says `xsi:nil`, or is empty where no text is expected. */
const NOTHING = Symbol('nothing')
type Found = Json | typeof NOTHING

export interface XmlValueOptions {
  namespaces?: NamespaceNames
}

/** The value of the outermost element. Its own name is not a part of it. */
export function valueOfXml(root: XmlElement, schema: DataSchema | null, { namespaces = {} }: XmlValueOptions = {}): Json {
  const names = new Map(Object.entries(namespaces).map(([name, space]) => [space, name]))
  const nameOf = (name: string, space: string): string => {
    const short = names.get(space)
    return fieldOfName(short === undefined ? name : `${short}_${name}`)
  }

  function object(element: XmlElement, schema: ObjectData | null): Json {
    const fields = new Map<string, XmlElement[]>()
    for (const child of element.children) {
      const name = nameOf(child.name, child.space)
      const same = fields.get(name)
      if (same) same.push(child)
      else fields.set(name, [child])
    }
    const value: Record<string, Json> = {}
    const put = (name: string, found: Found) => {
      // `__proto__` is a name like others
      if (found !== NOTHING) Object.defineProperty(value, name, { value: found, enumerable: true, configurable: true, writable: true })
    }
    for (const { name, space, value: text } of element.attributes) {
      const field = ATTRIBUTE_SIGN + nameOf(name, space)
      put(field, scalar(text, fieldOf(schema, field)))
    }
    if (element.text.trim() !== '') put(OWN_TEXT, scalar(element.text, fieldOf(schema, OWN_TEXT)))
    for (const [name, all] of fields) {
      const field = fieldOf(schema, name)
      put(name, field?.type === 'array' ? all.map((one) => itemOf(one, field.items)) : all.length > 1 ? all.map((one) => itemOf(one, null)) : of(all[0]!, field))
    }
    // a list without an entry is an empty list: XML has no other way to write one
    for (const [name, field] of Object.entries(schema?.properties ?? {})) if (field.type === 'array' && !Object.hasOwn(value, name)) put(name, [])
    return value
  }

  const itemOf = (element: XmlElement, schema: DataSchema | null): Json => {
    const found = of(element, schema)
    return found === NOTHING ? null : found
  }

  function of(element: XmlElement, schema: DataSchema | null): Found {
    const isNil = element.attributes.some(({ name, space, value }) => name === 'nil' && space === INSTANCE && /^\s*(true|1)\s*$/.test(value))
    if (isNil) return schema?.nullable === true || schema === null ? null : NOTHING
    if (schema?.type === 'object') return object(element, schema)
    // what holds nothing but its entries: the list has no name of its own
    if (schema?.type === 'array') return element.children.map((child) => itemOf(child, schema.items))
    if (element.children.length > 0 || (schema === null && element.attributes.some(isOwn))) return object(element, null)
    return scalar(element.text, schema)
  }

  const found = of(root, schema)
  return found === NOTHING ? null : found
}

const isOwn = ({ space }: { space: string }): boolean => space !== INSTANCE
const fieldOf = (schema: ObjectData | null, name: string): DataSchema | null => (schema && Object.hasOwn(schema.properties, name) ? schema.properties[name]! : null)

/** The same rule for a value that comes as a text from somewhere else, such as the cell of a table. Undefined: there is none. */
export function valueOfText(text: string, schema: DataSchema): Json | undefined {
  const found = scalar(text, schema)
  return found === NOTHING ? undefined : found
}

/** A text as the value that the package names there. One that does not fit stays a text, and then whoever compares it says what is wrong. */
function scalar(text: string, schema: DataSchema | null): Found {
  if (schema === null) return text
  if (schema.type === 'string' && (schema.format === undefined || schema.format === 'file')) return text
  // the kinds of XML Schema other than texts have no spaces at their ends
  const bare = text.trim()
  if (bare === '') return schema.nullable === true ? null : NOTHING
  switch (schema.type) {
    case 'boolean': return bare === 'true' || bare === '1' ? true : bare === 'false' || bare === '0' ? false : bare
    case 'integer': {
      const digits = /^[+-]?\d+(?:\.0+)?$/.test(bare) ? Number(bare) : Number.NaN
      return Number.isSafeInteger(digits) ? digits + 0 : bare
    }
    case 'string':
      // a number of JSON has no zeros at its end
      if (schema.format === 'decimal') return schema.sent_as === 'number' ? decimal(bare).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '') : decimal(bare)
      // xs:date may name a zone behind the day: the day is the same
      if (schema.format === 'date') return bare.replace(/^(\d{4}-\d{2}-\d{2})(?:Z|[+-]\d{2}:\d{2})$/, '$1')
      return bare
    default: return bare
  }
}

/** Nobody reads a number with more zeros than this. */
const MOST_ZEROS = 40

/** `+0059.700` as `59.7`, and `1.5E3` as `1500`: XML Schema lets a number be written in several ways. */
function decimal(text: string): string {
  const [, sign, before = '', behind = '', exponent = '0'] = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(text) ?? []
  const shift = Number(exponent)
  if (sign === undefined || (before === '' && behind === '') || Math.abs(shift) > MOST_ZEROS) return text
  const all = `${'0'.repeat(Math.max(0, -before.length - shift))}${before}${behind}`.padEnd(before.length + shift, '0')
  const point = Math.max(0, before.length + shift)
  const [whole, fraction] = [all.slice(0, point), all.slice(point)]
  const digits = whole.replace(/^0+(?=\d)/, '') || '0'
  // six digits are what an amount has. More of them are only taken away where they say nothing
  const rest = fraction.length > 6 ? fraction.slice(0, 6) + fraction.slice(6).replace(/0+$/, '') : fraction
  const isZero = /^0*$/.test(whole + fraction)
  return `${sign === '-' && !isZero ? '-' : ''}${digits}${rest === '' ? '' : `.${rest}`}`
}
