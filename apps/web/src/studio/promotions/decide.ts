/**
 * One place that both branches changed (BLD-9), so that a person can decide about it without the code: where it is, in the words of the project, and what is different between the
 * two, one line for each. A row of a decision table is shown as this row. Without React, so that a test goes through many of them.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import type { TFunction } from 'i18next'
import type { Json } from '@nexgile/agent-spec/expr'
import type { PackageModel } from '@nexgile/agent-spec/files'
import { partOfPath, type Rule } from '@nexgile/agent-spec/schema'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioPromotionConflict, StudioPromotionDecision, StudioPromotionSide } from '@nexgile/platform-client'
import { formatList } from '../../format'
import type { TitlesOf } from '../changes/comparison'
import * as v from '../changes/values'
import type { Speaker } from '../changes/values'
import { durationWords, numberWords, roleWords, templateWords, titleOfStep, type StepTitles } from '../words'

export interface Around {
  t: TFunction
  /** What the branch says that comes: the page of it is open. Titles of steps, rows and columns come from here. */
  model: PackageModel
  titles: TitlesOf
}

type Fields = Readonly<Record<string, Json | undefined>>
const isFields = (value: unknown): value is { [name: string]: Json } => typeof value === 'object' && value !== null && !Array.isArray(value)
const fieldsOf = (value: unknown): Fields => (isFields(value) ? value : {})
const textOf = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)

// ── which one it is ──────────────────────────────────────────────────────────

/** The same place with the same words has the same key. */
export const keyOf = ({ file, path, what, nth = 0, seen }: Pick<StudioPromotionConflict, 'file' | 'path' | 'what' | 'nth' | 'seen'>): string => JSON.stringify([file, path, what, nth, seen])
export const decisionOf = ({ file, path, what, nth, seen }: StudioPromotionConflict, take: StudioPromotionSide): StudioPromotionDecision => ({ file, path, what, ...(nth !== undefined && { nth }), seen, take })
/** The decisions with another one. One about the same place goes, also when it was about other words. */
export function withDecision(decisions: readonly StudioPromotionDecision[], next: StudioPromotionDecision): StudioPromotionDecision[] {
  const place = keyOf({ ...next, seen: '' })
  return [...decisions.filter((one) => keyOf({ ...one, seen: '' }) !== place), next]
}
/** What was decided about other places of the same file. Only they change what the lines around this place say. */
export function besideOf(decisions: readonly StudioPromotionDecision[], conflict: StudioPromotionConflict): StudioPromotionDecision[] {
  const place = keyOf({ ...conflict, seen: '' })
  return decisions.filter((one) => one.file === conflict.file && keyOf({ ...one, seen: '' }) !== place)
}

// ── where it is ──────────────────────────────────────────────────────────────

/** What the items of these lists are called (`studio.changes.inside.*`). */
const ITEMS: Readonly<Record<string, string>> = {
  steps: 'step', branches: 'branch', triggers: 'trigger', rows: 'row', connections: 'connection', models: 'model', form: 'form_field', fields: 'field', properties: 'field', kept: 'kept', variants: 'variant',
}
/** They stand between two names, and say nothing by themselves. */
const SILENT = new Set(['properties', 'table'])
/** Characters of a paragraph that name it. */
const LINE = 80

/** "max_model_calls" is "max model calls", and "letterId" stays as somebody wrote it. */
export const fieldName = (name: string): string => (/^[a-z]+(?:_[a-z]+)*$/.test(name) ? name.replaceAll('_', ' ') : name)
const cut = (text: string): string => (text.length > LINE ? `${startOf(text, LINE).trimEnd()}…` : text)

const childOf = (value: unknown, key: string): unknown => (Array.isArray(value) ? value.find((one) => fieldsOf(one).id === key) : fieldsOf(value)[key])
const titleOf = (value: unknown): string | null => textOf(fieldsOf(value).title) ?? textOf(fieldsOf(value).label) ?? textOf(fieldsOf(value).name)

const thingOf = (model: PackageModel, file: string): { part: string; id?: string; value: unknown } | null => {
  const found = partOfPath(file)
  if (!found) return null
  const part = (model as unknown as Record<string, unknown>)[found.part]
  return { ...found, value: found.id === undefined ? part : fieldsOf(part)[found.id] }
}
/** What one of the two says at a place, where the branch that is open does not have it: a title of its own is a better name than its id. */
const saidAt = (conflict: Partial<Pick<StudioPromotionConflict, 'theirs' | 'mine'>>): string | null => titleOf(conflict.mine) ?? titleOf(conflict.theirs)

/** From the outside to the inside: "Rule When a refund is allowed", "Row not-paid". */
export function placeOf(conflict: Pick<StudioPromotionConflict, 'file' | 'path'> & Partial<Pick<StudioPromotionConflict, 'theirs' | 'mine'>>, { t, model, titles }: Around): string[] {
  const { file, path } = conflict
  const thing = thingOf(model, file)
  if (!thing) return [file, ...path.map(fieldName)]
  const said = (key: string, name: string): string => t(key, { name: written(name) })
  const places = [said(`studio.changes.part.${thing.part}`, titleOf(thing.value) ?? thing.id ?? file)]
  if (!/\.ya?ml$/.test(file)) {
    const line = path[0]
    if (line !== undefined) places.push(path.length > 1 || /^[a-z_]+$/.test(line) ? said('studio.changes.inside.field', path.map(fieldName).join(' › ')) : t('studio.promotions.place.words', { words: written(cut(line.trim())) }))
    return places
  }
  const steps = titles(thing.part === 'workflows' ? thing.id : undefined)
  let value: unknown = thing.part === 'connections' || thing.part === 'models' ? { [thing.part]: thing.value } : thing.value
  let rest: string[] = []
  const field = () => {
    if (rest.length > 0) places.push(said('studio.changes.inside.field', rest.map(fieldName).join(' › ')))
    rest = []
  }
  for (let at = 0; at < path.length; at++) {
    const name = path[at]!
    const [kind, next] = [ITEMS[name], path[at + 1]]
    value = childOf(value, name)
    if (kind === undefined || next === undefined) {
      if (!SILENT.has(name) || next === undefined) rest.push(name)
      continue
    }
    field()
    value = childOf(value, next)
    const title = (kind === 'step' ? titleOfStep(steps, next) : undefined) ?? titleOf(value) ?? (at + 2 === path.length ? saidAt(conflict) : null)
    places.push(said(`studio.changes.inside.${kind}`, title ?? next))
    at++
  }
  field()
  return places
}

/** The step of a workflow around the place, for a small picture of it. */
export function stepOf({ file, path }: Pick<StudioPromotionConflict, 'file' | 'path'>): { workflow: string; step: string } | null {
  const thing = partOfPath(file)
  const at = path.lastIndexOf('steps')
  return thing?.part === 'workflows' && thing.id !== undefined && at !== -1 && path[at + 1] !== undefined ? { workflow: thing.id, step: path[at + 1]! } : null
}

// ── what is different ────────────────────────────────────────────────────────

/** One thing that the two say differently. Null: this one has nothing there. */
export interface Difference {
  /** Empty: it is the place itself. */
  name: string
  theirs: string | null
  mine: string | null
}
/** `text`: words of a person, long enough that the words are marked that are different. */
export type Shown =
  | { form: 'differences'; lines: Difference[] }
  | { form: 'text'; theirs: string; mine: string }
  | { form: 'row'; columns: { name: string; title: string; isResult: boolean }[]; theirs: Record<string, string>; mine: Record<string, string>; /** The columns in which they differ. */ apart: ReadonlySet<string> }
  /** One of them took it away. */
  | { form: 'gone'; by: StudioPromotionSide }
  /** Only the files say what is different: a comment, or what is too long to send. */
  | { form: 'files' }

const CONDITIONS = new Set(['when', 'until', 'expect', 'only_if', 'if', 'is_error', 'of'])
/** From so many characters on a text is one that people read. */
const TEXT = 60

/** A value as a person reads it, on one line, or on some with a name before each. */
export function valueWords(value: Json | undefined, say: Speaker, name = ''): string {
  const { t, titles } = say
  if (value === undefined || value === null) return t('studio.changes.value.none')
  if (typeof value === 'boolean') return t(value ? 'studio.changes.value.yes' : 'studio.changes.value.no')
  if (typeof value === 'number') return numberWords(value)
  if (typeof value === 'string') {
    if (value === '') return t('studio.changes.value.emptyText')
    if (CONDITIONS.has(name)) return v.condition(value, say)
    if (value.includes('${')) return templateWords(t, value, titles)
    if (/^\d+(?:s|m|h|d)$/.test(value)) return durationWords(t, value)
    return value.startsWith('role:') ? t('studio.promotions.value.role', { role: roleWords(value) }) : value
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return t('studio.changes.value.none')
    const all = value.map((one) => valueWords(one, say, name))
    return value.some((one) => typeof one === 'object' && one !== null) ? all.join('\n') : formatList(all)
  }
  if (typeof value.expr === 'string') return v.condition(value.expr, say)
  return Object.entries(value).map(([key, one]) => (isFields(one) && !('expr' in one) && Object.keys(one).length > 0 ? `${fieldName(key)}: ${valueWords(one, say, key).replaceAll('\n', '; ')}` : `${fieldName(key)}: ${valueWords(one, say, key)}`)).join('\n')
}

/** What a setting of the package says, for a list of them. */
export const settingWords = (value: Json, { file, path }: Pick<StudioPromotionConflict, 'file' | 'path'>, { t, model, titles }: Around): string => {
  const thing = thingOf(model, file)
  return written(valueWords(value, { t, titles: thing?.part === 'actions' ? 'action' : titles(thing?.part === 'workflows' ? thing.id : undefined) }, path.at(-1)))
}

const isSame = (one: unknown, other: unknown): boolean => {
  if (one === other) return true
  if (Array.isArray(one) && Array.isArray(other)) return one.length === other.length && one.every((item, at) => isSame(item, other[at]))
  if (!isFields(one) || !isFields(other)) return false
  const [names, others] = [Object.keys(one), Object.keys(other)]
  return names.length === others.length && names.every((name) => Object.hasOwn(other, name) && isSame(one[name], other[name]))
}
const idsOf = (value: unknown): string[] | null => (Array.isArray(value) && value.length > 0 && value.every((one) => textOf(fieldsOf(one).id) !== null) ? value.map((one) => String(fieldsOf(one).id)) : null)

/** The smallest things that differ, each with the names that lead there. */
function apart(theirs: unknown, mine: unknown, at: readonly string[], key: string, say: Speaker): Difference[] {
  if (isSame(theirs, mine)) return []
  const inside = (names: readonly string[], of: (name: string) => [unknown, unknown], labelOf: (name: string) => string) =>
    names.flatMap((name) => apart(...of(name), SILENT.has(name) ? at : [...at, labelOf(name)], name, say))
  if (isFields(theirs) && isFields(mine) && !('expr' in theirs) && !('expr' in mine)) return inside([...new Set([...Object.keys(theirs), ...Object.keys(mine)])], (name) => [theirs[name], mine[name]], fieldName)
  const [one, other] = [idsOf(theirs), idsOf(mine)]
  if (one && other) {
    const lines = inside([...new Set([...one, ...other])], (id) => [childOf(theirs, id), childOf(mine, id)], (id) => titleOf(childOf(mine, id)) ?? titleOf(childOf(theirs, id)) ?? id)
    if (lines.length > 0) return lines
  }
  // a list of things without names: the second one here is the second one there, as long as there are as many
  if (Array.isArray(theirs) && Array.isArray(mine) && theirs.length === mine.length && [...theirs, ...mine].every(isFields)) return theirs.flatMap((value, place) => apart(value, mine[place], theirs.length === 1 ? at : [...at, String(place + 1)], key, say))
  const words = (value: unknown) => (value === undefined ? null : valueWords(value as Json, say, key))
  return [{ name: at.join(' › '), theirs: words(theirs), mine: words(mine) }]
}

/** The name of a row, its note and what else is no column. */
const ROW_ITSELF = '·'

function rowShown({ rule, theirs, mine }: { rule: Rule | undefined; theirs: Json; mine: Json }, say: Speaker): Shown {
  const sides = [fieldsOf(theirs), fieldsOf(mine)]
  const columns: Extract<Shown, { form: 'row' }>['columns'] = []
  const cells: Record<string, string>[] = [{}, {}]
  const differing = new Set<string>()
  const add = (name: string, title: string, isResult: boolean, valueOf: (side: Fields) => Json | undefined, words: (value: Json | undefined) => string) => {
    const values = sides.map(valueOf)
    if (values.every((value) => value === undefined)) return
    columns.push({ name, title, isResult })
    values.forEach((value, side) => { cells[side]![name] = words(value) })
    if (!isSame(values[0], values[1])) differing.add(name)
  }
  for (const [part, schema, isResult] of [['when', rule?.input, false], ['then', rule?.output, true]] as const) {
    const fields = fieldsOf(fieldsOf(schema).properties)
    const used = new Set(sides.flatMap((side) => Object.keys(fieldsOf(side[part]))))
    // as they stand in the table, and then what it does not know (yet)
    for (const name of [...Object.keys(fields).filter((one) => used.has(one)), ...[...used].filter((one) => !(one in fields))]) {
      add(`${part}.${name}`, textOf(fieldsOf(fields[name]).title) ?? fieldName(name), isResult, (side) => fieldsOf(side[part])[name], (value) => (value === undefined ? say.t('studio.promotions.value.any') : isResult ? valueWords(value, say) : v.cell(value, say)))
    }
  }
  const rest = [...new Set(sides.flatMap((side) => Object.keys(side)))].filter((name) => !['id', 'when', 'then'].includes(name))
  for (const name of rest) add(`${ROW_ITSELF}.${name}`, fieldName(name), true, (side) => side[name], (value) => (value === undefined ? say.t('studio.changes.value.none') : valueWords(value, say, name)))
  return { form: 'row', columns, theirs: cells[0]!, mine: cells[1]!, apart: differing }
}

const isRow = ({ file, path }: Pick<StudioPromotionConflict, 'file' | 'path'>): boolean => partOfPath(file)?.part === 'rules' && path.at(-2) === 'rows'

/** What a person has to see of a place to decide about it. */
export function shownOf(conflict: StudioPromotionConflict, { t, model, titles }: Around): Shown {
  const { file, path, what, theirs, mine, long } = conflict
  if (what === 'deleted_by_them') return { form: 'gone', by: 'theirs' }
  if (what === 'deleted_by_me') return { form: 'gone', by: 'mine' }
  if (long || what === 'file' || what === 'comment' || (theirs === undefined && mine === undefined)) return { form: 'files' }
  const thing = thingOf(model, file)
  const steps: StepTitles = titles(thing?.part === 'workflows' ? thing.id : undefined)
  const say: Speaker = { t, titles: thing?.part === 'actions' ? 'action' : steps }
  if (isRow(conflict) && isFields(theirs) && isFields(mine)) return rowShown({ rule: thing?.value as Rule | undefined, theirs, mine }, say)
  if (what === 'order') {
    const names = (value: unknown) => (Array.isArray(value) ? value : []).map((id, at) => `${at + 1}. ${titleOfStep(steps, String(id)) ?? String(id)}`).join('\n')
    return { form: 'differences', lines: [{ name: '', theirs: names(theirs), mine: names(mine) }] }
  }
  const key = path.at(-1) ?? ''
  if (typeof theirs === 'string' && typeof mine === 'string' && (Math.max(theirs.length, mine.length) > TEXT || theirs.includes('\n') || mine.includes('\n') || !/\.ya?ml$/.test(file)) && !CONDITIONS.has(key)) {
    const words = (text: string) => (/\.ya?ml$/.test(file) && text.includes('${') ? templateWords(t, text, say.titles) : text.trim())
    return { form: 'text', theirs: words(theirs), mine: words(mine) }
  }
  return { form: 'differences', lines: apart(theirs, mine, [], key, say) }
}
