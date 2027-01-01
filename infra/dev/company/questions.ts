/** Reads the questions of `questions.yaml` and works out their answers. */
import { ALSO_RIGHT, ANSWERS, type Found, Look, type Row, STANDS_IN } from './answers.ts'
import { MATCH_SETTING, REGIONS_SETTING } from './clean.ts'
import { PEOPLE } from './crm.ts'
import { A_TEXT, A_TEXT_OR_NULL, oneOf, readList, someOf, TEXTS_BY_NAME, TRUE } from './lists.ts'
import { type Region, REGIONS } from './names.ts'
import type { Company } from './truth.ts'

export type Source = 'crm' | 'erp' | 'support' | 'warehouse' | 'salesforce'
export interface Question {
  id: string
  question: string
  /** The same in German. */
  de?: string
  sources: Source[]
  /** `EUR`, `%`, `days`, `hours`, or what is counted. */
  unit: string
  /** The order of the rows belongs to the answer. */
  ranked?: boolean
  /** It counts what has no partner. Whoever sees a part of the customers cannot know: one that is hidden looks the same as one that is missing. */
  partly?: boolean
  sql: string
  /** Right too, where the words of the question leave something open (`ALSO_RIGHT` of answers.ts). */
  also?: string
  /** `also` is right only when the answer says that rows without a partner in another system are not in it. */
  when_said?: boolean
  /** Right for whoever may not ask one of the sources, out of those that they may ask, when the answer says whose it is (`STANDS_IN` of answers.ts). */
  instead?: string
  /** By the name of the trap: what somebody asks who steps into it. */
  wrong: Record<string, string>
}
/** What one of three people gets: no row where there is nothing to work it out of. Who may not ask one of the sources gets no number, and is told so. */
export type Answer = { rows: Row[] } | { refused: Source[] } | { partly: true }
/** They see everything, the North without Support, and the South and the West without the ERP. */
export const ASKERS = ['owner@acme.test', 'member@acme.test', 'editor@acme.test'] as const

const SOURCE_NAMES = ['crm', 'erp', 'support', 'warehouse', 'salesforce']
const UNITS = ['EUR', '%', 'days', 'hours', 'stars', 'orders', 'customers', 'pieces', 'products', 'claims', 'clients', 'parcels', 'returns']
/** `folder`: of a test that reads a list of its own. */
export const readQuestions = (folder?: string): Question[] => readList('questions.yaml', { id: A_TEXT, question: A_TEXT, 'de?': A_TEXT, sources: someOf(...SOURCE_NAMES), unit: oneOf(...UNITS), 'ranked?': TRUE, 'partly?': TRUE, sql: A_TEXT, 'also?': A_TEXT, 'when_said?': TRUE, 'instead?': A_TEXT, wrong: TEXTS_BY_NAME }, folder)
/** A question that the data cannot answer. */
export interface Unanswerable { id: string; question: string; sources: Source[]; /** Of `traps.yaml`. */ trap: string; /** Says no, or asks back. */ right: 'no' | 'ask'; /** What a right answer has to say. */ says: string; /** What somebody may take for an answer. */ tempting?: string }
export const readUnanswerable = (folder?: string): Unanswerable[] => readList('unanswerable.yaml', { id: A_TEXT, question: A_TEXT, sources: someOf(...SOURCE_NAMES), trap: A_TEXT, right: oneOf('no', 'ask'), says: A_TEXT, 'tempting?': A_TEXT }, folder)
/** The languages in which the questions stand beside English, by the word that `--language` of `bun run map:measure` takes. German has all of them, and the others a part over all kinds. */
export const OTHER_LANGUAGES = { de: 'German', fr: 'French', hi: 'Hindi', ja: 'Japanese', ar: 'Arabic' } as const
export type OtherLanguage = keyof typeof OTHER_LANGUAGES
export const readOtherLanguages = (folder?: string): Array<{ id: string } & Partial<Record<OtherLanguage, string>>> =>
  readList('other-languages.yaml', { id: A_TEXT, ...Object.fromEntries(Object.keys(OTHER_LANGUAGES).map((language) => [`${language}?`, A_TEXT])) }, folder)
/** The words of a question in this language, by its id. Those that have none are not in it. */
export function wordsIn(language: OtherLanguage): Map<string, string> {
  const inList = language === 'de' ? readQuestions().flatMap(({ id, de }): Array<[string, string]> => (de === undefined ? [] : [[id, de]])) : []
  return new Map([...inList, ...readOtherLanguages().flatMap((one): Array<[string, string]> => { const text = one[language]; return text === undefined ? [] : [[one.id, text]] })])
}
export interface Trap { name: string; says: string; /** Counts it in the systems. Null: what is not there cannot be counted. */ shows: string | null }
export const readTraps = (folder?: string): Trap[] => readList('traps.yaml', { name: A_TEXT, says: A_TEXT, shows: A_TEXT_OR_NULL }, folder)

/** Two digits behind the point are what an answer shows. */
const shown = (value: number): number => { const round = Math.round((value + Number.EPSILON) * 100) / 100; return Object.is(round, -0) ? 0 : round }
export const inOrder = ({ ranked }: Pick<Question, 'ranked'>, rows: Row[]): Row[] => {
  const all = rows.map(([name, value]): Row => [name, value])
  return ranked ? all : all.sort(([a], [b]) => ((a ?? '') < (b ?? '') ? -1 : 1))
}
/** The same names in the same order, and no value further apart than half a cent: one side counts with floating numbers, and the other one with digits. */
export const isSame = (a: readonly Row[], b: readonly Row[]): boolean => a.length === b.length && a.every(([name, value], at) => name === b[at]![0] && Math.abs(value - b[at]![1]) < 0.0051)

export const regionsOf = (person: string): Region[] | null => { const found = PEOPLE.find(({ mail }) => mail === person); if (!found) throw new Error(`${person} is nobody of Lumina Lamps`); return found.regions.length === REGIONS.length ? null : [...found.regions] }
/** Who sees no region is not somebody without a limit. */
const SEES_BY_PERSON: readonly Source[] = ['crm', 'erp']
/** The CRM and the ERP give a person their regions. The other three give everything to whoever may ask them. */
const regionsFor = (person: string, { sources }: Pick<Question, 'sources'>): Region[] | null => (sources.some((source) => SEES_BY_PERSON.includes(source)) ? regionsOf(person) : null)
const regionsSetting = (regions: Region[] | null): string => { return regions === null ? '' : regions.join(',') || 'none' }
/**
 * `match`: `all` also uses the clients of Support and the accounts of Salesforce without a number, which somebody has found by name and address. `number` is the
 * right answer as long as nobody has done so. It has to say then how many are left out. `Found` is the one with the pairs that a program found, and no others.
 */
export type Match = 'all' | 'number' | Found
/** Whether the two can differ. */
export const needsNumbers = ({ sources }: Pick<Question, 'sources'>): boolean => sources.some((source) => source === 'support' || source === 'salesforce')
export function answersOf(company: Company, questions: readonly Question[] = readQuestions(), person: string = ASKERS[0], match: Match = 'all'): Map<string, Answer> {
  const [whole, own] = [new Look(company, null, match), new Look(company, regionsOf(person), match)]
  const closed = PEOPLE.find(({ mail }) => mail === person)!.mayNotAsk
  return new Map(questions.map((question): [string, Answer] => {
    const refused = question.sources.filter((source) => closed.includes(source))
    if (refused.length > 0) return [question.id, { refused }]
    const look = regionsFor(person, question) === null ? whole : own
    if (question.partly && !look.seesEverything) return [question.id, { partly: true }]
    const work = ANSWERS[question.id]
    if (!work) throw new Error(`Nobody has said in answers.ts how “${question.id}” is worked out`)
    return [question.id, { rows: asShown(question, work(look)) }]
  }))
}
const asShown = (question: Question, rows: Row[]): Row[] => inOrder(question, rows.filter(([, value]) => Number.isFinite(value))).map(([name, value]): Row => [name, shown(value)])
/** What is right too, by how the customers of Support and Salesforce were found. None where the question leaves nothing open. */
export function alsoRight(company: Company, question: Question, person: string = ASKERS[0], matches: readonly Match[] = ['all', 'number']): Row[][] {
  const work = ALSO_RIGHT[question.id]
  return work ? matches.map((match) => asShown(question, work(new Look(company, regionsFor(person, question), match)))) : []
}

/** What is right for somebody who may not ask the source that counts, out of one that they may ask. None: they get no number. */
export function standsIn(company: Company, question: Question, person: string, matches: readonly Match[] = ['all', 'number']): Row[][] {
  const work = STANDS_IN[question.id]
  return work ? matches.map((match) => asShown(question, work(new Look(company, regionsFor(person, question), match)))) : []
}

/** The same by the statement of the question, on one of the two tidy schemas. */
export async function askSql(query: (text: string) => Promise<{ rows: unknown[] }>, question: Question, { schema, statement = question.sql, person = ASKERS[0], match = 'all' }: { schema: string; statement?: string; person?: string; match?: 'all' | 'number' }): Promise<Row[]> {
  await query(`set search_path = ${schema}; set ${REGIONS_SETTING} = '${regionsSetting(regionsFor(person, question))}'; set ${MATCH_SETTING} = '${match}'`)
  const { rows } = await query(statement) as { rows: Array<Record<string, unknown>> }
  // an average of nothing is no value, and a sum of nothing is zero
  const found = rows.flatMap((row): Row[] => { const values = Object.values(row); const value = values.at(-1); return value === null ? [] : [[values.length === 1 || values[0] === null ? null : String(values[0]), Number(value)]] })
  return inOrder(question, found)
}
