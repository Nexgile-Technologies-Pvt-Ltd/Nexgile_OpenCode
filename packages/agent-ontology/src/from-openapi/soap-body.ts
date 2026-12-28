/**
 * The body of a call with SOAP from the types of a WSDL file: a text in XML with a reference where the value of an input belongs.
 *
 * A system takes the elements only in the order of its file and in their namespaces. A group is written as one reference when all of it lies
 * in one namespace, because then the program writes its elements by itself (docs/agents/xml.md). Else each of its elements stands here.
 */
import { PACKAGE_LIMITS, type DataSchema, type ObjectData } from '@nexgile/agent-spec/schema'
import { asXml, OWN_TEXT } from '@nexgile/agent-spec/xml'
import type { CallNote, ReadyCall, Shapes } from './operations.ts'
import type { Note } from './shapes.ts'
import { IDEMPOTENT } from './signs.ts'
import { inputName } from './words.ts'
import type { XmlField, XmlTypes } from './xsd.ts'

const XML_NAME = /^[\p{L}_][\p{L}\p{N}_.\-\u00b7]*$/u
/** Around what is asked there is often one more element, `<SaveOrder><request>…`. Its fields are the inputs. */
const MOST_AROUND = 4

export interface SoapBody {
  text: string
  input: ObjectData
  from: ReadyCall['from']
  key: ReadyCall['key']
  notes: Note[]
  calls: CallNote[]
}

interface Written { text: string; schema: DataSchema; /** It stands there also without a value. */ always: boolean }
const itemOf = (schema: DataSchema): DataSchema => (schema.type === 'array' ? schema.items : schema)

class Writer {
  private readonly prefixes = new Map<string, string>()
  readonly unsent: { name: string; needed: boolean }[] = []
  readonly always: string[] = []

  constructor(private readonly types: XmlTypes) {}

  tag({ name, space }: Pick<XmlField, 'name' | 'space'>): string {
    if (space === '') return name
    let prefix = this.prefixes.get(space)
    if (prefix === undefined) this.prefixes.set(space, (prefix = space === 'http://www.w3.org/XML/1998/namespace' ? 'xml' : this.prefixes.size === 0 ? 'm' : `n${this.prefixes.size + 1}`))
    return `${prefix}:${name}`
  }

  /** What the outermost element says about the prefixes. */
  spaces(): string {
    return [...this.prefixes].filter(([, prefix]) => prefix !== 'xml').map(([space, prefix]) => ` xmlns:${prefix}="${asXml(space)}"`).join('')
  }

  /** Whether the program writes all of it by itself: each element is called as its field, and lies where the one around it lies. */
  private isPlain(field: XmlField, schema: DataSchema): boolean {
    const inside = itemOf(schema)
    if (inside.type !== 'object') return true
    if (field.type.kind !== 'group') return false
    return this.types.groupOf(field.type).fields.every((one) => {
      const own = Object.hasOwn(inside.properties, one.field) ? inside.properties[one.field]! : null
      if (own === null || one.field === OWN_TEXT) return true
      if (one.inTurns || !XML_NAME.test(one.name)) return false
      return one.isAttribute ? one.space === '' && one.field === `_${one.name}` : one.space === field.space && one.field === one.name && !one.name.startsWith('_') && this.isPlain(one, own)
    })
  }

  /** The element of a field, or null when a call cannot send it. `ref`: `input.order`. */
  write(field: XmlField, schema: DataSchema, ref: string, place: string, indent: string): Written | null {
    if (field.inTurns || !XML_NAME.test(field.name) || field.space.includes('${')) return this.leaveOut(field, place)
    if (this.isPlain(field, schema)) { const tag = this.tag(field); return { text: `${indent}<${tag}>\${${ref}}</${tag}>`, schema, always: false } }
    if (schema.type !== 'object' || field.type.kind !== 'group') return this.leaveOut(field, place)
    const inside = this.inside(this.types.groupOf(field.type).fields, schema, (one) => ({ ref: `${ref}.${one.field}`, place: `${place}.${one.field}` }), `${indent}  `)
    if (Object.keys(inside.schema.properties).length === 0) return null
    if (!field.needed) this.always.push(place)
    // it stands there in any case, so nothing in its place has no meaning
    const { nullable: _nullable, ...there } = inside.schema
    return { text: `${indent}${around(this.tag(field), inside, indent)}`, schema: there, always: true }
  }

  private leaveOut({ needed }: XmlField, name: string): null {
    this.unsent.push({ name, needed })
    return null
  }

  /** The elements and attributes of a group, each with a reference of its own. */
  inside(fields: readonly XmlField[], schema: ObjectData, at: (field: XmlField, schema: DataSchema, needed: boolean) => { ref: string; place: string } | null, indent: string): Inside {
    const result: Inside = { attributes: '', text: '', elements: [], schema: { ...schema, properties: {} } }
    const needed = new Set(schema.required)
    for (const field of fields) {
      const own = Object.hasOwn(schema.properties, field.field) ? schema.properties[field.field]! : null
      if (own === null) { needed.delete(field.field); continue }
      const where = at(field, own, needed.has(field.field))
      if (where === null) { needed.delete(field.field); continue }
      const { ref, place } = where
      let written: Written | null
      if (field.field === OWN_TEXT) { result.text = `\${${ref}}`; written = { text: '', schema: own, always: false } }
      else if (field.isAttribute) {
        written = XML_NAME.test(field.name) && !field.space.includes('${') ? { text: '', schema: own, always: false } : this.leaveOut(field, place)
        if (written) result.attributes += ` ${this.tag(field)}="\${${ref}}"`
      } else {
        written = this.write(field, own, ref, place, indent)
        if (written) result.elements.push(written.text)
      }
      if (!written) { needed.delete(field.field); continue }
      result.schema.properties[field.field] = written.schema
      if (written.always) needed.add(field.field)
    }
    if (needed.size > 0) result.schema.required = [...needed]
    else delete result.schema.required
    return result
  }
}

interface Inside { attributes: string; text: string; elements: string[]; schema: ObjectData }
const around = (tag: string, { attributes, text, elements }: Inside, indent: string, spaces = ''): string =>
  elements.length > 0 ? `<${tag}${spaces}${attributes}>\n${elements.join('\n')}\n${indent}</${tag}>` : text === '' ? `<${tag}${spaces}${attributes}/>` : `<${tag}${spaces}${attributes}>${text}</${tag}>`

/** What stands in the body of a call, with the inputs that it takes. */
export function soapBody(root: XmlField, types: XmlTypes, shapes: Shapes): SoapBody | { cannot: string } {
  const writer = new Writer(types)
  const chain = [root]
  for (let at = root; at.type.kind === 'group' && chain.length < MOST_AROUND; ) {
    const [only, second] = types.groupOf(at.type).fields
    if (!only || second || only.type.kind !== 'group' || only.isList || only.inTurns || chain.some((one) => one.type.kind === 'group' && only.type.kind === 'group' && one.type.from.element === only.type.from.element)) break
    chain.push(only)
    at = only
  }
  if (chain.some(({ name, space }) => !XML_NAME.test(name) || space.includes('${'))) return { cannot: 'An element of it has a name that a call cannot have.' }
  const whole = chain.at(-1)!
  // their prefixes come first, so that the outermost has the shortest
  const tags = chain.map((one) => writer.tag(one))
  const { schema, notes } = shapes.of(types.schemaOf(whole, 'input'), 'input', true)
  const input: ObjectData = { type: 'object', properties: {} }
  const from: ReadyCall['from'] = {}
  const names = new Set<string>()
  const counted = new Map<string, number>()
  const renamed: string[] = []
  const calls: CallNote[] = []
  let key: ReadyCall['key'] = null
  const add = (name: string, one: DataSchema, needed: boolean): string => {
    const own = inputName(name, names, counted)
    if (own !== name) renamed.push(name)
    names.add(own)
    input.properties[own] = one
    if (needed) (input.required ??= []).push(own)
    from[own] = { in: 'body', name }
    return own
  }

  let inside: Inside
  const indent = '  '.repeat(chain.length)
  if (schema?.type === 'object' && whole.type.kind === 'group') {
    const own = new Map<string, string>()
    inside = writer.inside(types.groupOf(whole.type).fields, schema, (field, one, needed) => {
      if (one.type === 'string' && one.enum === undefined && one.format === undefined && !field.isAttribute && IDEMPOTENT.test(field.name) && key === null) { key = { field: field.name }; return { ref: '', place: field.name } }
      const name = add(field.field === OWN_TEXT ? 'value' : field.name, one, needed)
      own.set(field.field, name)
      return { ref: `input.${name}`, place: name }
    }, indent)
    // what the writer had to change or leave out
    for (const [field, name] of own) {
      const written = Object.hasOwn(inside.schema.properties, field) ? inside.schema.properties[field] : undefined
      if (written) input.properties[name] = written
      else { delete input.properties[name]; delete from[name] }
    }
    const needed = [...own].filter(([field]) => inside.schema.required?.includes(field)).map(([, name]) => name)
    if (needed.length > 0) input.required = needed
    else delete input.required
  } else if (schema) {
    const { nullable: _nullable, ...there } = schema as DataSchema & { nullable?: boolean }
    inside = { attributes: '', text: `\${input.${add(whole.name, there as DataSchema, true)}}`, elements: [], schema: input }
  } else {
    inside = { attributes: '', text: '', elements: [], schema: input }
    // an empty element is what many reads take: "all of them"
    if (notes.some(({ code }) => code !== 'no_names') || whole.type.kind !== 'group') calls.push({ code: 'body_unknown', needed: true })
  }

  let text = around(tags.at(-1)!, inside, '  '.repeat(chain.length - 1), '')
  for (let level = chain.length - 2; level >= 0; level--) text = `<${tags[level]}>\n${'  '.repeat(level + 1)}${text}\n${'  '.repeat(level)}</${tags[level]}>`
  text = text.replace(/^<[^\s/>]+/, (tag) => `${tag}${writer.spaces()}`)
  if (key !== null) text = text.replace(/<(\S+)>\$\{\}<\/\1>/, '<$1/>')
  if (text.length > PACKAGE_LIMITS.xmlText) return { cannot: 'What it takes has more elements than a call can hold.' }
  if (renamed.length > 0) calls.push({ code: 'renamed', names: renamed })
  if (writer.unsent.length > 0) calls.push({ code: 'not_in_xml', names: writer.unsent.map(({ name }) => name), needed: writer.unsent.some(({ needed }) => needed) })
  if (writer.always.length > 0) calls.push({ code: 'always_sent', names: writer.always })
  // an empty group says nothing: it is how the file writes "takes nothing"
  return { text, input, from, key, calls, notes: notes.filter(({ code, field }) => code !== 'no_names' || field !== '') }
}
