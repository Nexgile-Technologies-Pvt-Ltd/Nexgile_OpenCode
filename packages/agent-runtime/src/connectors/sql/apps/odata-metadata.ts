/**
 * What a service of OData says about itself at `$metadata`: its sets, their fields with the names that people see, and what may be asked of each. SAP writes version 2 with
 * marks of its own (https://sap.github.io/odata-vocabularies/docs/v2-annotations.html) and version 4 with the vocabularies of the standard
 * (https://github.com/oasis-tcs/odata-vocabularies). Read on 1 January 2027.
 */
import { attribute, child, children, parseXml, type XmlElement } from '@nexgile/file-readers/xml'
import { NAME } from './app.ts'

export interface ODataField {
  name: string
  /** `Edm.Decimal`. */
  type: string
  canBeNull: boolean
  length: number | null
  precision: number | null
  scale: number | null
  label: string | null
  hint: string | null
  /** `Date`, `UpperCase`, `NonNegative`. */
  format: string | null
  /** The field that says the currency or the unit of this one. */
  unit: string | null
  /** The field with the words for this one. */
  words: string | null
  not: Set<'filter' | 'sort' | 'group' | 'sum'>
  /** It takes only "is", and more than one value or not. */
  only: 'one' | 'some' | null
  /** What can be made of it in a sum. */
  sums: readonly string[] | null
}
export interface ODataSet {
  name: string
  label: string | null
  key: readonly string[]
  fields: readonly ODataField[]
  /** The fields of it that hold the key of another set. */
  links: ReadonlyArray<{ field: string; set: string; to: string }>
  /** Without a condition on these it gives nothing. */
  needs: readonly string[]
  needsFilter: boolean
  canCount: boolean
  canPage: boolean
  /** It adds up by itself. */
  canSum: boolean
}
export interface ODataService {
  isNew: boolean
  sets: readonly ODataSet[]
}

const says = (element: XmlElement, mark: string): string | null => element.getAttribute(`sap:${mark}`) || null
const number = (text: string): number | null => (/^\d+$/.test(text) ? Number(text) : null)
const lastOf = (name: string): string => name.slice(name.lastIndexOf('.') + 1)
const all = (parent: XmlElement | null, name: string): XmlElement[] => children(parent).filter((one) => one.localName === name)
/** The names of the fields that a part of an annotation lists. */
const namesIn = (part: XmlElement | null): string[] => children(part).flatMap((one) => (one.localName === 'PropertyPath' || one.localName === 'Path' || one.localName === 'String' ? [(one.textContent ?? '').trim()] : namesIn(one)))

/** In all sets of one service. The largest of SAP have some thousand. */
export const MOST_FIELDS = 200_000
const MOST_BASES = 50
export class TooManyFields extends Error {}
/** Counts the fields of a set with those of the ones before, and leaves out what has no name that can stand in a question. */
const counting = (): ((fields: ODataField[]) => ODataField[]) => {
  let all = 0
  return (fields) => {
    if ((all += fields.length) > MOST_FIELDS) throw new TooManyFields()
    return fields.filter(({ name }) => NAME.test(name))
  }
}

/** Throws when the text is no such description. */
export function readMetadata(text: string): ODataService {
  const root = parseXml(text).documentElement
  const services = child(root, 'DataServices')
  if (root.localName !== 'Edmx' || !services) throw new Error('This is no description of a service.')
  const schemas = all(services, 'Schema')
  return Number.parseFloat(attribute(root, 'Version')) >= 4 ? { isNew: true, sets: newSets(root, schemas) } : { isNew: false, sets: oldSets(schemas) }
}

/** "variable": the digits can be before the point or behind it, so there is room for nine more. */
const digitsOf = (precision: string, scale: string): Pick<ODataField, 'precision' | 'scale'> => (scale === 'variable' || scale === 'floating' ? { precision: Math.min(38, (number(precision) ?? 29) + 9), scale: 9 } : { precision: number(precision), scale: number(scale) })

function fieldOf(property: XmlElement): ODataField {
  return {
    name: attribute(property, 'Name'), type: attribute(property, 'Type'), canBeNull: attribute(property, 'Nullable') !== 'false',
    length: number(attribute(property, 'MaxLength')), ...digitsOf(attribute(property, 'Precision'), attribute(property, 'Scale')),
    label: says(property, 'label') ?? says(property, 'heading'), hint: says(property, 'quickinfo'), format: says(property, 'display-format'), unit: says(property, 'unit'), words: says(property, 'text'),
    not: new Set([...(says(property, 'filterable') === 'false' ? ['filter' as const] : []), ...(says(property, 'sortable') === 'false' ? ['sort' as const] : [])]),
    only: { 'single-value': 'one' as const, interval: 'one' as const, 'multi-value': 'some' as const }[says(property, 'filter-restriction') ?? ''] ?? null,
    sums: null,
  }
}

// --- version 2 ---

function oldSets(schemas: readonly XmlElement[]): ODataSet[] {
  const named = (kind: string): Map<string, XmlElement> => new Map(schemas.flatMap((schema) => all(schema, kind).map((one) => [attribute(one, 'Name'), one] as const)))
  const [types, associations] = [named('EntityType'), named('Association')]
  const containers = schemas.flatMap((schema) => all(schema, 'EntityContainer'))
  /** By the set that has the key of another one. */
  const links = new Map<string, Array<{ field: string; set: string; to: string }>>()
  for (const link of containers.flatMap((container) => all(container, 'AssociationSet'))) {
    const constraint = child(associations.get(lastOf(attribute(link, 'Association'))), 'ReferentialConstraint')
    const [principal, dependent] = [child(constraint, 'Principal'), child(constraint, 'Dependent')]
    const setOf = (role: XmlElement | null): string | undefined => { const end = role && all(link, 'End').find((one) => attribute(one, 'Role') === attribute(role, 'Role')); return end ? attribute(end, 'EntitySet') : undefined }
    const [to, from] = [all(principal, 'PropertyRef'), all(dependent, 'PropertyRef')]
    const [other, own] = [setOf(principal), setOf(dependent)]
    // a key of several fields is no key of one of them
    if (other !== undefined && own !== undefined && from.length === 1 && to.length === 1) (links.get(own) ?? links.set(own, []).get(own)!).push({ field: attribute(from[0], 'Name'), set: other, to: attribute(to[0], 'Name') })
  }
  const counted = counting()
  return containers.flatMap((container) => all(container, 'EntitySet')).flatMap((set): ODataSet[] => {
    const [name, type] = [attribute(set, 'Name'), types.get(lastOf(attribute(set, 'EntityType')))]
    // one that adds up by the fields that are asked for has no records, and one with the values of a view before it is no list of its own
    if (!type || !NAME.test(name) || says(set, 'addressable') === 'false' || says(type, 'semantics') === 'aggregate' || says(type, 'semantics') === 'parameters') return []
    const properties = all(type, 'Property')
    const isFalse = (mark: string): boolean => says(set, mark) === 'false'
    return [{
      name, label: says(set, 'label') ?? says(type, 'label'), key: all(child(type, 'Key'), 'PropertyRef').map((one) => attribute(one, 'Name')), fields: counted(properties.map(fieldOf)), links: links.get(name) ?? [],
      needs: properties.filter((one) => says(one, 'required-in-filter') === 'true').map((one) => attribute(one, 'Name')).filter((one) => NAME.test(one)), needsFilter: says(set, 'requires-filter') === 'true',
      canCount: !isFalse('countable'), canPage: !isFalse('pageable') && !isFalse('topable'), canSum: false,
    }]
  })
}

// --- version 4 ---

/** What is said about a set, a type or a field: by the whole name of what is said. */
type Notes = ReadonlyMap<string, XmlElement>

function newSets(root: XmlElement, schemas: readonly XmlElement[]): ODataSet[] {
  const wholeNames = new Map(all(root, 'Reference').flatMap((reference) => all(reference, 'Include')).flatMap((one) => (attribute(one, 'Alias') ? [[attribute(one, 'Alias'), attribute(one, 'Namespace')] as const] : [])))
  const notesIn = (parent: XmlElement): Map<string, XmlElement> => new Map(all(parent, 'Annotation').flatMap((one) => {
    const term = attribute(one, 'Term')
    const space = term.slice(0, term.lastIndexOf('.'))
    return attribute(one, 'Qualifier') === '' ? [[`${wholeNames.get(space) ?? space}.${lastOf(term)}`, one] as const] : []
  }))
  // "SAP__self.Container/Orders" and "acme.sales.OrderType/Amount": the first part is known by its last word
  const placeOf = (target: string): string => { const [first = '', ...rest] = target.split('/'); return [lastOf(first), ...rest].join('/') }
  const places = new Map<string, Map<string, XmlElement>>()
  for (const annotations of schemas.flatMap((schema) => all(schema, 'Annotations'))) {
    const place = placeOf(attribute(annotations, 'Target'))
    const notes = places.get(place) ?? places.set(place, new Map()).get(place)!
    for (const [term, note] of notesIn(annotations)) notes.set(term, note)
  }
  const notesOf = (place: string, element: XmlElement): Notes => new Map([...notesIn(element), ...(places.get(place) ?? [])])
  const types = new Map(schemas.flatMap((schema) => all(schema, 'EntityType').map((one) => [attribute(one, 'Name'), one] as const)))
  /** The type, behind those that it is made from. */
  const withBase = (type: XmlElement): XmlElement[] => {
    const family = [type]
    for (let base = types.get(lastOf(attribute(type, 'BaseType'))); base && !family.includes(base); base = types.get(lastOf(attribute(base, 'BaseType')))) {
      if (family.push(base) > MOST_BASES) throw new Error('A type of this service is made from too many others.')
    }
    return family.reverse()
  }

  const counted = counting()
  return schemas.flatMap((schema) => all(schema, 'EntityContainer')).flatMap((container) => all(container, 'EntitySet').flatMap((set): ODataSet[] => {
    const [name, type] = [attribute(set, 'Name'), types.get(lastOf(attribute(set, 'EntityType')))]
    if (!type || !NAME.test(name)) return []
    const typeName = attribute(type, 'Name')
    const family = withBase(type)
    const notes = notesOf(`${attribute(container, 'Name')}/${name}`, set)
    const [filter, sort, apply] = [valuesOf(notes.get(`${CAPABILITIES}.FilterRestrictions`)), valuesOf(notes.get(`${CAPABILITIES}.SortRestrictions`)), valuesOf(notes.get(`${AGGREGATION}.ApplySupported`) ?? notesOf(typeName, type).get(`${AGGREGATION}.ApplySupported`))]
    if (flagOf(valuesOf(notes.get(`${CAPABILITIES}.ReadRestrictions`)).get('Readable')) === false) return []
    const [closed, unsorted, needs] = [new Set(namesIn(filter.get('NonFilterableProperties') ?? null)), new Set(namesIn(sort.get('NonSortableProperties') ?? null)), namesIn(filter.get('RequiredProperties') ?? null).filter((one) => NAME.test(one))]
    const only = new Map(recordsIn(filter.get('FilterExpressionRestrictions')).map((one) => [pathOf(one.get('Property')), textOf(one.get('AllowedExpressions'))] as const))
    const ways = apply.has('Transformations') ? namesIn(apply.get('Transformations')!) : null
    const canSum = notes.has(`${AGGREGATION}.ApplySupported`) && (ways === null || ['filter', 'groupby', 'aggregate'].every((way) => ways.includes(way)))
    const groups = apply.has('GroupableProperties') ? new Set(namesIn(apply.get('GroupableProperties')!)) : null
    const sums = apply.has('AggregatableProperties') ? new Map(recordsIn(apply.get('AggregatableProperties')).map((one) => [pathOf(one.get('Property')), one.has('SupportedAggregationMethods') ? namesIn(one.get('SupportedAggregationMethods')!) : ['sum', 'min', 'max']] as const)) : null
    const isOff = (values: ReadonlyMap<string, XmlElement>, what: string): boolean => flagOf(values.get(what)) === false
    const fields = counted(family.flatMap((one) => all(one, 'Property').map((property): ODataField => {
      const field = fieldOf(property)
      const said = notesOf(`${attribute(one, 'Name')}/${field.name}`, property)
      const word = (term: string): string | null => textOf(said.get(term)) || null
      return {
        ...field, label: word(`${COMMON}.Label`) ?? word(`${COMMON}.Heading`), hint: word(`${COMMON}.QuickInfo`) ?? word('Org.OData.Core.V1.Description'), format: said.has(`${COMMON}.IsUpperCase`) ? 'UpperCase' : null,
        unit: pathOf(said.get(`${MEASURES}.ISOCurrency`) ?? said.get(`${MEASURES}.Unit`)) || null, words: pathOf(said.get(`${COMMON}.Text`)) || null,
        not: new Set([...(closed.has(field.name) || isOff(filter, 'Filterable') ? ['filter' as const] : []), ...(unsorted.has(field.name) || isOff(sort, 'Sortable') ? ['sort' as const] : []), ...(groups && !groups.has(field.name) ? ['group' as const] : []), ...(sums && !sums.has(field.name) ? ['sum' as const] : [])]),
        only: only.has(field.name) ? ({ SingleValue: 'one' as const, SingleRange: 'one' as const, MultiValue: 'some' as const }[only.get(field.name)!] ?? null) : null,
        sums: sums?.get(field.name) ?? null,
      }
    })))
    const targets = new Map(all(set, 'NavigationPropertyBinding').map((one) => [attribute(one, 'Path'), lastOf(attribute(one, 'Target')).split('/').at(-1)!] as const))
    const links = family.flatMap((one) => all(one, 'NavigationProperty')).flatMap((link) => {
      const [own, more] = all(link, 'ReferentialConstraint')
      const target = targets.get(attribute(link, 'Name'))
      return own && !more && target !== undefined && !attribute(link, 'Type').startsWith('Collection(') ? [{ field: attribute(own, 'Property'), set: target, to: attribute(own, 'ReferencedProperty') }] : []
    })
    return [{
      name, label: textOf(notes.get(`${COMMON}.Label`)) || textOf(notesOf(typeName, type).get(`${COMMON}.Label`)) || null,
      key: family.flatMap((one) => all(child(one, 'Key'), 'PropertyRef').map((key) => attribute(key, 'Name'))), fields, links, needs, needsFilter: flagOf(filter.get('RequiresFilter')) === true,
      canCount: flagOf(valuesOf(notes.get(`${CAPABILITIES}.CountRestrictions`)).get('Countable')) !== false,
      canPage: flagOf(notes.get(`${CAPABILITIES}.TopSupported`)) !== false && flagOf(notes.get(`${CAPABILITIES}.SkipSupported`)) !== false, canSum,
    }]
  }))
}

const [CAPABILITIES, AGGREGATION, MEASURES, COMMON] = ['Org.OData.Capabilities.V1', 'Org.OData.Aggregation.V1', 'Org.OData.Measures.V1', 'com.sap.vocabularies.Common.v1'] as const
const recordOf = (record: XmlElement | null): Map<string, XmlElement> => new Map(all(record, 'PropertyValue').map((one) => [attribute(one, 'Property'), one] as const))
const valuesOf = (note: XmlElement | undefined): Map<string, XmlElement> => recordOf(child(note, 'Record'))
const recordsIn = (value: XmlElement | undefined): Array<Map<string, XmlElement>> => all(child(value, 'Collection'), 'Record').map(recordOf)
const textOf = (note: XmlElement | undefined): string => (note ? attribute(note, 'String') || (child(note, 'String')?.textContent ?? '').trim() : '')
const pathOf = (note: XmlElement | undefined): string => (note ? attribute(note, 'Path') || attribute(note, 'PropertyPath') || (child(note, 'Path') ?? child(note, 'PropertyPath'))?.textContent?.trim() || '' : '')
/** A mark without a value says yes. */
const flagOf = (note: XmlElement | undefined): boolean | null => { if (!note) return null; const text = attribute(note, 'Bool') || (child(note, 'Bool')?.textContent ?? '').trim(); return text === '' ? true : text === 'true' }
