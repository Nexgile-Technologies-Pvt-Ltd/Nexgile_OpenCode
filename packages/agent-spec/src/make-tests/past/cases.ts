/**
 * Makes test cases out of settled ones: what went in, and what a person decided. Every row that gives no case has a reason. Personal data
 * is taken out here, so what this returns can be kept.
 *
 * A person of then can have been wrong. So a case whose decision today's rule does not share is named, and two rows with the same input and
 * two decisions are a question for the owner of the cases. Neither is decided here.
 */
import { canonical, equal } from '../../changes/values.ts'
import { startOf } from '../../cut/index.ts'
import { parseDay, writeDay } from '../../expr/dates.ts'
import { bytesOf, own } from '../../release/bytes.ts'
import { checkData, withNulls } from '../../schema/data-check.ts'
import type { DataSchema } from '../../schema/data.ts'
import { takesAll } from '../../schema/fits.ts'
import { PACKAGE_LIMITS } from '../../schema/limits.ts'
import type { AgentPackage } from '../../schema/package.ts'
import { TestFileSchema, withFilesAs, withTextsAsFiles } from '../../schema/test-files.ts'
import type { PackageTest } from '../../schema/tests.ts'
import type { Json } from '../../schema/values.ts'
import { checkRule, evaluateRule } from '../../tables/index.ts'
import { noon } from '../days.ts'
import { expectedOutput } from '../expect.ts'
import { type JsonFields, runAt } from '../types.ts'
import { type PersonalFinder, perhapsNames, Replacer, type RowReplacer } from './personal.ts'
import { readCell, textOf, type CellValue } from './read-cell.ts'
import type { PastFile, PastRow, Unusable, UnusableCode } from './read-file.ts'
import { type From, type PastReading, rulesOf, schemaAt, type Tested, testedOf } from './reading.ts'

export interface PastCase {
  /** Follows from what went in, so the same case has the same id in the next file (with the same `secret`, when there is one). */
  id: string
  /** Where it stands in the file. The first one, when several rows say the same. */
  place: number
  also: number[]
  input: JsonFields
  start: PackageTest['start'] | null
  decision: JsonFields
  day: string | null
  /** What was taken out, by kind and how often. */
  replaced: Record<string, number>
  /** What may still be a name. A person looks at it before the case is kept. */
  perhapsNames: string[]
  /** A text is in a script in which nothing here sees names. */
  isBlind: boolean
  /** For a rule: what it decides now, when that is something else. */
  now: Differs | null
}

export interface Differs {
  /** The fields that were decided, with what the rule says to them now. Null: it decides nothing for this input. */
  decision: JsonFields | null
  row: string | null
  /** Of a table in which each row that fits has a part in the result: the first ones of those that did. */
  rows?: string[]
  message: string | null
}

/** The same input, and more than one decision. Somebody says which one was right. */
export interface PastQuestion {
  id: string
  sides: Array<{ decision: JsonFields; past: PastCase }>
}

export interface PastCases {
  cases: PastCase[]
  questions: PastQuestion[]
  unusable: Unusable[]
  /** Sentences for a person, about the whole file. */
  notes: string[]
}

class NotUsable extends Error {
  readonly code: UnusableCode
  readonly column?: string

  constructor(code: UnusableCode, message: string, column?: string) {
    super(message)
    this.code = code
    this.column = column
  }
}

export interface ReadCasesOptions {
  /** Finds personal data that has a shape. */
  find: PersonalFinder
  /**
   * The ids of the cases are made with it. They follow from the real values, so that a case is known again in the next file, where its people
   * may have other made-up names. Without a secret, somebody who guesses a name could check the guess against the id.
   */
  secret: string
}

/** The reading fits the file and the package: `checkReading` has nothing to say. */
export async function readPastCases(pkg: AgentPackage, file: PastFile, reading: PastReading, { find, secret }: ReadCasesOptions): Promise<PastCases> {
  const tested = testedOf(pkg, reading.tests)
  if (!tested) throw new TypeError(`The package has no ${reading.tests.kind} "${reading.tests.id}"`)
  const replacer = new Replacer(find, reading.names)
  const columns = new Map(file.columns.map((name, index) => [name, index]))
  const cellOf = (row: PastRow, name: string) => row.cells[columns.get(name)!]
  const unusable = [...file.unusable]
  const holds = whenItHolds(pkg, reading)
  const byInput = new Map<string, { real: string; same: PastCase[] }>()

  for (const row of file.rows) {
    try {
      const day = reading.day === undefined ? null : dayOf(cellOf(row, reading.day), reading)
      if (day !== null) holds(day)
      const read = (fields: Record<string, From>, shape: DataSchema | null) => build(fields, (from, at) => valueOf(row, from, shape && schemaAt(shape, at), reading, cellOf))
      const [input, decision, start] = [withNulls(tested.input, read(reading.input, tested.input)), read(reading.decision, tested.decision), reading.start ? read(reading.start, null) : null]
      const [wrong] = checkData(tested.input, input)
      if (wrong) throw new NotUsable('does_not_fit', `${wrong.path.length > 0 ? `"${wrong.path.join('.')}": ` : ''}${wrong.message}`)
      if (reading.tests.kind !== 'rule') needsFitting(tested.input, input)
      // a decision may have fewer fields than the output, and each of them has to be possible
      for (const [name, value] of Object.entries(decision)) {
        const [bad] = checkData(tested.decision.properties[name]!, value)
        if (bad) throw new NotUsable('does_not_fit', `The decision "${name}": ${bad.message}`)
      }
      if (Object.keys(decision).length === 0) throw new NotUsable('empty', 'Nobody decided here: the decision is empty.')

      const personal = replacer.forRow(Object.entries(reading.personal).flatMap(([name, kind]) => {
        const cell = cellOf(row, name)
        const read = typeof cell === 'string' ? textOf(cell) : null
        return typeof cell === 'number' ? [{ kind, value: String(cell) }] : read && 'text' in read && read.text.trim() !== '' ? [{ kind, value: read.text }] : []
      }))
      const [cleanInput, cleanDecision, cleanStart] = [clean(personal, input, tested.input), clean(personal, decision, tested.decision), start && (personal.value(start) as JsonFields)]
      const [misfit] = checkData(tested.input, cleanInput)
      if (misfit) throw new NotUsable('does_not_fit', `"${misfit.path.join('.')}": The made-up value for the personal data does not fit this field. ${misfit.message}`)
      const key = canonical({ input: normal(cleanInput, tested.input), start: cleanStart } as Json)
      const { same } = byInput.get(key) ?? byInput.set(key, { real: canonical({ input: normal(input, tested.input), start } as Json), same: [] }).get(key)!
      const known = same.find((one) => equal(normal(one.decision, tested.decision), normal(cleanDecision, tested.decision)))
      if (known) known.also.push(row.place)
      else {
        const looks = textsOf([cleanInput, cleanStart, cleanDecision] as Json).map(perhapsNames)
        same.push({
          id: '', place: row.place, also: [], input: cleanInput, start: cleanStart as PackageTest['start'] | null, decision: cleanDecision, day, replaced: Object.fromEntries(personal.replaced),
          perhapsNames: [...new Set(looks.flatMap(({ names }) => names))], isBlind: looks.some(({ isBlind }) => isBlind), now: null,
        })
      }
    } catch (error) {
      if (!(error instanceof NotUsable)) throw error
      unusable.push({ place: row.place, code: error.code, message: error.message, ...(error.column !== undefined && { column: error.column }) })
    }
  }

  const compare = reading.tests.kind === 'rule' ? comparer(pkg, reading.tests.id) : null
  const [cases, questions]: [PastCase[], PastQuestion[]] = [[], []]
  const idOf = await hidden(secret)
  for (const { real, same } of byInput.values()) {
    const id = await idOf(`${reading.tests.kind}\n${reading.tests.id}\n${real}`)
    for (const one of same) Object.assign(one, { id, now: compare?.(one) ?? null })
    if (same.length === 1) cases.push(same[0]!)
    else questions.push({ id, sides: same.map((one) => ({ decision: one.decision, past: one })) })
  }
  return { cases, questions, unusable: unusable.sort((a, b) => a.place - b.place), notes: notesOf(tested, reading, cases, questions) }
}

function notesOf(tested: Tested, reading: PastReading, cases: readonly PastCase[], questions: readonly PastQuestion[]): string[] {
  const all = [...cases, ...questions.flatMap(({ sides }) => sides.map(({ past }) => past))]
  const notes: string[] = []
  if (reading.day === undefined) notes.push('No column holds the day of the decision, so nobody can see whether an older rule decided a case.')
  const kept = Object.entries(reading.input).flatMap(([at, from]) => ('column' in from && Object.hasOwn(reading.personal, from.column) && holdsNobody(schemaAt(tested.input, at.split('.'))) ? [from.column] : []))
  if (kept.length > 0) notes.push(`${kept.map((name) => `"${name}"`).join(', ')}: the decision needs the real value, so it is not replaced.`)
  const named = all.filter((one) => one.perhapsNames.length > 0).length
  if (named > 0) notes.push(`${named === 1 ? 'One case has' : `${named} cases have`} something in the text that may be a name. Look at ${named === 1 ? 'it' : 'them'} before you keep ${named === 1 ? 'it' : 'them'}.`)
  if (all.some(({ isBlind }) => isBlind)) notes.push('Some texts are in a script without capital letters. Names in them are not found: look at them yourself.')
  return notes
}

// ── One row ─────────────────────────────────────────────────────────────────

/** A table has the text of a file, and the test gives a file with this text. */
function needsFitting(shape: DataSchema, input: JsonFields): void {
  withFilesAs(shape, withTextsAsFiles(shape, input), (file, path) => {
    const [bad] = TestFileSchema.safeParse(file).error?.issues ?? []
    if (bad) throw new NotUsable('does_not_fit', `"${path.join('.')}": ${bad.message}`)
    return file
  })
}

/** Puts values at their places: `customer.country`, `ledgerly.invoices.0.amount`. A value that is not there leaves its place out. */
function build(fields: Record<string, From>, read: (from: From, at: string[]) => Json | undefined): JsonFields {
  const result: JsonFields = {}
  for (const [place, from] of Object.entries(fields)) {
    const at = place.split('.')
    const value = read(from, at)
    if (value === undefined) continue
    let into: Json = result
    at.forEach((name, index) => {
      const next = at[index + 1]
      const holder = into as { [name: string]: Json }
      const has = Object.hasOwn(holder, name)
      const inner: Json = next === undefined ? value : has ? holder[name]! : /^\d{1,3}$/.test(next) ? [] : {}
      if (!has || next === undefined) Object.defineProperty(holder, name, { value: inner, enumerable: true, writable: true, configurable: true })
      into = inner
    })
  }
  return result
}

const SHAPES: Record<NonNullable<Extract<From, { column: string }>['as']>, DataSchema> = {
  text: { type: 'string' },
  amount: { type: 'string', format: 'decimal' },
  day: { type: 'string', format: 'date' },
  whole: { type: 'integer' },
  yes_no: { type: 'boolean' },
}

function valueOf(row: PastRow, from: From, schema: DataSchema | null, { writing }: PastReading, cellOf: (row: PastRow, name: string) => Json | undefined): Json | undefined {
  if ('always' in from) return from.always as Json
  const cell = cellOf(row, from.column)
  if (typeof cell === 'string' && from.words) {
    const word = cell.trim().toLowerCase()
    const found = Object.entries(from.words).find(([name]) => name.trim().toLowerCase() === word)
    if (found) return found[1] as Json
  }
  const read: CellValue = readCell(cell, schema ?? SHAPES[from.as ?? 'text'], writing)
  if ('code' in read) throw new NotUsable(read.code, `${from.column}: ${read.message}`, from.column)
  return read.value
}

function dayOf(cell: Json | undefined, { day: column, writing }: PastReading): string {
  const read = readCell(cell, SHAPES.day, writing)
  if ('code' in read) throw new NotUsable(read.code, `${column}: ${read.message}`, column)
  if (typeof read.value !== 'string' || parseDay(read.value) === null) throw new NotUsable('empty', `${column}: Without its day, nobody can see which rule decided this case.`, column)
  return read.value
}

/** 16 signs that nobody can turn back into the text, or check a guess with, without the secret. */
async function hidden(secret: string): Promise<(text: string) => Promise<string>> {
  if (secret === '') throw new TypeError('The secret is empty')
  const key = await crypto.subtle.importKey('raw', own(bytesOf(secret)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return async (text) => [...new Uint8Array(await crypto.subtle.sign('HMAC', key, own(bytesOf(text))))].slice(0, 8).map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** A field with only a few possible values, an amount, yes or no or a day: a made-up value would not fit it, or would change the decision. */
const holdsNobody = (shape: DataSchema | null | undefined): boolean => shape?.type === 'boolean' || (shape?.type === 'string' && (shape.enum !== undefined || ['decimal', 'date', 'date-time', 'time'].includes(shape.format ?? '')))

function clean(personal: RowReplacer, value: JsonFields, schema: DataSchema): JsonFields {
  const look = (one: Json, shape: DataSchema | undefined): Json => {
    if (shape?.type === 'object' && typeof one === 'object' && one !== null && !Array.isArray(one)) return Object.fromEntries(Object.entries(one).map(([name, inner]) => [name, look(inner, shape.properties[name])]))
    if (shape?.type === 'array' && Array.isArray(one)) return one.map((inner) => look(inner, shape.items))
    return holdsNobody(shape) ? one : personal.value(one)
  }
  return look(value, schema) as JsonFields
}

/** The same amount has the same digits: 120, 120.0 and 120.00. */
function normal(value: Json, schema: DataSchema | undefined): Json {
  if (typeof value === 'string') return schema?.type === 'string' && schema.format === 'decimal' && /^-?\d+\.\d+$/.test(value) ? value.replace(/\.?0+$/, '').replace(/^-0$/, '0') : value
  if (Array.isArray(value)) return value.map((one) => normal(one, schema?.type === 'array' ? schema.items : undefined))
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, normal(one, schema?.type === 'object' && Object.hasOwn(schema.properties, name) ? schema.properties[name] : undefined)]))
}

function textsOf(value: Json): string[] {
  if (typeof value === 'string') return [value]
  return typeof value === 'object' && value !== null ? Object.values(value).flatMap(textsOf) : []
}

// ── The rule of then and of now ─────────────────────────────────────────────

/** Throws for a day on which another rule held. */
function whenItHolds(pkg: AgentPackage, { tests, same_since: since }: PastReading): (day: string) => void {
  const rules = rulesOf(pkg, tests).flatMap((id) => (Object.hasOwn(pkg.rules, id) ? [pkg.rules[id]!] : []))
  return (day) => {
    for (const { title, valid } of rules) {
      const from = since !== undefined && since < valid.from ? since : valid.from
      if (day < from) throw new NotUsable('older_rule', `It was decided on ${day}, and "${title}" holds since ${from}. An older rule decided it.`)
      if (valid.until !== null && day > valid.until) throw new NotUsable('older_rule', `It was decided on ${day}, and "${title}" held until ${valid.until}.`)
    }
  }
}

/** A day on which the rules of now hold: the day of the case when it is one, or the nearest. */
export function dayOfTest(pkg: AgentPackage, tests: PastReading['tests'], day: string | null): string | null {
  const valid = rulesOf(pkg, tests).flatMap((id) => (Object.hasOwn(pkg.rules, id) ? [pkg.rules[id]!.valid] : []))
  if (valid.length === 0) return day
  const from = valid.map((one) => one.from).reduce((a, b) => (a > b ? a : b))
  const until = valid.map((one) => one.until).reduce((a, b) => (a === null ? b : b === null ? a : a < b ? a : b), null)
  const wanted = day ?? writeDay(parseDay(from)! + 1)
  return wanted < from ? from : until !== null && wanted > until ? until : wanted
}

function comparer(pkg: AgentPackage, id: string): ((one: PastCase) => Differs | null) | null {
  const rule = pkg.rules[id]!
  const { checked } = checkRule(rule)
  if (!checked || checked.way.by === 'person') return null
  return ({ input, decision, day }) => {
    const result = evaluateRule(checked, input as Json, runAt(noon(dayOfTest(pkg, { kind: 'rule', id }, day)!)))
    if (!result.ok) return { decision: null, row: null, message: result.message }
    const now = Object.fromEntries(Object.keys(decision).map((name) => [name, result.output[name] ?? null]))
    return equal(normal(now, rule.output), normal(decision, rule.output)) ? null : { decision: now, row: result.row ?? null, ...(takesAll(rule.table?.fits ?? 'one') && { rows: (result.rows ?? []).slice(0, 20).map(({ row }) => row) }), message: null }
  }
}

// ── The test ────────────────────────────────────────────────────────────────

/**
 * The test of a past case. `decision` is what is right: that of the person of then, or another one when somebody has said that they were
 * wrong. Null when no expression can hold what was decided.
 */
export function testOfPastCase(pkg: AgentPackage, tests: PastReading['tests'], past: Pick<PastCase, 'id' | 'input' | 'start' | 'day'>, decision: JsonFields): PackageTest | null {
  const tested = testedOf(pkg, tests)
  if (!tested) return null
  const { result, ...fields } = decision
  const isWorkflow = tests.kind === 'workflow'
  const named = isWorkflow ? fields : decision
  const properties = Object.fromEntries(Object.entries(tested.decision.properties).filter(([name]) => Object.hasOwn(named, name)))
  const { expressions } = expectedOutput({ type: 'object', properties }, named)
  if (expressions.length === 0 && !(isWorkflow && typeof result === 'string')) return null
  const day = dayOfTest(pkg, tests, past.day)
  return {
    id: `${tests.id.slice(0, PACKAGE_LIMITS.id - 22).replace(/-+$/, '')}-past-${past.id}`,
    title: `${startOf(tested.title, 80)}: a past case${past.day === null ? '' : ` of ${past.day}`}`,
    description: 'A settled case. What is expected is what a person decided.',
    [tests.kind]: tests.id,
    ...(day !== null && { at: noon(day) }),
    ...(past.start !== null && { start: past.start }),
    input: tests.kind === 'rule' ? past.input : withTextsAsFiles(tested.input, past.input),
    expect: { ...(isWorkflow && typeof result === 'string' && { result }), ...(expressions.length > 0 && { output: expressions }) },
  } as PackageTest
}
