/**
 * What a service of the made-up SAP says about itself at `$metadata`, and the sums of version 4.
 *
 * - https://sap.github.io/odata-vocabularies/docs/v2-annotations.html (the marks of SAP in version 2)
 * - https://github.com/oasis-tcs/odata-vocabularies (version 4: Org.OData.Capabilities.V1, Org.OData.Aggregation.V1, Org.OData.Measures.V1)
 * - https://docs.oasis-open.org/odata/odata-data-aggregation-ext/v4.0/odata-data-aggregation-ext-v4.0.html (`$apply`)
 */
import { currencyIn, No, shown } from './odata.ts'
import type { Kind, OwnField, Row, Table, Value } from './tables.ts'

const escaped = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')
const tag = (name: string, marks: Record<string, string | number | boolean | undefined>, inside = ''): string => {
  const open = `<${name}${Object.entries(marks).map(([mark, value]) => (value === undefined ? '' : ` ${mark}="${escaped(String(value))}"`)).join('')}`
  return inside === '' ? `${open}/>` : `${open}>${inside}</${name}>`
}

/** Each field in the words of OData. The ones of SAP's own services have a name that says what they are. */
function ownOf(name: string, kind: Kind, table: Table, isNew: boolean): OwnField {
  if (typeof kind === 'object') return kind
  const label = name.replace(/([a-z])([A-Z])/g, '$1 $2')
  const currency = 'DocumentCurrency' in table.fields ? 'DocumentCurrency' : 'TransactionCurrency' in table.fields ? 'TransactionCurrency' : undefined
  const unit = Object.keys(table.fields).find(one => /Unit$/.test(one))
  if (typeof kind === 'number') return { type: 'Edm.String', length: kind, label }
  switch (kind) {
    case 'day': return isNew ? { type: 'Edm.Date', label, nullable: true } : { type: 'Edm.DateTime', precision: 0, format: 'Date', label }
    case 'time': return { type: 'Edm.DateTimeOffset', precision: 0, label, nullable: true }
    case 'amount': return { type: 'Edm.Decimal', precision: 16, scale: 3, label, ...(currency && { unit: currency }) }
    case 'number': return { type: 'Edm.Decimal', precision: 13, scale: 3, label, ...(unit && { unit }) }
    case 'yes': return { type: 'Edm.Boolean', label }
  }
}

export function describedOf(service: string, tables: ReadonlyArray<readonly [string, Table]>, isNew: boolean): string {
  return isNew ? newOne(service, tables) : oldOne(service, tables)
}

function oldOne(service: string, tables: ReadonlyArray<readonly [string, Table]>): string {
  const types = tables.map(([set, table]) => tag('EntityType', { Name: `${set}Type`, 'sap:label': table.label, 'sap:content-version': 1 }, [
    tag('Key', {}, table.keys.map(Name => tag('PropertyRef', { Name })).join('')),
    ...Object.entries(table.fields).map(([Name, kind]) => {
      const { type, length, precision, scale, label, format, unit, words, nullable, filterable, sortable, only, needed } = ownOf(Name, kind, table, false)
      return tag('Property', {
        Name, Type: type, Nullable: table.keys.includes(Name) || nullable === false ? false : undefined, MaxLength: length, Precision: precision, Scale: scale, 'sap:label': label, 'sap:display-format': format, 'sap:unit': unit, 'sap:text': words,
        'sap:filterable': filterable, 'sap:sortable': sortable, 'sap:filter-restriction': only, 'sap:required-in-filter': needed,
      })
    }),
  ].join('')))
  const refs = tables.flatMap(([set, table]) => [
    ...Object.entries(table.refs ?? {}).map(([field, { set: other, to }]) => ({ from: set, to: other, fields: [[field, to]] as const })),
    // the lines of an order have its number: the order is the one whose key they hold
    ...Object.values(table.links ?? {}).filter(({ one }) => !one).map(({ set: inner, by }) => ({ from: inner, to: set, fields: by.map(name => [name, name] as const) })),
  ])
  const named = refs.map(({ from, to, fields }, at) => ({ name: `assoc_${at + 1}`, from, to, fields }))
  const associations = named.map(({ name, from, to, fields }) => tag('Association', { Name: name, 'sap:content-version': 1 }, [
    tag('End', { Type: `${service}.${to}Type`, Multiplicity: '0..1', Role: `ToRole_${name}` }), tag('End', { Type: `${service}.${from}Type`, Multiplicity: '*', Role: `FromRole_${name}` }),
    tag('ReferentialConstraint', {}, tag('Principal', { Role: `ToRole_${name}` }, fields.map(([, Name]) => tag('PropertyRef', { Name })).join('')) + tag('Dependent', { Role: `FromRole_${name}` }, fields.map(([Name]) => tag('PropertyRef', { Name })).join(''))),
  ].join('')))
  const container = tag('EntityContainer', { Name: `${service}_Entities`, 'm:IsDefaultEntityContainer': true, 'sap:supported-formats': 'atom json xlsx' }, [
    ...tables.map(([Name, { counts, fields }]) => tag('EntitySet', { Name, EntityType: `${service}.${Name}Type`, 'sap:countable': counts, 'sap:requires-filter': Object.values(fields).some(kind => typeof kind === 'object' && kind.needed === true) || undefined, 'sap:content-version': 1 })),
    ...named.map(({ name, from, to }) => tag('AssociationSet', { Name: `${name}_set`, Association: `${service}.${name}` }, tag('End', { EntitySet: to, Role: `ToRole_${name}` }) + tag('End', { EntitySet: from, Role: `FromRole_${name}` }))),
  ].join(''))
  const schema = tag('Schema', { Namespace: service, xmlns: 'http://schemas.microsoft.com/ado/2008/09/edm', 'xml:lang': 'de', 'sap:schema-version': 1 }, [...types, ...associations, container].join(''))
  return `<?xml version="1.0" encoding="utf-8"?>${tag('edmx:Edmx', { Version: '1.0', 'xmlns:edmx': 'http://schemas.microsoft.com/ado/2007/06/edmx', 'xmlns:m': 'http://schemas.microsoft.com/ado/2007/08/dataservices/metadata', 'xmlns:sap': 'http://www.sap.com/Protocols/SAPData' }, tag('edmx:DataServices', { 'm:DataServiceVersion': '2.0' }, schema))}`
}

function newOne(service: string, tables: ReadonlyArray<readonly [string, Table]>): string {
  const space = `com.sap.gateway.srvd_a2x.${service.toLowerCase()}.v0001`
  const value = (Property: string, inside: string | boolean): string => (typeof inside === 'boolean' ? tag('PropertyValue', { Property, Bool: inside }) : tag('PropertyValue', { Property }, inside))
  const paths = (names: readonly string[]): string => (names.length === 0 ? '<Collection/>' : tag('Collection', {}, names.map(name => `<PropertyPath>${name}</PropertyPath>`).join('')))
  const words = (names: readonly string[]): string => tag('Collection', {}, names.map(name => `<String>${name}</String>`).join(''))
  const record = (inside: string): string => tag('Record', {}, inside)
  const parts = tables.map(([set, table]) => {
    const fields = Object.entries(table.fields).map(([name, kind]) => [name, ownOf(name, kind, table, true)] as const)
    const some = (is: (field: OwnField) => boolean): string[] => fields.filter(([, field]) => is(field)).map(([name]) => name)
    const type = tag('EntityType', { Name: `${set}Type` }, [
      tag('Key', {}, table.keys.map(Name => tag('PropertyRef', { Name })).join('')),
      ...fields.map(([Name, { type: Type, length, precision, scale, nullable }]) => tag('Property', { Name, Type, Nullable: nullable === true ? undefined : false, MaxLength: length, Precision: precision, Scale: scale })),
      ...Object.entries(table.refs ?? {}).map(([field, { set: other, to }]) => tag('NavigationProperty', { Name: `_${field}`, Type: `${space}.${other}Type` }, tag('ReferentialConstraint', { Property: field, ReferencedProperty: to }))),
      ...Object.entries(table.links ?? {}).map(([name, { set: other }]) => tag('NavigationProperty', { Name: name, Type: `Collection(${space}.${other}Type)` })),
    ].join(''))
    const own = tag('EntitySet', { Name: set, EntityType: `${space}.${set}Type` }, [...Object.entries(table.refs ?? {}).map(([field, { set: other }]) => tag('NavigationPropertyBinding', { Path: `_${field}`, Target: other })), ...Object.entries(table.links ?? {}).map(([name, { set: other }]) => tag('NavigationPropertyBinding', { Path: name, Target: other }))].join(''))
    const notes = [
      tag('Annotations', { Target: `SAP__self.Container/${set}` }, [
        tag('Annotation', { Term: 'SAP__capabilities.FilterRestrictions' }, record([
          value('RequiresFilter', some(one => one.needed === true).length > 0), value('RequiredProperties', paths(some(one => one.needed === true))), value('NonFilterableProperties', paths(some(one => one.filterable === false))),
          value('FilterExpressionRestrictions', tag('Collection', {}, fields.filter(([, one]) => one.only).map(([name, one]) => record(tag('PropertyValue', { Property: 'Property', PropertyPath: name }) + tag('PropertyValue', { Property: 'AllowedExpressions', String: one.only === 'single-value' ? 'SingleValue' : 'MultiValue' }))).join(''))),
        ].join(''))),
        tag('Annotation', { Term: 'SAP__capabilities.SortRestrictions' }, record(value('NonSortableProperties', paths(some(one => one.sortable === false))))),
        ...(table.counts === false ? [tag('Annotation', { Term: 'SAP__capabilities.CountRestrictions' }, record(value('Countable', false)))] : []),
        ...(table.sums ? [tag('Annotation', { Term: 'SAP__aggregation.ApplySupported' }, record([
          value('Transformations', words(['filter', 'identity', 'orderby', 'skip', 'top', 'groupby', 'aggregate', 'concat'])), tag('PropertyValue', { Property: 'Rollup', EnumMember: 'SAP__aggregation.RollupType/None' }),
          value('GroupableProperties', paths(some(one => !/Decimal|Double/.test(one.type) && one.filterable !== false))),
          value('AggregatableProperties', tag('Collection', {}, some(one => /Decimal|Int/.test(one.type)).map(name => record(tag('PropertyValue', { Property: 'Property', PropertyPath: name }) + value('SupportedAggregationMethods', words(['sum', 'min', 'max', 'average'])))).join(''))),
        ].join('')))] : []),
      ].join('')),
      tag('Annotations', { Target: `SAP__self.${set}Type` }, table.label ? tag('Annotation', { Term: 'SAP__common.Label', String: table.label }) : ''),
      ...fields.map(([name, { label, unit, words: text, format }]) => tag('Annotations', { Target: `SAP__self.${set}Type/${name}` }, [
        label && tag('Annotation', { Term: 'SAP__common.Label', String: label }), unit && tag('Annotation', { Term: 'SAP__measures.ISOCurrency', Path: unit }), text && tag('Annotation', { Term: 'SAP__common.Text', Path: text }), format === 'UpperCase' && tag('Annotation', { Term: 'SAP__common.IsUpperCase' }),
      ].filter(Boolean).join(''))),
    ]
    return { type, own, notes: notes.join('') }
  })
  const schema = tag('Schema', { Namespace: space, Alias: 'SAP__self' }, [...parts.map(({ type }) => type), tag('EntityContainer', { Name: 'Container' }, parts.map(({ own }) => own).join('')), ...parts.map(({ notes }) => notes)].join(''))
  const references = [['com.sap.vocabularies.Common.v1', 'SAP__common'], ['Org.OData.Capabilities.V1', 'SAP__capabilities'], ['Org.OData.Aggregation.V1', 'SAP__aggregation'], ['Org.OData.Measures.V1', 'SAP__measures']]
    .map(([Namespace, Alias]) => tag('edmx:Reference', { Uri: `https://example.test/${Namespace!}.xml` }, tag('edmx:Include', { Namespace: Namespace!, Alias: Alias! })))
  return `<?xml version="1.0" encoding="utf-8"?>${tag('edmx:Edmx', { Version: '4.0', 'xmlns:edmx': 'http://docs.oasis-open.org/odata/ns/edmx', xmlns: 'http://docs.oasis-open.org/odata/ns/edm' }, [...references, tag('edmx:DataServices', {}, schema)].join(''))}`
}

// ── Sums ────────────────────────────────────────────────────────────────────────────────

/** Out of `filter(Region eq 'Nord')/groupby((Region),aggregate(Amount with sum as Total,$count as Number))` its condition, its groups and its sums. */
export function applied(table: Table, text: string): { filter: string | null; rows(rows: readonly Row[], isExact: boolean): Array<Record<string, unknown>> } {
  const bad = (what: string) => new No(400, '/IWBEP/CM_V4_MED/003', `$apply: ${what}`)
  if (!table.sums) throw new No(501, '/IWBEP/CM_V4_APPL/000', 'The system query option $apply is not supported for this set')
  let rest = text
  let filter: string | null = null
  if (rest.startsWith('filter(')) {
    let [depth, at, isText] = [1, 'filter('.length, false]
    for (; at < rest.length && depth > 0; at++) { const sign = rest[at]!; if (sign === "'") isText = !isText; else if (!isText) depth += sign === '(' ? 1 : sign === ')' ? -1 : 0 }
    filter = rest.slice('filter('.length, at - 1)
    if (rest[at] !== '/') throw bad('a filter alone adds up nothing')
    rest = rest.slice(at + 1)
  }
  const [, groups, inner] = /^groupby\(\(([\w,]+)\)(?:,aggregate\(([^()]+)\))?\)$/.exec(rest) ?? [null, '', /^aggregate\(([^()]+)\)$/.exec(rest)?.[1]]
  const by = groups!.split(',').filter(name => name !== '')
  if (by.length === 0 && inner === undefined) throw bad(`${JSON.stringify(rest.slice(0, 60))} is not understood`)
  for (const name of by) if (table.fields[name] === undefined || (typeof table.fields[name] === 'object' && /Decimal|Double/.test(table.fields[name].type))) throw bad(`Property ${name} is not one to group by`)
  const sums = (inner ?? '').split(',').filter(one => one !== '').map(one => {
    const [, field, how, name] = /^(?:\$count|(\w+) with (sum|min|max)) as (\w+)$/.exec(one.trim()) ?? []
    if (name === undefined) throw bad(`${JSON.stringify(one.slice(0, 60))} is not understood`)
    const kind = field === undefined ? null : table.fields[field]
    if (kind === undefined || (kind !== null && !(typeof kind === 'object' && /Decimal|Int/.test(kind.type)))) throw bad(`Property ${field!} cannot be added up`)
    return { field, how, name, kind }
  })
  return {
    filter,
    rows(rows, isExact) {
      const found = new Map<string, Row[]>()
      for (const row of rows) { const key = JSON.stringify(by.map(name => row[name] ?? null)); found.set(key, [...(found.get(key) ?? []), row]) }
      if (by.length === 0 && found.size === 0) found.set('', [])
      return [...found.values()].map(all => ({
        '@odata.id': null, ...Object.fromEntries(by.map(name => [name, shown(table.fields[name]!, all[0]![name], currencyIn(all[0]!), true, isExact)])),
        ...Object.fromEntries(sums.map(({ field, how, name, kind }) => [name, field === undefined ? (isExact ? String(all.length) : all.length) : added(all.map(row => row[field] ?? null), how!, kind as OwnField, isExact)])),
      }))
    },
  }
}
function added(values: readonly Value[], how: string, kind: OwnField, isExact: boolean): unknown {
  const numbers = values.filter(value => value !== null).map(value => { const [whole, part = ''] = String(value).split('.') as [string, string?]; return BigInt(`${whole}${part.padEnd(9, '0')}`) })
  if (numbers.length === 0) return null
  const sum = how === 'sum' ? numbers.reduce((all, one) => all + one, 0n) : numbers.reduce((best, one) => ((how === 'min' ? one < best : one > best) ? one : best))
  const digits = String(sum < 0n ? -sum : sum).padStart(10, '0')
  const text = `${sum < 0n ? '-' : ''}${digits.slice(0, -9)}.${digits.slice(-9)}`.replace(/\.?0+$/, '')
  return shown({ ...kind, type: 'Edm.Decimal', scale: kind.scale ?? 0 }, text, 'EUR', true, isExact)
}
