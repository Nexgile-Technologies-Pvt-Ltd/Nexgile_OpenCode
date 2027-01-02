/** The data of a template: what its places mean, whether they fit, and how a value is written there. */
import type { AiMark } from '../ai-mark/index.ts'
import { inLanguage } from '../expr/languages.ts'
import { readPattern, writeWith } from '../expr/date-patterns.ts'
import { type ExprField, type ExprType, parseDay, parseMoment, sayType } from '../expr/index.ts'
import type { Json } from '../schema/values.ts'
import type { PageRules } from '../schema/written-files.ts'
import { likeName, sayMark } from './marks.ts'
import type { Place } from './pieces.ts'

/** The types of what surrounds a place, from the innermost entry of a list to the data of the whole file. */
export type TypesAround = readonly ExprType[]

/** What the name of a place stands for. `depth`: in which of the surrounding things its first name is. `optional`: what can be missing on the way there. */
export type Meant = { depth: number; type: ExprType; optional: string[] } | { unknown: string; /** The names that are there instead. */ names: string[]; /** What the name stands in. */ of: ExprType }

const ownField = (type: ExprType, name: string): ExprField | null => (type.kind === 'object' && Object.hasOwn(type.fields, name) ? type.fields[name]! : null)

/**
 * A name is looked for in the entry first, and then in what surrounds it. What counts is the type and not the value, so an entry that leaves a
 * field out never shows the one of the same name outside. Only where no schema describes what surrounds the place, `holds` says whether it has
 * the name.
 */
export function meantBy(way: readonly string[], around: TypesAround, holds: (depth: number, name: string) => boolean = () => false): Meant {
  if (way.length === 0) return { depth: 0, type: around[0]!, optional: [] }
  const [first, ...others] = way
  const depth = around.findIndex((type, at) => (type.kind === 'unknown' ? holds(at, first!) : ownField(type, first!) !== null))
  // no schema says what is in it, so the name can be one of its own
  const unknown = depth < 0 ? around.findIndex((type) => type.kind === 'unknown') : around[depth]!.kind === 'unknown' ? depth : -1
  if (unknown >= 0) return { depth: unknown, type: { kind: 'unknown' }, optional: [] }
  if (depth < 0) {
    const names = [...new Set(around.flatMap((type) => (type.kind === 'object' ? Object.keys(type.fields) : [])))]
    return { unknown: first!, names, of: around[0]! }
  }
  let { type, optional: canLack } = ownField(around[depth]!, first!)!
  let so = first!
  const optional = canLack ? [so] : []
  for (const name of others) {
    if (type.kind === 'unknown') break
    const field = ownField(type, name)
    if (field === null) return { unknown: name, names: type.kind === 'object' ? Object.keys(type.fields) : [], of: type };
    ({ type, optional: canLack } = field)
    so += `.${name}`
    if (canLack) optional.push(so)
  }
  return { depth, type, optional }
}

export type PlaceFinding = { where: string } & (
  | { code: 'unknown_name'; message: string }
  /** A list or an object where a text has to stand, or a value that holds nothing to repeat. */
  | { code: 'wrong_kind'; message: string }
  /** The value can be missing, and then nobody could write the file. */
  | { code: 'may_be_missing'; message: string }
)

/** Whether the places of a template fit the data that a step or an agent gives it. `text`: what a model writes freely has to be a text. */
export function checkPlaces(places: readonly Place[], data: ExprType, { onlyFiles = false }: { /** A picture is a file of the case, and never an address: the package names no server for pictures. */ onlyFiles?: boolean } = {}): PlaceFinding[] {
  const found: PlaceFinding[] = []
  walk(places, [data], new Set(), found, onlyFiles)
  return found
}

function walk(places: readonly Place[], around: TypesAround, there: ReadonlySet<string>, found: PlaceFinding[], onlyFiles: boolean): void {
  for (const place of places) {
    const { where, way } = place
    const said = sayMark({ kind: place.is === 'part' ? (place.isWithout ? 'without' : 'begin') : place.is, way })
    if (place.is === 'count') {
      if (around.length === 1) found.push({ code: 'wrong_kind', where, message: `${said} is the number of an entry, and this place stands in no list.` })
      continue
    }
    const meant = meantBy(way, around)
    if ('unknown' in meant) {
      found.push({ code: 'unknown_name', where, message: unknownName(said, meant) })
      continue
    }
    const { type, depth, optional } = meant
    // the name together with the thing that has it: the same name of another entry is another value
    const keyOf = (name: string) => `${around.length - depth} ${name}`
    if (place.is === 'part') {
      const isThere = new Set(there)
      if (!place.isWithout) for (let end = way.length; end > 0; end--) isThere.add(keyOf(way.slice(0, end).join('.')))
      walk(place.inside, typesIn(place.isWithout, type, around), isThere, found, onlyFiles)
      continue
    }
    if (type.kind === 'list' || type.kind === 'object') {
      const name = way.join('.') || '.'
      found.push({
        code: 'wrong_kind', where,
        message: type.kind === 'list'
          ? `${said} is a list, and a place holds one value. Write {{#${name}}} before what is there for each entry, and {{/${name}}} behind it.`
          : `${said} holds several values: ${namesIn(type)}. Write one of them, such as {{${way.length === 0 ? '' : `${name}.`}${Object.keys(type.fields)[0] ?? '…'}}}.`,
      })
    } else if (place.is === 'free' && type.kind !== 'text' && type.kind !== 'unknown') {
      found.push({ code: 'wrong_kind', where, message: `${said} is a place for a text that somebody writes freely, and this is ${sayType(type)}. Leave out "free".` })
    } else if (place.isPicture && type.kind !== 'unknown' && (type.kind !== 'text' || (onlyFiles && !type.isFile))) {
      found.push({ code: 'wrong_kind', where, message: `${said} is a picture, and this is ${sayType(type)}. Give it a file of the case: a field with "format: file".${type.kind === 'text' ? ' An address needs the name of its server in "html", under "pictures_from".' : ''}` })
    } else if (!(place.is === 'value' && place.isCell)) {
      const lacks = optional.find((name) => !there.has(keyOf(name)))
      if (lacks !== undefined) found.push({ code: 'may_be_missing', where, message: `${said} can be missing. Write {{#${lacks}}} before the words that belong to it, and {{/${lacks}}} behind them. Then all of them are left out together.` })
    }
  }
}

/** What stands around the places in a part: the entry of a list, or the value that is there. A yes is no value that somebody would write in it. */
const typesIn = (isWithout: boolean, type: ExprType, around: TypesAround): TypesAround => (isWithout || type.kind === 'boolean' ? around : [type.kind === 'list' ? type.of : type, ...around])

const namesIn = (type: Extract<ExprType, { kind: 'object' }>): string => Object.keys(type.fields).slice(0, 12).map((name) => `"${name}"`).join(', ')

function unknownName(said: string, { unknown, names, of }: Extract<Meant, { unknown: string }>): string {
  const like = likeName(unknown, names)
  const there = names.length === 0 ? (of.kind === 'object' ? 'There are no data for it.' : `There is ${sayType(of)}, without names in it.`) : `There ${names.length === 1 ? 'is' : 'are'} ${names.slice(0, 12).map((name) => `"${name}"`).join(', ')}${names.length > 12 ? ' and more' : ''}.`
  return `${said}: the data have no "${unknown}". ${like ? `Do you mean "${like}"? ` : ''}${there}`
}

/** The places for a text that somebody writes freely, by their names, without those that the data fill. An agent writes them. */
export function freeNames(places: readonly Place[], data: ExprType): string[] {
  const names = new Set<string>()
  const look = (some: readonly Place[], around: TypesAround): void => {
    for (const place of some) {
      const meant = place.is === 'count' ? null : meantBy(place.way, around)
      if (meant === null) continue
      if (place.is === 'free' && place.way.length === 1 && 'unknown' in meant) names.add(place.way[0]!)
      // of a list that is not there it is not known what stands around the places in it
      if (place.is === 'part' && !('unknown' in meant)) look(place.inside, typesIn(place.isWithout, meant.type, around))
    }
  }
  look(places, [data])
  return [...names]
}

/** The same data with a text for each of these names. */
export const withTexts = (data: ExprType, names: readonly string[]): ExprType =>
  names.length === 0 || data.kind !== 'object' ? data : { kind: 'object', fields: { ...data.fields, ...Object.fromEntries(names.map((name) => [name, { type: { kind: 'text' as const } }])) } }

/** The names of the data that no place of the template uses. */
export function unusedNames(places: readonly Place[], data: ExprType): string[] {
  const used = new Set<string>()
  const look = (some: readonly Place[], around: TypesAround): void => {
    for (const place of some) {
      if (place.is === 'count') continue
      const meant = meantBy(place.way, around)
      if ('unknown' in meant) continue
      if (meant.depth === around.length - 1 && place.way.length > 0) used.add(place.way[0]!)
      if (place.is === 'part') look(place.inside, typesIn(place.isWithout, meant.type, around))
    }
  }
  look(places, [data])
  return data.kind === 'object' ? Object.keys(data.fields).filter((name) => !used.has(name)) : []
}

// --- Values ---------------------------------------------------------------------------------------------------------------------------------

/** How numbers and dates are written, and by which clock. */
export interface Writing {
  /** Without it, numbers and dates stand there as in the data: 1234.50 and 2026-12-28. */
  language?: string
  timeZone: string
  /** Between two cells of a table as text. Without it, the one that spreadsheets of the language take. */
  between?: ',' | ';'
  /** The pictures of the case that can stand in a page, by their numbers, each as a `data:` address. Left out: nobody has asked which ones the page needs. */
  pictures?: Readonly<Record<string, string>>
  html?: HtmlRules
  /** A free text in it was put together here out of other ones, so it is Markdown by its rules, and nobody has to ask what is meant by it. */
  isByRules?: true
  /** Words of a model stand in the data: the file says so, where its kind has a place for it. */
  mark?: AiMark
}

/** What a page of HTML may have beside its words, because the package says so. */
export interface HtmlRules {
  /** The scripts of its template stay. */
  scripts?: boolean
  /** The hosts whose pictures may stand in it with their addresses. */
  picturesFrom?: readonly string[]
}

/** The rules as a package writes them. */
export const htmlRules = ({ scripts, pictures_from }: PageRules = {}): HtmlRules => ({ ...(scripts && { scripts }), ...(pictures_from && { picturesFrom: pictures_from }) })

/** One entry of a list, one object, or all data. */
export interface Level {
  value: Json
  type: ExprType
  /** The place of the entry in its list, from 0. */
  index: number | null
}

/** Something in the data does not fit the template. A step that meets it writes no file. */
export class NotWritten extends Error {
  override readonly name = 'NotWritten'
}

export const isMissing = (value: Json | undefined): value is null | undefined => value === null || value === undefined

export function lookUp(way: readonly string[], levels: readonly Level[]): { value: Json | undefined; type: ExprType } {
  const meant = meantBy(way, levels.map(({ type }) => type), (depth, name) => {
    const { value } = levels[depth]!
    return value !== null && typeof value === 'object' && !Array.isArray(value) && Object.hasOwn(value, name)
  })
  if ('unknown' in meant) throw new NotWritten(unknownName(sayMark({ kind: 'value', way }), meant))
  let value: Json | undefined = levels[meant.depth]!.value
  for (const name of way) value = value !== null && typeof value === 'object' && !Array.isArray(value) && Object.hasOwn(value, name) ? value[name] : undefined
  return { value, type: meant.type }
}

/** The levels in which the inside of a part is written: one for each entry, one when something is there, none otherwise. */
export function levelsOfPart(way: readonly string[], isWithout: boolean, levels: readonly Level[]): Array<readonly Level[]> {
  const { value, type } = lookUp(way, levels)
  const isEmpty = isMissing(value) || value === false || value === '' || (Array.isArray(value) && value.length === 0)
  if (isWithout) return isEmpty ? [levels] : []
  if (isEmpty) return []
  if (Array.isArray(value)) return value.map((entry, index) => [{ value: entry, type: type.kind === 'list' ? type.of : { kind: 'unknown' }, index }, ...levels])
  return [value === true && type.kind === 'boolean' ? levels : [{ value, type, index: null }, ...levels]]
}

export function countAt(levels: readonly Level[]): number {
  const index = levels.find((level) => level.index !== null)?.index
  if (isMissing(index)) throw new NotWritten('{{@number}} stands in no list.')
  return index + 1
}

/** The value at a place. A letter never has a hole where a value is missing: then it is not written. */
export function valueAt(way: readonly string[], levels: readonly Level[], where: string): { value: string | number | boolean; type: ExprType } {
  const { value, type } = lookUp(way, levels)
  const said = sayMark({ kind: 'value', way })
  if (isMissing(value)) throw new NotWritten(`There is no value for ${said}${where === '' ? '' : ` in “${where}”`}.`)
  if (typeof value === 'object') throw new NotWritten(`${said} is ${Array.isArray(value) ? 'a list' : 'an object'}, and a place holds one value.`)
  return { value, type }
}

/** [day, month and year; yes; no]. The names of months are not used: a table has no room for them, and `format_date` writes them. */
const WORDS: Readonly<Record<string, readonly [string, string, string]>> = {
  en: ['d MMM yyyy', 'yes', 'no'],
  de: ['dd.MM.yyyy', 'ja', 'nein'],
  'de-AT': ['dd.MM.yyyy', 'ja', 'nein'],
  'de-CH': ['dd.MM.yyyy', 'ja', 'nein'],
  fr: ['dd/MM/yyyy', 'oui', 'non'],
  es: ['dd/MM/yyyy', 'sí', 'no'],
  it: ['dd/MM/yyyy', 'sì', 'no'],
  nl: ['dd-MM-yyyy', 'ja', 'nee'],
  pl: ['dd.MM.yyyy', 'tak', 'nie'],
  pt: ['dd/MM/yyyy', 'sim', 'não'],
  cs: ['dd.MM.yyyy', 'ano', 'ne'],
  hu: ['yyyy.MM.dd.', 'igen', 'nem'],
  ro: ['dd.MM.yyyy', 'da', 'nu'],
  da: ['dd.MM.yyyy', 'ja', 'nej'],
  sv: ['yyyy-MM-dd', 'ja', 'nej'],
  nb: ['dd.MM.yyyy', 'ja', 'nei'],
  fi: ['dd.MM.yyyy', 'kyllä', 'ei'],
  tr: ['dd.MM.yyyy', 'evet', 'hayır'],
}
const wordsOf = (language: string | undefined): readonly [string, string, string] => (language !== undefined && Object.hasOwn(WORDS, language) ? WORDS[language]! : WORDS.en!)

/** A value as a person reads it. */
export function textOfValue(value: string | number | boolean, type: ExprType, { language, timeZone }: Writing): string {
  const [pattern, yes, no] = wordsOf(language)
  if (typeof value === 'boolean') return value ? yes : no
  // a whole number is as often the number of an order as an amount, and an order has no points between its digits
  if (typeof value === 'number') return String(value)
  if ((type.kind === 'decimal' || type.kind === 'money') && language !== undefined && /^-?\d+(\.\d+)?$/.test(value)) return inLanguage(value, language)
  if (type.kind === 'date' || type.kind === 'time') {
    const [day, moment] = type.kind === 'date' ? [parseDay(value), null] : [null, parseMoment(value)]
    const written = (how: string) => {
      const read = readPattern(how, false)
      if ('problem' in read) throw new Error(read.problem)
      return day !== null ? writeWith(read, { day }, language ?? 'en') : writeWith(read, { moment: moment!, zone: timeZone }, language ?? 'en')
    }
    if (day !== null) return language === undefined ? value : written(pattern)
    if (moment !== null) return written(`${language === undefined ? 'yyyy-MM-dd' : pattern} HH:mm`)
  }
  return value
}
