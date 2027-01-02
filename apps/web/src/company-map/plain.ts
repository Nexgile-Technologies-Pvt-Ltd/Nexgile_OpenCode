/**
 * What an entry means, as a person would say it (CMP-4). Each sentence is worked out of the fields that count, and never out of the description:
 * so what somebody reads and what is counted cannot be two things. What has no words of its own is said as it is written.
 */
import type { TFunction } from 'i18next'
import { namedInNumber } from '@nexgile/agent-ontology/entry'
import { MAP_MATCH_FIELDS } from '@nexgile/platform-client'
import type { Json } from '@nexgile/agent-spec/expr'
import { written } from '@nexgile/agent-spec/signs'
import { lengthInWords } from '@nexgile/shared/databases/answer-words'
import { activeLanguage, formatList, formatNumber } from '../format'
import * as v from '../studio/changes/values'
import { speakerOf } from '../studio/changes/phrase'
import { missingWords, rowsOfPart, titlesOfColumns } from '../studio/ontology/entry-words'
import type { MapEntry, MapKey, MapKind } from '../studio/ontology/map-entry'
import { keyText } from '../studio/ontology/place'
import type { ColumnTitles } from '../studio/words'
import { USUAL } from './matches/match-fields'
import { fieldsIn, type ReadEntries } from './read'
import { ruleCode } from './rule-code'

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
  /** The same fields as somebody described them: which of them are days, and what their values mean. Not said: only their names are known. */
  fieldsOf?(id: string, kind?: 'object' | 'thing'): Content
  /** What people call a source, by its key. */
  sourceOf(key: string): string
}

/** Out of the entry itself, of the others that were read, and of the list of sources. */
export function namedIn({ names }: Pick<MapEntry, 'names'>, read: ReadEntries, sourceOf: (key: string) => string = written): Named {
  const titles = new Map(names.flatMap((one) => (one.title ? [[keyText(one), one.title] as const] : [])))
  return {
    titleOf: (key) => written(titles.get(keyText(key)) ?? textOf(read.get(keyText(key))?.title) ?? key.id),
    columnsOf: (id, kind = 'object') => titlesOfColumns({ fields: fieldsIn(read, kind, id) }),
    fieldsOf: (id, kind = 'object') => fieldsIn(read, kind, id),
    sourceOf,
  }
}

/** The tables that stand in front of a field in the formula of a number, such as `order_line.pieces`. By its name alone nobody knows whether it is a thing or an object, and `names` says it. */
const tablesIn = (content: Content, names: MapEntry['names']): MapKey[] =>
  (namedInNumber(content)?.tables ?? []).flatMap(({ id }) => names.filter((one) => one.id === id && one.state !== null && (one.kind === 'thing' || one.kind === 'object')).sort((one) => (one.kind === 'thing' ? -1 : 1)).slice(0, 1))

/** The entries whose fields the sentence of this one names: `object/order`. They have to be read for it. `names`: the ones that it names, as the map has them. */
export function fieldsOfOthers(kind: MapKind, content: Content, names: MapEntry['names'] = []): string[] {
  const inFormula = kind === 'number' ? tablesIn(content, names).map(keyText) : []
  const ends = kind === 'link' || kind === 'match' ? [content.from, content.to] : kind === 'number' ? [content] : kind === 'thing' ? Object.values(fieldsOf(content.in)) : []
  // the end of a link that is a thing is read only where the link names fields of it: else its common key is meant
  const isNamed = ({ thing, fields }: Fields): boolean => textOf(thing) !== null && (kind === 'number' || (kind === 'link' && textsOf(fields).length > 0))
  return [...new Set([...ends.map(fieldsOf).flatMap((end) => (textOf(end.object) !== null ? [`object/${textOf(end.object)}`] : isNamed(end) ? [`thing/${textOf(end.thing)}`] : [])), ...inFormula])]
}

/** A sentence begins with a capital letter, and a name stays as somebody wrote it. */
const begun = (text: string): string => text.replace(/^\p{Ll}/u, (first) => first.toUpperCase())

/**
 * One sentence after the other. Nothing for a draft that says too little: then the page says what is missing. `isShort`: for somebody who decides about many, only what can be wrong in it. Its name
 * says what a link joins. How many go with one, which source leads, and what the description above says already stand with everything else that it says.
 */
export function plainOf(t: TFunction, { kind, id, title, content }: Pick<MapEntry, 'kind' | 'id' | 'title' | 'content'>, named: Named, isShort = false): string[] {
  const how = SENTENCES[kind]
  return how === undefined ? [] : how({ t, content, named, name: written(title?.trim() || id), isShort }).filter((one): one is string => typeof one === 'string' && one !== '').map((one) => begun(written(one)))
}

interface About { t: TFunction; content: Content; named: Named; name: string; isShort: boolean }
type Sentences = (about: About) => (string | null | false)[]

/** What the fields of an input or an output are called. Of a list: those of one line of it. */
function fieldNames(shape: unknown): string[] {
  const { properties, items } = fieldsOf(shape)
  const fields = Object.entries(fieldsOf(properties ?? fieldsOf(items).properties))
  return fields.map(([name, field]) => textOf(fieldsOf(field).title) ?? name)
}

/** What a formula over these fields says of them: what each one is called, which are days, and what their values mean. */
function titlesOf(fields: Content, called: (title: string) => string = (title) => title, inFront = ''): ColumnTitles {
  const [columns, days, means] = [new Map<string, string>(), new Set<string>(), new Map<string, ReadonlyMap<string, string>>()]
  for (const [name, value] of Object.entries(fields)) {
    const { title, format, value_words } = fieldsOf(value)
    const at = `${inFront}${name}`
    if (textOf(title) !== null || inFront !== '') columns.set(at, called(textOf(title) ?? name))
    if (format === 'date' || format === 'date-time') days.add(at)
    const words = itemsOf(value_words).map(fieldsOf).flatMap(({ word, values }) => (textOf(word) === null ? [] : itemsOf(values).map((one) => [String(one), textOf(word)!] as const)))
    if (words.length > 0) means.set(at, new Map(words))
  }
  return { columns, days, means }
}
const together = (all: readonly ColumnTitles[]): ColumnTitles => ({
  columns: new Map(all.flatMap(({ columns }) => [...columns])), days: new Set(all.flatMap(({ days }) => [...(days ?? [])])), means: new Map(all.flatMap(({ means }) => [...(means ?? [])])),
})
const nameOfId = (id: string): string => id.replaceAll('-', '_')

/** Of a number: its own fields, those of other tables with the name of the table, and other numbers by their names. */
function titlesOfNumber({ t, content, named }: Pick<About, 't' | 'content' | 'named'>, object: string, thing: string | null): ColumnTitles {
  const fields = (id: string, kind: 'object' | 'thing') => named.fieldsOf?.(id, kind)
  const own = fields(thing ?? object, thing === null ? 'object' : 'thing')
  const titles = own === undefined ? { columns: named.columnsOf(thing ?? object, thing === null ? 'object' : 'thing') } : titlesOf(own)
  const inIt = thing === null ? null : namedInNumber(content)
  if (inIt === null) return titles
  const others = [...new Set(inIt.tables.map(({ id }) => id))].map((id) => {
    const [ofThing, ofObject] = [fields(id, 'thing') ?? {}, fields(id, 'object') ?? {}]
    const isThing = Object.keys(ofThing).length > 0
    const table = named.titleOf({ kind: isThing ? 'thing' : 'object', id })
    const called = (column: string): string => t('companyMap.plain.columnOf', { column, table })
    // what nobody has read yet still says of which table it is
    const all = { ...Object.fromEntries(inIt.tables.filter((one) => one.id === id).map(({ field }) => [field, {}])), ...(isThing ? ofThing : ofObject) }
    return titlesOf(all, called, `${nameOfId(id)}.`)
  })
  return {
    ...together([titles, titlesOf(own ?? {}, undefined, `${nameOfId(thing!)}.`), ...others, { columns: new Map(inIt.numbers.map((id) => [nameOfId(id), t('studio.words.text', { text: named.titleOf({ kind: 'number', id }) })])) }]),
    isOfTables: true, counted: named.titleOf({ kind: 'thing', id: thing! }),
  }
}

/** What the columns that a number names are called, for the comparison of two of its versions. */
export const titlesInNumber = (t: TFunction, content: Content, named: Named): ColumnTitles =>
  titlesOfNumber({ t, content, named }, textOf(content.object) ?? '', textOf(content.thing))

const number: Sentences = (about) => {
  const { t, content, named, name, isShort } = about
  // over the rows of an object, or over a thing that lies in several sources
  const [object, ofThing] = [textOf(content.object) ?? '', textOf(content.thing)]
  if ((object === '' && ofThing === null) || textOf(content.formula) === null) return []
  const titles = titlesOfNumber(about, object, ofThing)
  const say = { ...speakerOf(t, 'action'), titles }
  const [day, back] = [textOf(content.day), textOf(content.looks_back)]
  const [rates, tax] = [textOf(fieldsOf(content.rates).object), textOf(content.tax)]
  const inIt = namedInNumber(content)
  const of = { name, value: v.formula(content.formula as Json, say), object: named.titleOf(ofThing === null ? { kind: 'object', id: object } : { kind: 'thing', id: ofThing }) }
  // made of other numbers alone, it goes over no rows of its own
  const ofTables = (namedInNumber({ thing: content.thing, formula: content.formula } as Parameters<typeof namedInNumber>[0])?.tables.length ?? 0) > 0
  const isOfNumbers = inIt !== null && inIt.numbers.length > 0 && !/\b(?:sum|average|median|percentile|min|max|count|count_different)\s*\(/.test(textOf(content.formula)!)
  return [
    // its name stands above it
    isShort ? t(ofThing === null ? 'companyMap.plain.numberShort' : isOfNumbers ? 'companyMap.plain.numberOfNumbersShort' : ofTables ? 'companyMap.plain.numberOfTablesShort' : 'companyMap.plain.numberOfThingShort', of)
    : t(ofThing === null ? 'companyMap.plain.number' : isOfNumbers ? 'companyMap.plain.numberOfNumbers' : ofTables ? 'companyMap.plain.numberOfTables' : 'companyMap.plain.numberOfThing', of),
    inIt !== null && inIt.numbers.length > 0 && t('companyMap.plain.numberByItself'),
    textOf(content.where) !== null && t(ofThing === null ? 'companyMap.plain.numberWhere' : 'companyMap.plain.numberOnly', { condition: v.rowsCondition(content.where as Json, say) }),
    tax !== null && t(`companyMap.plain.numberTax.${tax}`),
    rates !== null && t(isShort ? 'companyMap.plain.numberRatesShort' : 'companyMap.plain.numberRates', { table: named.titleOf({ kind: 'object', id: rates }) }),
    day !== null && t(isShort ? 'companyMap.plain.numberDayShort' : 'companyMap.plain.numberDay', { day: titles.columns.get(day) ?? day }),
    back !== null && t(isShort ? 'companyMap.plain.numberLooksBackShort' : 'companyMap.plain.numberLooksBack', { time: lengthInWords(back, activeLanguage()) }),
  ]
}

const link: Sentences = ({ t, content, named, isShort }) => {
  const [from, to] = [fieldsOf(content.from), fieldsOf(content.to)]
  const end = (side: Fields): string | null => (textOf(side.thing) !== null ? named.titleOf({ kind: 'thing', id: textOf(side.thing)! }) : textOf(side.object) !== null ? named.titleOf({ kind: 'object', id: textOf(side.object)! }) : null)
  const [one, other] = [end(from), end(to)]
  if (one === null || other === null) return []
  const titlesOf = (side: Fields): ReadonlyMap<string, string> => (textOf(side.thing) !== null ? named.columnsOf(textOf(side.thing)!, 'thing') : named.columnsOf(textOf(side.object) ?? ''))
  const columns = (side: Fields): string => { const titles = titlesOf(side); return formatList(textsOf(side.fields).map((name) => titles.get(name) ?? name)) }
  const { field, equals } = fieldsOf(content.when)
  // a thing without fields is meant with its common key
  const [hasFrom, hasTo] = [from, to].map((side) => textsOf(side.fields).length > 0)
  const byKey = hasFrom !== hasTo && textOf((hasFrom ? to : from).thing) !== null
  const many = (['from', 'to', 'both', 'none'] as const).find((which) => which === content.many)
  // "each Account belongs to one Account" says nothing: one row leads to another one of the same table
  const isOfItself = !isShort && hasFrom && hasTo && textOf(from.object) !== null && textOf(from.object) === textOf(to.object)
  return [
    isOfItself && t('companyMap.plain.linkOfItself', { name: one, fromFields: columns(from), toFields: columns(to) }),
    isOfItself && content.inside === true && t('companyMap.plain.linkInside', { name: one }),
    !isShort && !isOfItself && many !== undefined && t(`companyMap.plain.link.${many}`, { from: one, to: other }),
    !isOfItself && textsOf(from.fields).length > 0 && textsOf(to.fields).length > 0 && t(isShort ? 'companyMap.plain.linkByShort' : 'companyMap.plain.linkBy', { from: one, to: other, fromFields: columns(from), toFields: columns(to) }),
    byKey && t(isShort ? 'companyMap.plain.linkByKeyShort' : 'companyMap.plain.linkByKey', hasFrom ? { fields: columns(from), one, thing: other } : { fields: columns(to), one: other, thing: one }),
    ...(byKey ? v.keyRuleLines((hasFrom ? from : to).key_rule, speakerOf(t, 'action')) : []),
    textOf(field) !== null && equals !== undefined && t('companyMap.plain.linkWhen', { object: one, field: titlesOf(from).get(String(field)) ?? String(field), value: String(equals) }),
    content.missing !== undefined && missingWords(content.missing, t),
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
    ...(rows > 0 ? ruleCode.now?.casesInWords(t, content) ?? [t('companyMap.plain.ruleTable', { count: rows, number: formatNumber(rows) })] : []),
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

const thing: Sentences = ({ t, content, named, name, isShort }) => {
  const parts = Object.entries(fieldsOf(content.in)).map(([name, part]) => ({ ...fieldsOf(part), name, source: named.sourceOf(textOf(fieldsOf(part).source) ?? name) }) as Fields & { name: string; source: string })
  const places = parts.flatMap((part) => (textOf(part.object) === null ? [] : [named.titleOf({ kind: 'object', id: textOf(part.object)! })]))
  const say = speakerOf(t, 'action')
  return [
    !isShort && places.length > 0 && t('companyMap.plain.thing', { name, count: places.length, parts: formatList(places) }),
    // how the key of each source becomes the common one decides about right and wrong, so it stands in the first sentences
    ...parts.flatMap(({ name: _name, source, object, key, moved_to, first_by, match, missing, fields: _own, ...rule }) => {
      const id = textOf(object)
      const keys = textsOf(Array.isArray(key) ? key : [key])
      if (id === null || keys.length === 0) return []
      const titles = named.columnsOf(id)
      return [[t('studio.map.say.partOfThing', { source, object: named.titleOf({ kind: 'object', id }), key: formatList(keys.map((one) => titles.get(one) ?? one)) }), ...(textOf(match) === null ? v.keyRuleLines(rule as Json, say) : [t('studio.map.say.partMatch', { match: textOf(match) })]), ...rowsOfPart({ moved_to, first_by }, (field) => titles.get(textOf(field) ?? '') ?? String(field), t), ...(missing === undefined ? [] : [missingWords(missing, t)])].join(' ')]
    }),
    !isShort && parts.length > 1 && textOf(content.leading) !== null && t('companyMap.plain.thingLeads', { source: parts.find((part) => part.name === content.leading)?.source ?? textOf(content.leading) }),
  ]
}

/** Nobody can say what a word means better than its description, where it stands for nothing else. */
export const isOnlyMeaning = (kind: string, content: Readonly<Record<string, unknown>>): boolean => kind === 'word' && content.stands_for === undefined && content.business_year === undefined && content.working_days === undefined

const word: Sentences = ({ t, content, named, name, isShort }) => {
  const stands_for = fieldsOf(content.stands_for)
  const { begins_in: month, called_after: after } = fieldsOf(content.business_year)
  const begins = v.firstOfMonth(month)
  if (begins !== null) return [t('companyMap.plain.wordYear', { name, day: begins }), month !== 1 && (after === 'start' || after === 'end') && t(after === 'start' ? 'companyMap.plain.wordYearStart' : 'companyMap.plain.wordYearEnd')]
  if (content.working_days !== undefined) return [t('companyMap.plain.wordDays', { name, days: v.workingDays(content.working_days as Json, speakerOf(t, 'action')) })]
  const [asThing, asNumber] = [textOf(stands_for.thing), textOf(stands_for.number)]
  // what a word means, a person has said in its description: there is no field that could say it better
  // a word and its number are often called the same, so the sentence says which of the two is meant
  if (asThing !== null) return [t(isShort ? 'companyMap.plain.wordThingShort' : 'companyMap.plain.wordThing', { name, other: named.titleOf({ kind: 'thing', id: asThing }) })]
  if (asNumber !== null) return [t(isShort ? 'companyMap.plain.wordNumberShort' : 'companyMap.plain.wordNumber', { name, other: named.titleOf({ kind: 'number', id: asNumber }) })]
  return [!isShort && textOf(content.description) !== null && t('companyMap.plain.wordMeans', { name, meaning: textOf(content.description) })]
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
