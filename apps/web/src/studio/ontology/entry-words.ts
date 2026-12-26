/**
 * What an entry of the business map says, for somebody who does not read YAML (ONT-6): each field with its label and its words. The words
 * of a value are those of the comparison of two versions (`changes/values.ts`), so an entry reads the same in both places.
 */
import type { TFunction } from 'i18next'
import type { Json } from '@nexgile/agent-spec/expr'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioMapKind } from '@nexgile/platform-client'
import { i18n } from '@nexgile/shared/i18n'
import * as v from '../changes/values'
import type { Phrase, Speaker } from '../changes/values'

export interface EntryRow {
  field: string
  label: string
  lines: string[]
  /** The lines are rows of a table, whose order counts. */
  ordered?: true
  /** How a program calls the system. It is a part of what is approved, but not what most people look for. */
  technical?: true
}

/**
 * A draft can hold any text where the format has a few words, and any field. A word that is none of ours stands for itself: asking for its
 * text would load every other string of the app and report a missing one.
 */
const known = (t: TFunction): TFunction => ((key: string, values?: Record<string, unknown>) => (i18n.exists(key, values) ? t(key, values) : key)) as unknown as TFunction
// a reference such as `${input.amount}` in a rule or an action is what it gets
const speaker = (t: TFunction): Speaker => ({ t: known(t), titles: 'action' })

type Fields = { [name: string]: Json | undefined }
const fieldsOf = (value: unknown): Fields => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : {})
const itemsOf = (value: unknown): Json[] => (Array.isArray(value) ? (value as Json[]) : [])
type Lines = (value: Json, say: Speaker, all: Fields) => string[]

const one = (phrase: Phrase): Lines => (value, say) => [phrase(value, say)]
/** Each field of data: its name, what it is, and what somebody wrote about it. */
const dataLines: Lines = (value, say, all) => {
  const { properties, required } = fieldsOf(value)
  const needed = new Set(itemsOf(required))
  const list = properties === undefined ? fieldsOf(all.fields === value ? value : undefined) : fieldsOf(properties)
  const lines = Object.entries(list).map(([name, field]) => {
    const { description, personal, enum: choices } = fieldsOf(field)
    const type = Array.isArray(choices) ? v.cell(choices, say) : v.dataType(field, say)
    const words = say.t(properties !== undefined && !needed.has(name) ? 'studio.map.say.fieldOptional' : 'studio.map.say.field', { name, type })
    return [words, typeof description === 'string' ? description : '', personal === true ? say.t('studio.map.say.personal') : ''].filter((part) => part !== '').join(' ')
  })
  return lines.length > 0 ? lines : [v.dataType(value, say)]
}
const side = (which: 'from' | 'to'): Lines => (value, say) => {
  const { object, fields } = fieldsOf(value)
  return [say.t(which === 'from' ? 'studio.map.say.linkFrom' : 'studio.map.say.linkTo', { object: v.plain(object, say), fields: v.names(fields, say) })]
}
const tableLines: Lines = (value, say) => itemsOf(fieldsOf(value).rows).map((row) => {
  const { note } = fieldsOf(row)
  // what comes out of a row can be a whole sentence
  const words = v.row(row, say).replace(/[.!?。]?$/, (end) => end || '.')
  return typeof note === 'string' ? `${words} ${note}` : words
})
const checkLines: Lines = (value, say) => {
  const { read, expect, late } = fieldsOf(value)
  return [say.t('studio.map.say.check', { read: v.plain(read, say), expect: v.condition(expect, say) }), ...(late === undefined ? [] : [say.t('studio.map.say.late', { time: v.duration(late, say) })])]
}
const callLines: Lines = (value, say) => [v.callKind(value, say), ...Object.entries(fieldsOf(value)).map(([name, part]) => `${name}: ${typeof part === 'string' ? part : JSON.stringify(part)}`)]
const validLines: Lines = (value, say) => {
  const { from, until } = fieldsOf(value)
  return [until === null || until === undefined ? say.t('studio.map.say.validFrom', { from: v.day(from, say) }) : say.t('studio.map.say.valid', { from: v.day(from, say), until: v.lastDay(until, say) })]
}
const manyLines: Lines = (value, say) => [v.word('many')(value, say)]

/** The fields that have words of their own. Any other field is shown as it is, so nothing of an entry is ever left out. */
const HOW: Readonly<Record<string, Lines>> = {
  description: one(v.plain),
  object: one(v.plain),
  from: side('from'),
  to: side('to'),
  many: manyLines,
  when: one(v.linkWhen),
  key: (value, say) => [v.keyParts(value, say)],
  fields: dataLines,
  input: dataLines,
  output: dataLines,
  expressions: (value, say) => Object.entries(fieldsOf(value)).map(([name, expr]) => say.t('studio.map.say.expression', { name, value: v.condition(expr, say) })),
  decided_by: (_value, say, all) => [v.ruleKind(all as Json, say)],
  effect: one(v.word('effect')),
  undo: one(v.undo),
  limit: one(v.limit),
  approval: one(v.approval),
  check: checkLines,
  depends_on: one(v.names),
  connection: one(v.plain),
  call: callLines,
  key_sent_as: one(v.keySent),
  use: one(v.word('use')),
  owner: one(v.who),
  valid: validLines,
}

/** The fields of each kind in the order in which a person reads them. What is not here comes behind them. */
const ORDER: Readonly<Record<StudioMapKind, readonly string[]>> = {
  object: ['description', 'fields', 'key', 'table'],
  link: ['description', 'from', 'to', 'many', 'when'],
  read: ['description', 'object', 'use', 'input', 'output', 'connection', 'call'],
  rule: ['description', 'expressions', 'table', 'decided_by', 'input', 'output'],
  action: ['description', 'object', 'effect', 'undo', 'limit', 'approval', 'input', 'check', 'depends_on', 'output', 'key', 'key_sent_as', 'connection', 'call'],
}
const LAST = ['owner', 'valid']
const TECHNICAL: Readonly<Record<StudioMapKind, ReadonlySet<string>>> = {
  object: new Set(['key', 'table']),
  link: new Set(),
  read: new Set(['connection', 'call']),
  rule: new Set(),
  action: new Set(['depends_on', 'output', 'key', 'key_sent_as', 'connection', 'call']),
}

/** The words of a field in a label. A field that only a newer version of the app knows is called as in the file. */
export function fieldLabel(t: TFunction, kind: StudioMapKind, field: string): string {
  if (kind === 'rule' && field === 'table') return t('studio.map.field.rows')
  const key = `studio.map.field.${field}`
  return i18n.exists(key) ? t(key) : field
}

export function rowsOf(t: TFunction, kind: StudioMapKind, content: Readonly<Record<string, unknown>>): EntryRow[] {
  const say = speaker(t)
  const all = content as Fields
  const names = Object.keys(content).filter((name) => name !== 'id' && name !== 'title' && content[name] !== undefined)
  const known = [...ORDER[kind], ...LAST]
  const order = [...ORDER[kind].filter((name) => names.includes(name)), ...names.filter((name) => !known.includes(name)), ...LAST.filter((name) => names.includes(name))]
  return order.map((field) => {
    const value = all[field]!
    const isTable = kind === 'rule' && field === 'table'
    const how = isTable ? tableLines : kind === 'object' && field === 'table' ? one(v.plain) : HOW[field]
    const more = isTable ? tableEnd(value, say) : []
    // whoever approves an entry has to see everything that an agent gets
    const lines = [...wordsOr(how, value, say, all), ...more].map((line) => written(line))
    return { field, label: written(fieldLabel(t, kind, field)), lines, ...(isTable && { ordered: true as const }), ...(TECHNICAL[kind].has(field) && { technical: true as const }) }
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

/** What holds when no row fits, and whether one row or the first one decides. */
function tableEnd(value: Json, say: Speaker): string[] {
  const { otherwise, fits } = fieldsOf(value)
  return [...(otherwise === undefined ? [] : [say.t('studio.map.say.otherwise', { value: v.any(otherwise, say) })]), v.word('fits')(fits ?? 'one', say)]
}

export const kindWord = (t: TFunction, kind: StudioMapKind): string => t(`studio.map.kind.${kind}`)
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

/** The checks of docs/agents/map-checks.md, by the name that a result has. */
export const CHECK_WORDS = {
  table: 'table', key: 'key', fields: 'fields', age: 'age', partner: 'partner', 'how many': 'howMany', rule: 'rule', cases: 'cases', decisions: 'decisions', 'other rules': 'otherRules',
  read: 'read', answer: 'answer', action: 'action', check: 'check', call: 'call', records: 'records', source: 'source',
} as const
const isKnownCheck = (name: string): name is keyof typeof CHECK_WORDS => Object.hasOwn(CHECK_WORDS, name)
/** What a check has looked at. One that only a newer program knows has its name. */
export const checkWords = (t: TFunction, name: string): string => (isKnownCheck(name) ? t(`studio.map.checked.${CHECK_WORDS[name]}`) : name)
