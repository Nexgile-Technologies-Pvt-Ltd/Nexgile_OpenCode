/**
 * The types of a WSDL file (XML Schema) in two forms: as the schemas of JSON that everything behind reads, and as what stands in the XML, to
 * write a call. Both name a field by the same rule: `@nexgile/agent-spec/xml` (docs/agents/xml.md).
 *
 * https://www.w3.org/TR/xmlschema-1/ and https://www.w3.org/TR/xmlschema-2/, read on 28 December 2026.
 */
import { attributeOf, childrenOf, fieldOfName, OWN_TEXT, qualifiedName, type XmlElement } from '@nexgile/agent-spec/xml'
import type { Fields, Value } from './file.ts'
import { isMoneyName, type Use } from './shapes.ts'

export const XSD = 'http://www.w3.org/2001/XMLSchema'
/** Types that lead to one another, such as an extension of an extension. */
const MOST_BASES = 50
/** Fields of all types together. No system has so many, and a small file can ask for millions, with groups in groups. */
const MOST_FIELDS = 300_000
export class TooManyFields extends Error {}

interface Name { name: string; space: string }
/** The schema in which something stands: it says to which namespace a name belongs. */
interface Around { space: string; elementsQualified: boolean; attributesQualified: boolean }
interface Declared { element: XmlElement; around: Around }

export type XmlType =
  | { kind: 'simple'; element: Declared | null; builtIn: string }
  | { kind: 'group'; /** Of the type, or of the element that alone has it. */ name: string; from: Declared }
  /** The file does not say what it holds. */
  | { kind: 'unknown' }
  | { kind: 'missing'; ref: string }

export interface XmlField extends Name {
  /** How the field is called in a value: `Order_No`, `_unit`. */
  field: string
  isAttribute: boolean
  needed: boolean
  isList: boolean
  least?: number
  most?: number
  /** `xsi:nil` is possible. */
  canBeNil: boolean
  type: XmlType
  description: string
  usual?: string
  fixed?: string
  /** It comes again together with others, in turns, which no list of its own can say. */
  inTurns?: true
}
export interface XmlGroup {
  fields: XmlField[]
  /** One of these ways has to be there: for each, the fields that it needs. */
  oneOf: string[][]
}

type Occurs = Pick<XmlField, 'needed' | 'isList' | 'least' | 'most' | 'inTurns'>

const WHOLE: Readonly<Record<string, Fields>> = {
  integer: { format: 'int64' }, long: { format: 'int64' }, unsignedLong: { format: 'int64', minimum: 0 },
  int: {}, short: {}, byte: {}, unsignedInt: { minimum: 0 }, unsignedShort: { minimum: 0 }, unsignedByte: { minimum: 0 },
  nonNegativeInteger: { minimum: 0 }, positiveInteger: { minimum: 1 }, nonPositiveInteger: { maximum: 0 }, negativeInteger: { maximum: -1 },
}
/** Signs that have another meaning in a name of JSON, so that a type can stand behind a `$ref`. */
const inRef = (name: string): string => encodeURIComponent(name.replaceAll('~', '~0').replaceAll('/', '~1'))
const wordsIn = (element: XmlElement): string => [element.text, ...element.children.map(wordsIn)].join(' ')
/** What a person wrote about an element, wherever it is allowed. */
export const wordsOfXml = (element: XmlElement): string => wordsIn(element).replace(/\s+/g, ' ').trim()

export class XmlTypes {
  private readonly named: Record<'element' | 'attribute' | 'type' | 'group' | 'attributeGroup', Map<string, Declared>> = { element: new Map(), attribute: new Map(), type: new Map(), group: new Map(), attributeGroup: new Map() }
  /** Where a namespace is said to be described, when it is not in this file. */
  private readonly places = new Map<string, string>()
  private readonly groups = new Map<XmlElement, XmlGroup>()
  /** The name of each type in the schemas of JSON. Two types can have the same one in different namespaces. */
  private readonly names = new Map<XmlElement, string>()
  private readonly taken = new Set<string>()
  /** By use and name: what is sent and what comes back differ. */
  readonly schemas: Record<Use, Fields> = { input: {}, output: {} }

  constructor(schemas: readonly XmlElement[]) {
    for (const schema of schemas) {
      const around: Around = { space: attributeOf(schema, 'targetNamespace') ?? '', elementsQualified: attributeOf(schema, 'elementFormDefault') === 'qualified', attributesQualified: attributeOf(schema, 'attributeFormDefault') === 'qualified' }
      for (const element of schema.children) {
        if (element.space !== XSD) continue
        const name = attributeOf(element, 'name')
        const kind = element.name === 'complexType' || element.name === 'simpleType' ? 'type' : element.name
        if (name !== undefined && Object.hasOwn(this.named, kind)) {
          const all = this.named[kind as keyof typeof this.named]
          if (!all.has(`{${around.space}}${name}`)) all.set(`{${around.space}}${name}`, { element, around })
        }
        const place = attributeOf(element, 'schemaLocation')
        if (place !== undefined && /^(?:import|include|redefine|override)$/.test(element.name)) this.places.set(attributeOf(element, 'namespace') ?? around.space, place)
      }
    }
  }

  /** The element that a message names. */
  element({ name, space }: Name): XmlField | null {
    const declared = this.named.element.get(`{${space}}${name}`)
    return declared ? this.fieldOf(declared, { needed: true, isList: false }, true) : null
  }

  /** A field of a type that a message names: a part of an old call. */
  part(name: string, type: Name): XmlField {
    return { name, space: '', field: fieldOfName(name), isAttribute: false, needed: true, isList: false, canBeNil: false, type: this.typeNamed(type), description: '' }
  }

  /** The element around the parts of an old call, which no type of the file describes. */
  wrapper(name: string, space: string, fields: XmlField[]): XmlField {
    const element: XmlElement = { name: 'complexType', prefix: '', space: XSD, attributes: [], children: [], text: '' }
    this.groups.set(element, { fields, oneOf: [] })
    return { ...this.part(name, { name: 'anyType', space: XSD }), space, type: { kind: 'group', name, from: { element, around: { space, elementsQualified: false, attributesQualified: false } } } }
  }

  missing({ name, space }: Name): string {
    return `${this.places.get(space) ?? (space === '' ? 'types' : space)}#${name}`
  }

  private typeNamed(type: Name | null): XmlType {
    if (type === null) return { kind: 'unknown' }
    if (type.space === XSD) return type.name === 'anyType' ? { kind: 'unknown' } : { kind: 'simple', element: null, builtIn: type.name }
    const found = this.named.type.get(`{${type.space}}${type.name}`)
    return found ? this.typeAt(found, type.name) : { kind: 'missing', ref: this.missing(type) }
  }

  private typeAt(from: Declared, name: string): XmlType {
    if (from.element.name === 'simpleType') return { kind: 'simple', element: from, builtIn: '' }
    // an amount with a unit is a group, and an amount alone in such a type is only an amount
    const [content] = childrenOf(from.element, 'simpleContent', XSD)
    if (content && this.groupOf({ kind: 'group', name, from }).fields.length === 1) return this.simpleBase(from, 0) ?? { kind: 'unknown' }
    return { kind: 'group', name, from }
  }

  private typeOf({ element, around }: Declared, name: string): XmlType {
    const said = attributeOf(element, 'type')
    if (said !== undefined) return this.typeNamed(qualifiedName(element, said))
    const own = element.children.find((child) => child.space === XSD && (child.name === 'complexType' || child.name === 'simpleType'))
    if (own) return this.typeAt({ element: own, around }, name)
    return element.name === 'attribute' ? { kind: 'simple', element: null, builtIn: 'string' } : { kind: 'unknown' }
  }

  private fieldOf(declared: Declared, occurs: Occurs, isGlobal: boolean): XmlField {
    const { element, around } = declared
    const said = attributeOf(element, 'ref')
    if (said !== undefined) {
      const ref = qualifiedName(element, said) ?? { name: said, space: '' }
      const target = this.named[element.name === 'attribute' ? 'attribute' : 'element'].get(`{${ref.space}}${ref.name}`)
      if (target) return { ...this.fieldOf(target, occurs, true), ...(element.name === 'attribute' ? this.said(element) : {}) }
      const isAttribute = element.name === 'attribute'
      // `xml:lang` is in no file, and everybody knows it
      return { ...ref, field: this.valueName(ref.name, isAttribute), isAttribute, ...occurs, canBeNil: false, description: '', type: isAttribute ? { kind: 'simple', element: null, builtIn: 'string' } : { kind: 'missing', ref: this.missing(ref) } }
    }
    const isAttribute = element.name === 'attribute'
    const name = attributeOf(element, 'name') ?? ''
    const form = attributeOf(element, 'form')
    const qualified = isGlobal || (form === undefined ? (isAttribute ? around.attributesQualified : around.elementsQualified) : form === 'qualified')
    return { name, space: qualified ? around.space : '', field: this.valueName(name, isAttribute), isAttribute, ...occurs, canBeNil: /^(?:true|1)$/.test(attributeOf(element, 'nillable') ?? ''), type: this.typeOf(declared, name), description: this.wordsOf(element), ...this.said(element) }
  }

  private valueName = (name: string, isAttribute: boolean): string => `${isAttribute ? '_' : ''}${fieldOfName(name)}`

  private said(element: XmlElement): Pick<XmlField, 'usual' | 'fixed'> {
    const [usual, fixed] = [attributeOf(element, 'default'), attributeOf(element, 'fixed')]
    return { ...(usual === undefined ? {} : { usual }), ...(fixed === undefined ? {} : { fixed }) }
  }

  private wordsOf(element: XmlElement): string {
    return childrenOf(element, 'annotation', XSD).flatMap((one) => childrenOf(one, 'documentation', XSD)).map(wordsOfXml).join(' ').trim()
  }

  // --- What stands in a group -----------------------------------------------------------------------------------------------

  /** The elements and attributes of a type, with those of the types that it extends, in the order in which they have to be sent. */
  groupOf({ from }: Extract<XmlType, { kind: 'group' }>): XmlGroup {
    let group = this.groups.get(from.element)
    if (!group) this.groups.set(from.element, (group = this.readGroup(from, 0)))
    return group
  }

  private readGroup(from: Declared, depth: number): XmlGroup {
    const { element, around } = from
    const [content] = element.children.filter(({ name, space }) => space === XSD && (name === 'simpleContent' || name === 'complexContent'))
    const [derived] = content?.children.filter(({ name, space }) => space === XSD && (name === 'extension' || name === 'restriction')) ?? []
    const own = derived ?? element
    const group: XmlGroup = { fields: [], oneOf: [] }
    const base = derived && this.baseOf(derived)
    if (base && depth < MOST_BASES) {
      const before = base.element.name === 'complexType' ? this.readGroup(base, depth + 1) : { fields: [], oneOf: [] }
      this.count(before.fields.length)
      // a restriction says all its elements again, and only the attributes that change
      group.fields.push(...(derived.name === 'extension' ? before.fields : before.fields.filter(({ isAttribute, field }) => isAttribute || field === OWN_TEXT)))
      if (derived.name === 'extension') group.oneOf.push(...before.oneOf)
    }
    if (content?.name === 'simpleContent' && !group.fields.some(({ field }) => field === OWN_TEXT)) {
      group.fields.unshift({ name: '', space: '', field: OWN_TEXT, isAttribute: false, needed: true, isList: false, canBeNil: false, type: this.simpleBase(from, 0) ?? { kind: 'unknown' }, description: '' })
    }
    this.particles({ element: own, around }, { needed: true, isList: false }, group, 0)
    for (const attribute of this.attributes({ element: own, around }, 0)) {
      const at = group.fields.findIndex(({ field }) => field === attribute.field)
      if (at >= 0) group.fields.splice(at, 1)
      group.fields.push(attribute)
    }
    // two elements of the same name, in two places of one type or in two namespaces, are one field of a value
    const seen = new Map<string, XmlField>()
    for (const one of group.fields) {
      const before = seen.get(one.field)
      if (!before) seen.set(one.field, one)
      else if (before.space === one.space && before.name === one.name) seen.set(one.field, { ...before, isList: true, needed: before.needed || one.needed, inTurns: true })
      else seen.set(one.field, { ...before, needed: before.needed || one.needed, inTurns: true, type: { kind: 'unknown' } })
    }
    group.fields = [...seen.values()]
    return group
  }

  private baseOf(derived: XmlElement): Declared | null {
    const base = qualifiedName(derived, attributeOf(derived, 'base') ?? '')
    return (base && this.named.type.get(`{${base.space}}${base.name}`)) ?? null
  }

  /** The text of a type that has a text and attributes. */
  private simpleBase({ element }: Declared, depth: number): XmlType | null {
    const [content] = childrenOf(element, 'simpleContent', XSD)
    const [derived] = content?.children.filter(({ name }) => name === 'extension' || name === 'restriction') ?? []
    if (!derived || depth > MOST_BASES) return null
    const base = qualifiedName(derived, attributeOf(derived, 'base') ?? '')
    if (base?.space === XSD) return { kind: 'simple', element: null, builtIn: base.name }
    const found = this.baseOf(derived)
    if (!found) return base ? { kind: 'missing', ref: this.missing(base) } : null
    return found.element.name === 'simpleType' ? { kind: 'simple', element: found, builtIn: '' } : this.simpleBase(found, depth + 1)
  }

  private occursOf(element: XmlElement, around: Occurs): Occurs {
    const least = Number(attributeOf(element, 'minOccurs') ?? 1)
    const said = attributeOf(element, 'maxOccurs') ?? '1'
    const most = said === 'unbounded' ? Infinity : Number(said)
    const isList = around.isList || most > 1
    return { needed: around.needed && least > 0, isList, ...(isList && !around.isList ? { least, ...(Number.isFinite(most) ? { most } : {}) } : {}), ...(around.inTurns ? { inTurns: true } : {}) }
  }

  private steps = 0
  private count(fields: number): void {
    this.steps += fields
    if (this.steps > MOST_FIELDS) throw new TooManyFields()
  }

  private particles({ element, around }: Declared, occurs: Occurs, group: XmlGroup, depth: number): void {
    if (depth > MOST_BASES) return
    this.count(1)
    for (const child of element.children) {
      if (child.space !== XSD || attributeOf(child, 'maxOccurs') === '0') continue
      this.count(1)
      if (child.name === 'element') group.fields.push(this.fieldOf({ element: child, around }, this.occursOf(child, occurs), false))
      if (child.name === 'group' && attributeOf(child, 'ref') !== undefined) {
        const ref = qualifiedName(child, attributeOf(child, 'ref')!)
        const target = ref && this.named.group.get(`{${ref.space}}${ref.name}`)
        if (target) this.particles(target, this.occursOf(child, occurs), group, depth + 1)
      }
      if (child.name !== 'sequence' && child.name !== 'all' && child.name !== 'choice') continue
      const inside = this.occursOf(child, occurs)
      const parts = child.children.filter(({ name, space }) => space === XSD && name !== 'annotation' && name !== 'any').length
      // `a, b, a, b`: a list of each would send `a, a, b, b`. In a choice, any order is right
      if (inside.isList && !occurs.isList && child.name !== 'choice' && parts > 1) inside.inTurns = true
      if (child.name !== 'choice') { this.particles({ element: child, around }, inside, group, depth + 1); continue }
      const ways: string[][] = []
      const first = group.fields.length
      for (const way of child.children) {
        const own: XmlGroup = { fields: [], oneOf: [] }
        this.particles({ element: { ...child, children: [way] }, around }, { ...inside, needed: true }, own, depth + 1)
        ways.push(own.fields.filter(({ needed }) => needed).map(({ field }) => field))
        // two ways can have the same element, and only one of them is there
        const others = new Set(group.fields.slice(first).map(({ field }) => field))
        group.fields.push(...own.fields.filter(({ field }) => !others.has(field)).map((one) => ({ ...one, needed: false })))
      }
      if (inside.needed && ways.length > 1 && ways.every((way) => way.length > 0)) group.oneOf.push(...ways)
    }
  }

  private attributes({ element, around }: Declared, depth: number): XmlField[] {
    if (depth > MOST_BASES) return []
    return element.children.flatMap((child): XmlField[] => {
      if (child.space !== XSD) return []
      this.count(1)
      if (child.name === 'attribute') return attributeOf(child, 'use') === 'prohibited' ? [] : [this.fieldOf({ element: child, around }, { needed: attributeOf(child, 'use') === 'required', isList: false }, false)]
      const ref = child.name === 'attributeGroup' ? qualifiedName(child, attributeOf(child, 'ref') ?? '') : null
      const target = ref && this.named.attributeGroup.get(`{${ref.space}}${ref.name}`)
      return target ? this.attributes(target, depth + 1) : []
    })
  }

  // --- As a schema of JSON -----------------------------------------------------------------------------------------------------

  /** What a field holds, as everything behind reads it. Types stand in `schemas`, and here only their address. */
  schemaOf(field: XmlField, use: Use): Fields {
    const { isList, least, most, canBeNil, needed, description, usual, fixed } = field
    const words: Fields = { ...(description === '' ? {} : { description }), ...(usual === undefined || usual === '' ? {} : { default: usual }) }
    const one = this.typeSchema(field.type, use, field.name)
    const fixedValue = fixed === undefined || fixed === '' ? undefined : field.type.kind === 'simple' ? valueOfFacet(fixed, one) : undefined
    // what has to be there and may be nil would need a sign that no call can write, so the person gives a value
    const nil: Fields = canBeNil && !(use === 'input' && needed) ? { nullable: true } : {}
    if (!isList) return { ...one, ...(fixedValue === undefined ? {} : { const: fixedValue }), ...nil, ...words }
    return { type: 'array', items: { ...one, ...(canBeNil && use === 'output' ? nil : {}) }, ...words, ...(least === undefined || least < (use === 'input' && needed ? 1 : 2) ? {} : { minItems: least }), ...(most === undefined ? {} : { maxItems: most }) }
  }

  private typeSchema(type: XmlType, use: Use, name: string): Fields {
    if (type.kind === 'unknown') return {}
    if (type.kind === 'missing') return { $ref: type.ref }
    if (type.kind === 'simple') {
      const schema = type.element ? this.simple(type.element, use, 0) : builtInType(type.builtIn, use)
      // a number that was measured or calculated, such as a place on the map, has more digits than an amount
      return schema['type'] === 'number' && use === 'output' && !isMoneyName(name) ? { type: 'string' } : schema
    }
    return { $ref: `#/components/${use === 'input' ? 'requests' : 'schemas'}/${inRef(this.nameOf(type))}` }
  }

  private nameOf(type: Extract<XmlType, { kind: 'group' }>): string {
    const { element } = type.from
    let name = this.names.get(element)
    if (name === undefined) {
      name = type.name === '__proto__' ? 'proto' : type.name
      for (let number = 2; this.taken.has(name); number++) name = `${type.name}_${number}`
      this.names.set(element, name)
      this.taken.add(name)
      // both, because a type is read once. What a type holds is only read when its own turn comes, so a circle ends here
      this.waiting.push({ type, name })
      this.work()
    }
    return name
  }

  private readonly waiting: { type: Extract<XmlType, { kind: 'group' }>; name: string }[] = []
  private isWorking = false
  private work(): void {
    if (this.isWorking) return
    this.isWorking = true
    for (let next = this.waiting.shift(); next; next = this.waiting.shift()) for (const use of ['input', 'output'] as const) this.schemas[use][next.name] = this.groupSchema(next.type, use)
    this.isWorking = false
  }

  private groupSchema(type: Extract<XmlType, { kind: 'group' }>, use: Use): Fields {
    const { fields, oneOf } = this.groupOf(type)
    const words = this.wordsOf(type.from.element)
    const properties: Fields = {}
    for (const field of fields) if (field.field !== '__proto__') properties[field.field] = this.schemaOf(field, use)
    const required = fields.filter(({ needed }) => needed).map(({ field }) => field)
    return { type: 'object', ...(words === '' ? {} : { description: words }), properties, ...(required.length > 0 ? { required } : {}), ...(oneOf.length > 0 && use === 'input' ? { oneOf: oneOf.map((names) => ({ required: names })) } : {}) }
  }

  // --- Simple types -----------------------------------------------------------------------------------------------------------

  private simple({ element }: Declared, use: Use, depth: number): Fields {
    const words = this.wordsOf(element)
    const about: Fields = words === '' ? {} : { description: words }
    const [restriction] = childrenOf(element, 'restriction', XSD)
    if (depth > MOST_BASES) return { type: 'string' }
    if (!restriction) return childrenOf(element, 'list', XSD).length > 0 ? { type: 'string', description: `${words} Several values with a space between them.`.trim() } : { type: 'string', ...about }
    const said = attributeOf(restriction, 'base')
    const base = said === undefined ? null : qualifiedName(restriction, said)
    const inner = childrenOf(restriction, 'simpleType', XSD)[0]
    const target = base && this.named.type.get(`{${base.space}}${base.name}`)
    const before: Fields = inner ? this.simple({ element: inner, around: { space: '', elementsQualified: false, attributesQualified: false } }, use, depth + 1)
      : base?.space === XSD ? builtInType(base.name, use)
      : target ? this.simple(target, use, depth + 1) : { type: 'string' }
    return { ...before, ...about, ...facetsOf(restriction, before) }
  }
}

/** A kind of value that XML Schema has of itself. */
function builtInType(name: string, use: Use): Fields {
  if (Object.hasOwn(WHOLE, name)) return { type: 'integer', ...WHOLE[name] }
  switch (name) {
    case 'boolean': return { type: 'boolean' }
    case 'decimal': return { type: 'string', format: 'decimal' }
    case 'double': case 'float': return { type: 'number' }
    case 'date': return { type: 'string', format: 'date' }
    // many systems leave the zone out, so what comes back is a text
    case 'dateTime': case 'dateTimeStamp': return { type: 'string', ...(use === 'input' ? { format: 'date-time' } : {}) }
    case 'base64Binary': case 'hexBinary': return { type: 'string', format: 'binary' }
    default: return { type: 'string' }
  }
}

function valueOfFacet(text: string, { type }: Fields): Value {
  if (type === 'boolean') return text.trim() === 'true' || text.trim() === '1'
  const number = Number(text)
  return (type === 'integer' || type === 'number') && text.trim() !== '' && Number.isFinite(number) ? number : text
}

/** What a restriction says about its values, in the words of a schema of JSON. */
function facetsOf(restriction: XmlElement, base: Fields): Fields {
  const all = (name: string) => childrenOf(restriction, name, XSD).flatMap((one) => attributeOf(one, 'value') ?? [])
  const number = (name: string): number | undefined => { const [text] = all(name); const value = Number(text); return text === undefined || !Number.isFinite(value) ? undefined : value }
  const isNumber = base['type'] === 'integer' || base['type'] === 'number' || base['format'] === 'decimal'
  const limit = (name: string, facet: string): Fields => { const value = isNumber ? number(facet) : undefined; return value === undefined ? {} : { [name]: value } }
  const length = number('length')
  const [least, most] = [length ?? number('minLength'), length ?? number('maxLength')]
  const patterns = all('pattern')
  const values = all('enumeration').map((text) => valueOfFacet(text, base))
  return {
    ...(least === undefined ? {} : { minLength: least }), ...(most === undefined ? {} : { maxLength: most }),
    ...(patterns.length === 0 ? {} : { pattern: `^${patterns.length === 1 ? patterns[0] : `(${patterns.join('|')})`}$` }),
    ...limit('minimum', 'minInclusive'), ...limit('exclusiveMinimum', 'minExclusive'), ...limit('maximum', 'maxInclusive'), ...limit('exclusiveMaximum', 'maxExclusive'),
    ...(values.length === 0 ? {} : { enum: values }),
  }
}
