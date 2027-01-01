/**
 * The right map of Lumina Lamps (PRV-1, #2476): `right-map/package` holds its entries in the format of the product (docs/agents/package-format.md), written by hand
 * before any program had drafted one. Beside it stand the tables that do not belong in it, the two matches, and which question holds the known answer of a number.
 *
 *   bun infra/dev/company/right-map.ts    works the known answers out again, and writes them into the files of the numbers
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'
import { dayInBerlin } from './answers.ts'
import { accountNo } from './crm.ts'
import { A_TEXT, type Is, readList, someOf } from './lists.ts'
import { dayOf } from './numbers.ts'
import { answersOf, type Question, readQuestions } from './questions.ts'
import { accountId } from './salesforce.ts'
import { type Company, makeCompany } from './truth.ts'

export const RIGHT_MAP = join(import.meta.dirname, 'right-map')
const PACKAGE = join(RIGHT_MAP, 'package')
export const KINDS = ['things', 'objects', 'links', 'numbers', 'words'] as const
export type Kind = (typeof KINDS)[number]

/** Every file of the package with its path, as a program reads a package that somebody hands in. */
export const filesOfRightMap = (): Map<string, Uint8Array> =>
  new Map(readdirSync(PACKAGE, { recursive: true, withFileTypes: true }).filter((one) => one.isFile() && one.name.endsWith('.yaml'))
    .map((one) => join(one.parentPath, one.name).slice(PACKAGE.length + 1).replaceAll('\\', '/')).sort().map((path) => [path, new Uint8Array(readFileSync(join(PACKAGE, path)))]))
/** The entries of one kind by their id, as they are written. */
export const entriesOf = (kind: Kind): Map<string, Record<string, any>> =>
  new Map(readdirSync(join(PACKAGE, 'ontology', kind)).filter((name) => name.endsWith('.yaml')).sort().map((name) => [name.slice(0, -5), parse(readFileSync(join(PACKAGE, 'ontology', kind, name), 'utf8'))]))

/** A table of the systems that belongs in no map, and why. A draft that proposes it is wrong. */
export interface LeftOut { table: string; why: string; /** The table that says the same rightly. */ instead?: string }
export const readLeftOut = (): LeftOut[] => readList('right-map/left-out.yaml', { table: A_TEXT, why: A_TEXT, 'instead?': A_TEXT })

/** What the formula of a number alone does not say yet. Said in `right-map/known.yaml`. */
export const NEEDS = ['bought', 'numbers'] as const
export interface Known { number: string; question?: string; group?: string; needs?: Array<(typeof NEEDS)[number]> }
export const readKnown = (): Known[] => readList('right-map/known.yaml', { number: A_TEXT, 'question?': A_TEXT, 'group?': A_TEXT, 'needs?': someOf(...NEEDS) })
/**
 * The entries of one kind as people approve them. A formula that does not say yet what its sentence says (`bought`: only the first order of somebody) counts something else, so nobody who reads both
 * approves the number: it counted every customer as a new one. Its sentence stands in the map as a word.
 */
export function approvedOf(kind: Kind): Map<string, Record<string, any>> {
  const unsaid = new Set(readKnown().filter(({ needs }) => needs?.includes('bought')).map(({ number }) => number))
  if (kind === 'numbers') return new Map([...entriesOf(kind)].filter(([id]) => !unsaid.has(id)))
  if (kind !== 'words') return entriesOf(kind)
  const inWords = [...entriesOf('numbers')].flatMap(([id, { title, description, state, source, owner, valid }]) => (unsaid.has(id) ? [[id, { id, title, description, language: 'en', state, source, owner, valid }] as const] : []))
  return new Map([...entriesOf(kind), ...inWords])
}

const LIST: Is = ['a list', Array.isArray]
const FIELDS: Is = ['fields', (value) => typeof value === 'object' && value !== null && !Array.isArray(value)]
/** The two matches, in the shape of `MatchEntrySchema` of `@nexgile/data-across/match`. */
export const readMatches = (): Array<Record<string, any> & { id: string }> =>
  readList('right-map/matches.yaml', { id: A_TEXT, title: A_TEXT, from: FIELDS, to: FIELDS, compare: LIST, state: A_TEXT, source: FIELDS, owner: A_TEXT, valid: FIELDS })

/** A record of the list `from`, and its partner in the CRM. */
export interface RightPair {
  /** Its key in its own system. */
  from: string
  /** The account of the CRM. Null: it is no customer of ours, and every partner is a wrong one. */
  to: string | null
  /** `number`: its own number says it. `sure`: name and address are enough. `doubtful`: somebody has to look. `stranger`: there is no partner. The last two have a number that nobody has, or the one of somebody else, and a name and an address that are enough. */
  how: 'number' | 'sure' | 'doubtful' | 'stranger' | 'unknown_number' | 'wrong_number'
}
/** Which pairs are right. Nothing in the systems says so: only who made the company knows it. */
export function rightPairs(company: Company): Record<'client-account' | 'sellers-account-account', RightPair[]> {
  const account = (at: number | null): string | null => (at === null ? null : accountNo(company.customers[at]!.no))
  return {
    'client-account': company.clients.map(({ id, customer, number, match }) => ({ from: String(id), to: account(customer), how: number === 'right' ? 'number' : number === 'missing' ? match! : `${number}_number` as const })),
    'sellers-account-account': company.salesforce.map(({ customer, hasNumber }, at) => ({ from: accountId(at), to: account(customer), how: hasNumber ? 'number' : 'sure' })),
  }
}

const between = (from: string, to: string) => { const [first, last] = [dayOf(from), dayOf(to)]; return (day: number): boolean => day >= first && day <= last }
const average = (all: readonly number[]): number => all.reduce((sum, one) => sum + one, 0) / all.length
/** Known answers of numbers that no question asks for. */
const NOT_ASKED: Readonly<Record<string, (company: Company) => number>> = {
  'days-on-the-way': ({ shipments }) => {
    const isIn = between('2026-10-01', '2026-12-31')
    return average(shipments.flatMap(({ sent, arrived }) => (arrived !== null && isIn(dayInBerlin(sent)) ? [dayInBerlin(arrived) - dayInBerlin(sent)] : [])))
  },
  'hours-to-close': ({ claims }) => {
    const isIn = between('2026-01-01', '2026-12-31')
    return average(claims.flatMap(({ letters, closed }) => (closed !== null && isIn(dayInBerlin(letters[0]!)) ? [(closed - letters[0]!) / 60] : [])))
  },
  'shipping-cost': ({ shipments }) => { const isIn = between('2026-12-01', '2026-12-31'); return shipments.reduce((sum, { sent, cents }) => sum + (isIn(dayInBerlin(sent)) ? cents : 0), 0) / 100 },
  target: ({ targets }) => targets.reduce((sum, { month, euros }) => sum + (month === '2026-11' ? euros : 0), 0),
  'won-opportunities': ({ opportunities }) => { const isIn = between('2026-01-01', '2026-12-31'); return opportunities.reduce((sum, { stage, closes, cents }) => sum + (stage === 'Closed Won' && isIn(closes) ? cents : 0), 0) / 100 },
}
/** The known answer of each number that has one, for this company. */
export function knownAnswers(company: Company, known: readonly Known[] = readKnown()): Map<string, number> {
  const asked = new Set(known.map(({ question }) => question))
  const answers = answersOf(company, readQuestions().filter(({ id }) => asked.has(id)))
  return new Map(known.flatMap(({ number, question, group = null }): Array<[string, number]> => {
    if (question === undefined) return NOT_ASKED[number] ? [[number, NOT_ASKED[number](company)]] : []
    const answer = answers.get(question)
    if (!answer || !('rows' in answer)) throw new Error(`known.yaml: there is no question “${question}”`)
    const row = answer.rows.find(([name]) => name === group)
    if (!row) throw new Error(`known.yaml: “${question}” has no line “${group}”. It has ${answer.rows.map(([name]) => name).join(', ')}`)
    return [[number, row[1]]]
  }))
}
/** As the file of a number writes it: no digit that nobody reads, and no number of the computer. */
export const written = (value: number): string => String(Number(value.toFixed(6)))

if (import.meta.main) {
  const needs = new Map(readKnown().map((one) => [one.number, one.needs]))
  for (const [id, value] of knownAnswers(makeCompany({ size: 'full' }))) {
    const path = join(PACKAGE, 'ontology/numbers', `${id}.yaml`)
    const text = readFileSync(path, 'utf8')
    // a number made of numbers has no day, and then a known answer says nothing
    if (needs.get(id)?.includes('numbers')) continue
    if (!/^known: \{.*is: "[^"]*" \}$/m.test(text)) throw new Error(`${id}.yaml has no line “known” for its answer ${written(value)}`)
    writeFileSync(path, text.replace(/^(known: \{.*is: )"[^"]*" \}$/m, `$1"${written(value)}" }`))
  }
}
