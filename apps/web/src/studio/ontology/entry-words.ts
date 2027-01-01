/**
 * What an entry of the business map says, for somebody who does not read YAML (ONT-6): each field with its label and its words. The words
 * of a value are those of the comparison of two versions (`changes/values.ts`), so an entry reads the same in both places.
 */
import type { TFunction } from 'i18next'
import type { Json } from '@nexgile/agent-spec/expr'
import { ApprovalMailSchema, bordersOf, type Missing } from '@nexgile/agent-spec/schema'
import { written } from '@nexgile/agent-spec/signs'
import { i18n } from '@nexgile/shared/i18n'
import { lengthInWords } from '@nexgile/shared/databases/answer-words'
import { activeLanguage, formatList, formatNumber, formatPercent } from '../../format'
import * as v from '../changes/values'
import type { Phrase, Speaker } from '../changes/values'
import { limitLines, objectLines, shapeLines, speakerOf } from '../data-words'
import { mailWords } from '../words'
import type { MapEntry, MapKind } from './map-entry'
import { variantFields, variantsLines } from './variant-words'

export interface EntryRow {
  field: string
  label: string
  lines: string[]
  /** The lines are rows of a table, whose order counts. */
  ordered?: true
  /** How a program calls the system. It is a part of what is approved, but not what most people look for. */
  technical?: true
}

// a reference such as `${input.amount}` in a rule or an action is what it gets
const speaker = (t: TFunction): Speaker => speakerOf(t, 'action')

type Fields = { [name: string]: Json | undefined }
const fieldsOf = (value: unknown): Fields => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : {})
const itemsOf = (value: unknown): Json[] => (Array.isArray(value) ? (value as Json[]) : [])
type Lines = (value: Json, say: Speaker, all: Fields) => string[]

const one = (phrase: Phrase): Lines => (value, say) => [phrase(value, say)]
/** The fields of an input, an output or an object. */
const dataLines: Lines = (value, say, all) => (all.fields === value ? objectLines(value, say) : shapeLines(value, say))
const side = (which: 'from' | 'to'): Lines => (value, say) => {
  const { object, thing, fields, key_rule } = fieldsOf(value)
  const rule = key_rule === undefined ? [] : v.keyRuleLines(key_rule, say)
  if (thing !== undefined) return [fields === undefined ? say.t('studio.map.say.keyOfThing', { thing: v.plain(thing, say) }) : say.t(which === 'from' ? 'studio.map.say.linkFrom' : 'studio.map.say.linkTo', { object: v.plain(thing, say), fields: v.names(fields, say) }), ...rule]
  return [say.t(which === 'from' ? 'studio.map.say.linkFrom' : 'studio.map.say.linkTo', { object: v.plain(object, say), fields: v.names(fields, say) }), ...rule]
}
/** Which rows of a source are one thing: one that got a new number, and the first of several. */
export const rowsOfPart = ({ moved_to, first_by }: { moved_to?: unknown; first_by?: unknown }, titleOf: (field: Json) => string, t: Speaker['t']): string[] => [
  ...(moved_to === undefined ? [] : [t('studio.map.say.partMoved', { field: titleOf(moved_to as Json) })]),
  ...(first_by === undefined ? [] : [t('studio.map.say.partFirst', { field: titleOf(first_by as Json) })]),
]
/** What an answer does when rows have no partner in another source, with what is usual where an entry says nothing. */
export const missingWords = (missing: unknown, t: Speaker['t']): string => {
  const { beside, no_number } = bordersOf(fieldsOf(missing) as Missing)
  return no_number === 100 ? t('studio.map.say.missingAlways', { beside: formatPercent(beside) }) : t('studio.map.say.missing', { beside: formatPercent(beside), none: formatPercent(no_number) })
}
/** What a thing is in each of its sources, and how the key that stands there becomes the common one. */
const partLines: Lines = (value, say) => Object.entries(fieldsOf(value)).flatMap(([name, part]) => {
  const { source, object, key, moved_to, first_by, match, missing, fields, ...rule } = fieldsOf(part)
  const said = { source: v.plain(source ?? name, say), object: v.plain(object, say), key: v.keyOfFields(key, say) }
  const own = Object.entries(fieldsOf(fields)).map(([common, field]) => say.t('studio.map.say.partField', { common, own: v.plain(field, say) }))
  return [
    [source === undefined ? say.t('studio.map.say.partOfThing', said) : say.t('studio.map.say.partOfThingAt', { ...said, name }), match === undefined ? v.keyRule(rule as Json, say) : say.t('studio.map.say.partMatch', { match: v.plain(match, say) }), ...rowsOfPart({ moved_to, first_by }, (field) => v.plain(field, say), say.t), ...(missing === undefined ? [] : [missingWords(missing, say.t)]), ...(own.length === 0 ? [] : [say.t('studio.map.say.partFields', { fields: formatList(own) })])].join(' '),
  ]
})
const leadLines: Lines = (value, say) => Object.entries(fieldsOf(value)).map(([field, source]) => say.t('studio.map.say.leadsField', { field, source: v.plain(source, say) }))
const tableLines: Lines = (value, say) => itemsOf(fieldsOf(value).rows).map((row) => {
  const { note } = fieldsOf(row)
  // what comes out of a row can be a whole sentence
  const words = v.row(row, say).replace(/[.!?。]?$/, (end) => end || '.')
  return typeof note === 'string' ? `${words} ${note}` : words
})
const checkLines: Lines = (value, say) => {
  const { read, with: given, expect, late, times } = fieldsOf(value)
  return [
    say.t('studio.map.say.check', { read: v.plain(read, say), expect: v.condition(expect, say) }),
    ...(given === undefined ? [] : [say.t('studio.map.say.checkWith', { fields: v.any(given, say) })]),
    ...(late === undefined ? [] : [say.t('studio.map.say.late', { time: v.duration(late, say) })]),
    ...(times === undefined ? [] : [say.t('studio.map.say.checkTimes', { value: v.any(times, say) })]),
  ]
}
const callLines: Lines = (value, say) => [v.callKind(value, say), ...Object.entries(fieldsOf(value)).map(([name, part]) => `${name}: ${typeof part === 'string' ? part : JSON.stringify(part)}`)]
const validLines: Lines = (value, say) => {
  const { from, until } = fieldsOf(value)
  return [until === null || until === undefined ? say.t('studio.map.say.validFrom', { from: v.day(from, say) }) : say.t('studio.map.say.valid', { from: v.day(from, say), until: v.lastDay(until, say) })]
}
const roleLine: Phrase = (value, say) => {
  const { who, where, all } = fieldsOf(value)
  return say.t(all === true ? 'studio.map.say.rowsAll' : 'studio.map.say.rowsOf', { who: v.who(who, say), condition: v.rowsCondition(where, say) })
}
/** Out of which database agents may answer questions about these rows, and whose rows each role sees. */
const questionLines: Lines = (value, say) => {
  const { connection, also, rows, time_zone, ...others } = fieldsOf(value)
  return [
    say.t('studio.map.say.asked', { connection: v.plain(connection, say) }),
    ...(also === undefined ? [] : [say.t('studio.words.data.also', { words: v.names(also, say) })]),
    ...itemsOf(rows).map((one) => roleLine(one, say)),
    say.t(itemsOf(rows).length === 0 ? 'studio.map.say.rowsNobody' : 'studio.map.say.rowsOthers'),
    ...(time_zone === undefined ? [] : [say.t('studio.map.say.clock', { zone: v.plain(time_zone, say) })]),
    ...Object.entries(others).map(([name, one]) => `${name}: ${v.any(one, say)}`),
  ]
}
const manyLines: Lines = (value, say) => [v.word('many')(value, say)]

/** The fields that have words of their own. Any other field is shown as it is, so nothing of an entry is ever left out. */
const HOW: Readonly<Record<string, Lines>> = {
  description: one(v.plain),
  object: one(v.plain),
  from: side('from'),
  to: side('to'),
  many: manyLines,
  in: partLines,
  leading: one(v.plain),
  leads: leadLines,
  avoid: one(v.names),
  language: one(v.languageOf),
  stands_for: one(v.standsFor),
  thing: one(v.plain),
  when: one(v.linkWhen),
  missing: (value, say) => [missingWords(value, say.t)],
  key: (value, say) => [v.keyParts(value, say)],
  fields: dataLines,
  input: dataLines,
  output: dataLines,
  questions: questionLines,
  also: one(v.names),
  formula: one(v.formula),
  where: one(v.rowsCondition),
  unit: one(v.plain),
  day: one(v.plain),
  looks_back: (value) => [lengthInWords(String(value), activeLanguage())],
  known: one(v.known),
  rates: (value, say) => [(fieldsOf(value).object === undefined ? v.ratesOfObject : v.ratesOfNumber)(value, say)],
  question: one(v.plain),
  query: one(v.plain),
  expressions: (value, say) => Object.entries(fieldsOf(value)).map(([name, expr]) => say.t('studio.map.say.expression', { name, value: v.condition(expr, say) })),
  decided_by: (_value, say, all) => [v.ruleKind(all as Json, say)],
  effect: one(v.word('effect')),
  undo: one(v.undo),
  limit: limitLines,
  approval: (value, say) => {
    const mail = ApprovalMailSchema.safeParse(fieldsOf(value).mail).data
    return [v.approval(value, say), ...(mail ? mailWords(say.t, mail, 'action') : [])]
  },
  check: checkLines,
  depends_on: one(v.names),
  connection: one(v.plain),
  call: callLines,
  key_sent_as: one(v.keySent),
  use: one(v.word('use')),
  needs_all: (_value, say) => [say.t('studio.map.say.needsAll')],
  owner: one(v.who),
  valid: validLines,
}

/** A list of a match: the object, and the field that says what is new in it. */
const listLines: Lines = (value, say) => {
  const { object, changed } = fieldsOf(value)
  return [v.plain(object, say), changed === undefined ? '' : say.t('studio.map.match.row.changed', { field: v.plain(changed, say) })]
}
/** What a match of the company map says in fields that another kind has too, or that no other kind has. */
const MATCH_HOW: Readonly<Record<string, Lines>> = {
  from: listLines,
  to: listLines,
  compare: (value, say) => (Array.isArray(value) ? value : []).map((one) => {
    const { as, from, to } = fieldsOf(one)
    return say.t('studio.map.match.row.compared', { what: say.t(`studio.map.match.field.${String(as)}`), from: v.names(from, say), to: v.names(to, say) })
  }),
  sure: one(v.plain),
  look: one(v.plain),
}

/** The fields of each kind in the order in which a person reads them. What is not here comes behind them. */
const ORDER: Readonly<Record<MapKind, readonly string[]>> = {
  object: ['description', 'questions', 'rates', 'fields', 'key', 'table'],
  number: ['description', 'object', 'thing', 'formula', 'where', 'unit', 'rates', 'day', 'looks_back', 'also', 'known'],
  example: ['description', 'question', 'also', 'query'],
  link: ['description', 'from', 'to', 'many', 'when', 'missing'],
  thing: ['description', 'in', 'leading', 'leads'],
  word: ['description', 'also', 'avoid', 'language', 'stands_for'],
  match: ['description', 'from', 'to', 'compare', 'sure', 'look'],
  read: ['description', 'object', 'use', 'input', 'output', 'connection', 'call', 'needs_all'],
  rule: ['description', 'expressions', 'table', 'decided_by', 'input', 'output'],
  action: ['description', 'object', 'effect', 'undo', 'limit', 'approval', 'input', 'check', 'depends_on', 'output', 'key', 'key_sent_as', 'connection', 'call'],
  // in the words of `variantFields`
  variant: [],
}
const LAST = ['owner', 'valid']
const TECHNICAL: Readonly<Record<MapKind, ReadonlySet<string>>> = {
  object: new Set(['key', 'table']),
  number: new Set(),
  example: new Set(),
  link: new Set(),
  thing: new Set(),
  word: new Set(),
  match: new Set(),
  read: new Set(['connection', 'call']),
  rule: new Set(),
  variant: new Set(),
  action: new Set(['depends_on', 'output', 'key', 'key_sent_as', 'connection', 'call']),
}

/** Behind the sentence of a mistake in a formula or a condition: where in its text to look. */
export const placeInText = (t: TFunction, at: number | undefined): string => (at === undefined ? '' : ` ${t('studio.map.problemAt', { place: formatNumber(at) })}`)

/** The words of a field in a label. A field that only a newer version of the app knows is called as in the file. */
export function fieldLabel(t: TFunction, kind: MapKind, field: string): string {
  if (kind === 'rule' && field === 'table') return t('studio.map.field.rows')
  if (kind === 'variant') return variantLabel(t, field)
  if (kind === 'number' && (field === 'object' || field === 'thing')) return t('studio.map.field.countedRows')
  // the key of an action tells two orders apart, not two rows
  if (kind === 'action' && field === 'key') return t('studio.form.label.actions_key')
  if (kind === 'example' && field === 'also') return t('studio.map.field.wordings')
  if (kind === 'match' && MATCH_HOW[field]) return t(`studio.map.match.row.${field}`)
  const key = `studio.map.field.${field}`
  return i18n.exists(key) ? t(key) : field
}

const LIKE_AN_ENTRY: ReadonlySet<string> = new Set(['title', 'owner', 'source'])
/** The parts of a variant have the names of the form in which it is written. */
function variantLabel(t: TFunction, field: string): string {
  if (field === 'own') return t('studio.map.field.ownOfVariant')
  if (LIKE_AN_ENTRY.has(field)) return t(`studio.map.field.${field}`)
  const key = field === 'by' ? 'studio.form.label.variants_by' : `studio.form.label.variants_of_${field}`
  return i18n.exists(key) ? t(key) : fieldLabel(t, 'rule', field)
}

/** What the columns of a table are called here, by their names in the file. */
export const titlesOfColumns = (object: Readonly<Record<string, unknown>>): ReadonlyMap<string, string> =>
  new Map(Object.entries(fieldsOf(object.fields)).flatMap(([name, field]) => { const { title } = fieldsOf(field); return typeof title === 'string' && title.trim() !== '' ? [[name, title] as const] : [] }))

/** The company map names a person who is responsible by an id. Where it is known who that is, they have their name. */
export const withOwnerName = ({ content, ownerPerson }: { content: Readonly<Record<string, unknown>>; ownerPerson?: { id: string; name: string | null } | null | undefined }): Readonly<Record<string, unknown>> =>
  (ownerPerson?.name != null && content.owner === `person:${ownerPerson.id}` ? { ...content, owner: `person:${ownerPerson.name}` } : content)

/** `columns`: the titles of the columns over which a number goes. An object knows its own. */
export function rowsOf(t: TFunction, kind: MapKind, content: Readonly<Record<string, unknown>>, columns?: ReadonlyMap<string, string>): EntryRow[] {
  const titles = kind === 'object' ? titlesOfColumns(content) : kind === 'number' ? columns : undefined
  const say: Speaker = titles ? { ...speaker(t), titles: { columns: titles } } : speaker(t)
  const all = content as Fields
  if (kind === 'variant') {
    const owner = all.owner === undefined ? [] : [{ field: 'owner', lines: all.owner_of_rule === true ? [say.t('studio.map.say.ownerOfRule', { who: v.who(all.owner, say) })] : [v.who(all.owner, say)] }]
    return [...variantFields(content, say), ...owner].map(({ field, lines }) => ({ field, label: written(fieldLabel(t, kind, field)), lines: lines.map((line) => written(line)) }))
  }
  // of which version of the company map it is a copy stands in a part of its own (../company-map/FromMap.tsx), and no agent gets it
  const names = Object.keys(content).filter((name) => name !== 'id' && name !== 'title' && name !== 'company_map' && content[name] !== undefined)
  const known = [...ORDER[kind], ...LAST]
  const order = [...ORDER[kind].filter((name) => names.includes(name)), ...names.filter((name) => !known.includes(name)), ...LAST.filter((name) => names.includes(name))]
  return order.flatMap((field) => {
    const value = all[field]!
    const isTable = kind === 'rule' && field === 'table'
    const how = isTable ? tableLines : kind === 'object' && field === 'table' ? one(v.plain) : ((kind === 'match' && MATCH_HOW[field]) || HOW[field])
    const more = isTable ? tableEnd(value, say) : []
    // whoever approves an entry has to see everything that an agent gets
    const lines = [...wordsOr(how, value, say, all), ...more].map((line) => written(line))
    const row: EntryRow = { field, label: written(fieldLabel(t, kind, field)), lines, ...(isTable && { ordered: true as const }), ...(TECHNICAL[kind].has(field) && { technical: true as const }) }
    const { variants } = isTable ? fieldsOf(value) : {}
    if (variants === undefined) return [row]
    // what is different for a region, a customer or a plan stands below the rows that hold for everybody else
    return [row, { field: 'variants', label: written(fieldLabel(t, kind, 'variants')), lines: wordsOr(variantsLines, variants, say, all).map((line) => written(line)) }]
  })
}

/** A draft can hold anything in any field, so words that do not fit it give way to the value itself. */
function wordsOr(how: Lines | undefined, value: Json, say: Speaker, all: Fields): string[] {
  if (how) {
    try {
      const lines = how(value, say, all).filter((line) => line !== '')
      if (lines.length > 0) return lines
    } catch {
      // as it is in the file
    }
  }
  return [v.any(value, say)]
}

/** What holds when no row fits, and what happens when several of them do. */
function tableEnd(value: Json, say: Speaker): string[] {
  const { otherwise, fits, order } = fieldsOf(value)
  return [...(otherwise === undefined ? [] : [say.t('studio.map.say.otherwise', { value: v.any(otherwise, say).replace(/\.$/, '') })]), v.word('fits')(fits ?? 'one', say), ...(order === undefined ? [] : [say.t('studio.map.say.importance', { value: v.importance(order, say) })])]
}

export const kindWord = (t: TFunction, kind: MapKind): string => t(`studio.map.kind.${kind}`)
/** `role:finance-lead` as "the role finance-lead", and a person by their address. Null is nobody. */
export const ownerWords = (t: TFunction, owner: string | null): string => (owner === null ? t('studio.map.noOwner') : written(v.who(owner, speaker(t))))
/** `database orders` as "the database orders". */
export function sourceWords(t: TFunction, source: string): string {
  const [, kind, ref] = /^(\S+) (.*)$/s.exec(source) ?? []
  return written(kind && ref ? v.sources({ kind, ref }, speaker(t)) : source)
}
export const valueWords = (t: TFunction, value: unknown): string => written(v.any(value as Json | undefined, speaker(t)))

/** What people call it, or else its id. */
export const entryName = ({ title, id }: { title: string | null; id: string }): string => written(title?.trim() || id)

/** The button of an approval, with its number where one person is not enough. */
export const approveWords = (t: TFunction, { approvals: { needed, given } }: Pick<MapEntry, 'approvals'>): string => (needed > 1 ? t('studio.map.decide.approveOf', { at: given.length + 1, of: needed }) : t('studio.map.decide.approve'))

/** The checks of docs/agents/map-checks.md, by the name that a result has. */
export const CHECK_WORDS = {
  table: 'table', key: 'key', fields: 'fields', age: 'age', partner: 'partner', 'how many': 'howMany', rule: 'rule', cases: 'cases', decisions: 'decisions', 'other rules': 'otherRules',
  read: 'read', answer: 'answer', action: 'action', check: 'check', call: 'call', records: 'records', source: 'source', formula: 'formula', 'known answer': 'knownAnswer', 'second way': 'secondWay', query: 'query',
  'common key': 'commonKey', partners: 'partners',
  // what the company map tries of each entry (docs/cloud/company-map.md)
  complete: 'complete', names: 'names', tables: 'tables', days: 'days', 'one name': 'oneName', joins: 'joins', leads: 'leads',
} as const
const isKnownCheck = (name: string): name is keyof typeof CHECK_WORDS => Object.hasOwn(CHECK_WORDS, name)
/** What a check has looked at. One that only a newer program knows has its name. */
export const checkWords = (t: TFunction, name: string): string => (isKnownCheck(name) ? t(`studio.map.checked.${CHECK_WORDS[name]}`) : name)
