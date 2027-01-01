/**
 * What an entry means, as a person would say it (CMP-4). Each sentence is worked out of the fields that count, and never out of the description:
 * so what somebody reads and what is counted cannot be two things. What has no words of its own is said as it is written.
 */
import type { TFunction } from 'i18next'
import { MAP_MATCH_FIELDS } from '@nexgile/platform-client'
import type { Json } from '@nexgile/agent-spec/expr'
import { written } from '@nexgile/agent-spec/signs'
import { formatList, formatNumber } from '../format'
import * as v from '../studio/changes/values'
import { speakerOf } from '../studio/data-words'
import { titlesOfColumns } from '../studio/ontology/entry-words'
import type { MapEntry, MapKey, MapKind } from '../studio/ontology/map-entry'
import { keyText } from '../studio/ontology/place'
import { USUAL } from './matches/match-fields'
import { fieldsIn, type ReadEntries } from './read'
import { casesInWords } from './rule-words'

type Fields = Readonly<Record<string, Json | undefined>>
type Content = Readonly<Record<string, unknown>>
const fieldsOf = (value: unknown): Fields => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : {})
const itemsOf = (value: unknown): readonly Json[] => (Array.isArray(value) ? (value as Json[]) : [])
const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null)
const textsOf = (value: unknown): string[] => itemsOf(value).flatMap((one) => textOf(one) ?? [])

/** What the entries are called that this one names, and what their fields are called. */
export interface Named {
  titleOf(key: MapKey): string
  /** Empty while nobody has read it, and for one that is not there. */
  columnsOf(id: string, kind?: 'object' | 'thing'): ReadonlyMap<string, string>
  /** What people call a source, by its key. */
  sourceOf(key: string): string
}

/** Out of the entry itself, of the others that were read, and of the list of sources. */
export function namedIn({ names }: Pick<MapEntry, 'names'>, read: ReadEntries, sourceOf: (key: string) => string = written): Named {
  const titles = new Map(names.flatMap((one) => (one.title ? [[keyText(one), one.title] as const] : [])))
  return {
    titleOf: (key) => written(titles.get(keyText(key)) ?? textOf(read.get(keyText(key))?.title) ?? key.id),
    columnsOf: (id, kind = 'object') => titlesOfColumns({ fields: fieldsIn(read, kind, id) }),
    sourceOf,
  }
}

/** The entries whose fields the sentence of this one names: `object/order`. They have to be read for it. */
export function fieldsOfOthers(kind: MapKind, content: Content): string[] {
  const ends = kind === 'link' || kind === 'match' ? [content.from, content.to] : kind === 'number' ? [content] : kind === 'thing' ? Object.values(fieldsOf(content.in)) : []
  return [...new Set(ends.map(fieldsOf).flatMap(({ object, thing }) => (textOf(object) !== null ? [`object/${textOf(object)}`] : kind === 'number' && textOf(thing) !== null ? [`thing/${textOf(thing)}`] : [])))]
}

/** A sentence begins with a capital letter, and a name stays as somebody wrote it. */
const begun = (text: string): string => text.replace(/^\p{Ll}/u, (first) => first.toUpperCase())

/** One sentence after the other. Nothing for a draft that says too little: then the page says what is missing. */
export function plainOf(t: TFunction, { kind, id, title, content }: Pick<MapEntry, 'kind' | 'id' | 'title' | 'content'>, named: Named): string[] {
  const how = SENTENCES[kind]
  return how === undefined ? [] : how({ t, content, named, name: written(title?.trim() || id) }).filter((one): one is string => typeof one === 'string' && one !== '').map((one) => begun(written(one)))
}

interface About { t: TFunction; content: Content; named: Named; name: string }
type Sentences = (about: About) => (string | null | false)[]

/** What the fields of an input or an output are called. Of a list: those of one line of it. */
function fieldNames(shape: unknown): string[] {
  const { properties, items } = fieldsOf(shape)
  const fields = Object.entries(fieldsOf(properties ?? fieldsOf(items).properties))
  return fields.map(([name, field]) => textOf(fieldsOf(field).title) ?? name)
}

/** How to say what stands in the rows of an object. */
const inRows = ({ t }: About, columns: ReadonlyMap<string, string>) => ({ ...speakerOf(t, 'action'), titles: { columns } })

const number: Sentences = (about) => {
  const { t, content, named, name } = about
  // over the rows of an object, or over a thing that lies in several sources
  const [object, ofThing] = [textOf(content.object) ?? '', textOf(content.thing)]
  if ((object === '' && ofThing === null) || textOf(content.formula) === null) return []
  const columns = ofThing === null ? named.columnsOf(object) : named.columnsOf(ofThing, 'thing')
  const say = inRows(about, columns)
  const day = textOf(content.day)
  const rates = textOf(fieldsOf(content.rates).object)
  return [
    t('companyMap.plain.number', { name, value: v.formula(content.formula as Json, say), object: named.titleOf(ofThing === null ? { kind: 'object', id: object } : { kind: 'thing', id: ofThing }) }),
    textOf(content.where) !== null && t('companyMap.plain.numberWhere', { condition: v.rowsCondition(content.where as Json, say) }),
    rates !== null && t('companyMap.plain.numberRates', { table: named.titleOf({ kind: 'object', id: rates }) }),
    day !== null && t('companyMap.plain.numberDay', { day: columns.get(day) ?? day }),
  ]
}

const link: Sentences = ({ t, content, named }) => {
  const [from, to] = [fieldsOf(content.from), fieldsOf(content.to)]
  const end = (side: Fields): string | null => (textOf(side.thing) !== null ? named.titleOf({ kind: 'thing', id: textOf(side.thing)! }) : textOf(side.object) !== null ? named.titleOf({ kind: 'object', id: textOf(side.object)! }) : null)
  const [one, other] = [end(from), end(to)]
  if (one === null || other === null) return []
  const columns = (side: Fields): string => { const titles = named.columnsOf(textOf(side.object) ?? ''); return formatList(textsOf(side.fields).map((name) => titles.get(name) ?? name)) }
  const { field, equals } = fieldsOf(content.when)
  // a thing without fields is meant with its common key
  const [hasFrom, hasTo] = [from, to].map((side) => textsOf(side.fields).length > 0)
  const byKey = hasFrom !== hasTo && textOf((hasFrom ? to : from).thing) !== null
  const many = (['from', 'to', 'both', 'none'] as const).find((which) => which === content.many)
  return [
    many !== undefined && t(`companyMap.plain.link.${many}`, { from: one, to: other }),
    textsOf(from.fields).length > 0 && textsOf(to.fields).length > 0 && t('companyMap.plain.linkBy', { from: one, to: other, fromFields: columns(from), toFields: columns(to) }),
    byKey && t('companyMap.plain.linkByKey', hasFrom ? { fields: columns(from), one, thing: other } : { fields: columns(to), one: other, thing: one }),
    ...(byKey ? v.keyRuleLines((hasFrom ? from : to).key_rule, speakerOf(t, 'action')) : []),
    textOf(field) !== null && equals !== undefined && t('companyMap.plain.linkWhen', { object: one, field: named.columnsOf(textOf(from.object) ?? '').get(String(field)) ?? String(field), value: String(equals) }),
  ]
}

const object: Sentences = ({ t, content, name }) => {
  const titles = titlesOfColumns(content)
  const count = Object.keys(fieldsOf(content.fields)).length
  const key = textsOf(Array.isArray(content.key) ? content.key : [content.key]).map((one) => titles.get(one) ?? one)
  return [
    textOf(content.table) !== null && t('companyMap.plain.object', { name, table: textOf(content.table) }),
    textOf(fieldsOf(content.rates).into) !== null && t('companyMap.plain.objectRates', { into: textOf(fieldsOf(content.rates).into) }),
    count > 0 && t('companyMap.plain.objectFields', { count, number: formatNumber(count) }),
    key.length > 0 && t('companyMap.plain.objectKey', { fields: formatList(key) }),
  ]
}

const rule: Sentences = ({ t, content }) => {
  const say = speakerOf(t, 'action')
  const rows = itemsOf(fieldsOf(content.table).rows).length
  const expressions = Object.entries(fieldsOf(content.expressions))
  const [needs, gives] = [fieldNames(content.input), fieldNames(content.output)]
  return [
    needs.length > 0 && gives.length > 0 && t('companyMap.plain.rule', { needs: formatList(needs), gives: formatList(gives) }),
    content.decided_by !== undefined && t('companyMap.plain.ruleBy', { who: v.who(content.decided_by as Json, say) }),
    ...(rows > 0 ? casesInWords(t, content) ?? [t('companyMap.plain.ruleTable', { count: rows, number: formatNumber(rows) })] : []),
    ...expressions.map(([name, value]) => t('companyMap.plain.ruleSays', { name, value: v.condition(value, say) })),
  ]
}

const read: Sentences = ({ t, content, named }) => {
  const [needs, gives] = [fieldNames(content.input), fieldNames(content.output)]
  return [
    textOf(content.connection) !== null ? t('companyMap.plain.read', { connection: named.sourceOf(textOf(content.connection)!) }) : t('companyMap.plain.readOnly'),
    needs.length > 0 && t('companyMap.plain.needs', { fields: formatList(needs) }),
    gives.length > 0 && t(fieldsOf(content.output).type === 'array' ? 'companyMap.plain.givesList' : 'companyMap.plain.gives', { fields: formatList(gives) }),
  ]
}

const action: Sentences = ({ t, content, named }) => {
  const say = speakerOf(t, 'action')
  return [
    textOf(content.connection) !== null && t('companyMap.plain.action', { connection: named.sourceOf(textOf(content.connection)!) }),
    textOf(content.effect) !== null && v.word('effect')(content.effect as Json, say),
    content.approval !== undefined && v.approvalShort(content.approval as Json, say),
    content.limit !== undefined && v.limit(content.limit as Json, say),
  ]
}

const example: Sentences = ({ t, content }) => [textOf(content.question) !== null && t('companyMap.plain.example', { question: textOf(content.question) })]

const thing: Sentences = ({ t, content, named, name }) => {
  const parts = Object.entries(fieldsOf(content.in)).map(([name, part]) => ({ ...fieldsOf(part), name, source: named.sourceOf(textOf(fieldsOf(part).source) ?? name) }) as Fields & { name: string; source: string })
  const places = parts.flatMap((part) => (textOf(part.object) === null ? [] : [named.titleOf({ kind: 'object', id: textOf(part.object)! })]))
  const say = speakerOf(t, 'action')
  return [
    places.length > 0 && t('companyMap.plain.thing', { name, count: places.length, parts: formatList(places) }),
    // how the key of each source becomes the common one decides about right and wrong, so it stands in the first sentences
    ...parts.flatMap(({ name: _name, source, object, key, match, fields: _own, ...rule }) => {
      const id = textOf(object)
      const keys = textsOf(Array.isArray(key) ? key : [key])
      if (id === null || keys.length === 0) return []
      const titles = named.columnsOf(id)
      return [[t('studio.map.say.partOfThing', { source, object: named.titleOf({ kind: 'object', id }), key: formatList(keys.map((one) => titles.get(one) ?? one)) }), ...(textOf(match) === null ? v.keyRuleLines(rule as Json, say) : [t('studio.map.say.partMatch', { match: textOf(match) })])].join(' ')]
    }),
    parts.length > 1 && textOf(content.leading) !== null && t('companyMap.plain.thingLeads', { source: parts.find((part) => part.name === content.leading)?.source ?? textOf(content.leading) }),
  ]
}

const word: Sentences = ({ t, content, named, name }) => {
  const stands_for = fieldsOf(content.stands_for)
  const [asThing, asNumber] = [textOf(stands_for.thing), textOf(stands_for.number)]
  const stands = asThing !== null ? named.titleOf({ kind: 'thing', id: asThing }) : asNumber !== null ? named.titleOf({ kind: 'number', id: asNumber }) : null
  // what a word means, a person has said in its description: there is no field that could say it better
  return [stands !== null ? t('companyMap.plain.word', { name, other: stands }) : textOf(content.description) !== null && t('companyMap.plain.wordMeans', { name, meaning: textOf(content.description) })]
}

const match: Sentences = ({ t, content, named }) => {
  const [from, to] = [content.from, content.to].map((side) => textOf(fieldsOf(side).object))
  const compared = (Array.isArray(content.compare) ? content.compare : []).map((line) => textOf(fieldsOf(line).as)).filter((as) => MAP_MATCH_FIELDS.some((field) => field === as))
  return [
    from && to && compared.length > 0 && t('companyMap.plain.match', { from: named.titleOf({ kind: 'object', id: from }), to: named.titleOf({ kind: 'object', id: to }), fields: formatList(compared.map((as) => t(`studio.map.match.field.${as}`))) }),
    (content.sure !== undefined || content.look !== undefined) && t('companyMap.plain.matchBorders', { sure: formatNumber(Number(content.sure ?? USUAL.sure)), look: formatNumber(Number(content.look ?? USUAL.look)) }),
  ]
}

const SENTENCES: Readonly<Partial<Record<MapKind, Sentences>>> = { number, link, object, rule, read, action, example, thing, word, match }
