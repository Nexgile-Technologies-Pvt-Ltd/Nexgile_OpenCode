/** Reads the questions of `questions.yaml` and works out their answers. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'
import { ANSWERS, Look, type Row } from './answers.ts'
import { REGIONS_SETTING } from './clean.ts'
import { PEOPLE } from './crm.ts'
import type { Region } from './names.ts'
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
  sql: string
  /** By the name of the trap: what somebody asks who steps into it. */
  wrong: Record<string, string>
}
/** What one of three people gets: no row where there is nothing to work it out of. Who may not ask one of the sources gets no number, and is told so. */
export type Answer = { rows: Row[] } | { refused: Source[] }
/** They see everything, the North without Support, and the South and the West without the ERP. */
export const ASKERS = ['owner@acme.test', 'member@acme.test', 'editor@acme.test'] as const

export const readQuestions = (): Question[] => parse(readFileSync(join(import.meta.dir, 'questions.yaml'), 'utf8')) as Question[]

/** Two digits behind the point are what an answer shows. */
const shown = (value: number): number => { const round = Math.round((value + Number.EPSILON) * 100) / 100; return Object.is(round, -0) ? 0 : round }
export const inOrder = ({ ranked }: Pick<Question, 'ranked'>, rows: Row[]): Row[] => {
  const all = rows.map(([name, value]): Row => [name, value])
  return ranked ? all : all.sort(([a], [b]) => ((a ?? '') < (b ?? '') ? -1 : 1))
}
/** The same names in the same order, and no value further apart than half a cent: one side counts with floating numbers, and the other one with digits. */
export const isSame = (a: readonly Row[], b: readonly Row[]): boolean => a.length === b.length && a.every(([name, value], at) => name === b[at]![0] && Math.abs(value - b[at]![1]) < 0.0051)

export const regionsOf = (person: string): Region[] | null => { const found = PEOPLE.find(({ mail }) => mail === person); if (!found) throw new Error(`${person} is nobody of Lumina Lamps`); return found.regions.length === 4 ? null : [...found.regions] }
/** Who sees no region is not somebody without a limit. */
const regionsSetting = (person: string): string => { const regions = regionsOf(person); return regions === null ? '' : regions.join(',') || 'none' }
export function answersOf(company: Company, questions: readonly Question[] = readQuestions(), person: string = ASKERS[0]): Map<string, Answer> {
  const look = new Look(company, regionsOf(person))
  const closed = PEOPLE.find(({ mail }) => mail === person)!.mayNotAsk
  return new Map(questions.map((question): [string, Answer] => {
    const refused = question.sources.filter((source) => closed.includes(source))
    if (refused.length > 0) return [question.id, { refused }]
    const work = ANSWERS[question.id]
    if (!work) throw new Error(`Nobody has said in answers.ts how “${question.id}” is worked out`)
    return [question.id, { rows: inOrder(question, work(look).filter(([, value]) => Number.isFinite(value))).map(([name, value]): Row => [name, shown(value)]) }]
  }))
}

/** The same by the statement of the question, on one of the two tidy schemas. */
export async function askSql(query: (text: string) => Promise<{ rows: unknown[] }>, question: Question, { schema, statement = question.sql, person = ASKERS[0] }: { schema: string; statement?: string; person?: string }): Promise<Row[]> {
  await query(`set search_path = ${schema}; set ${REGIONS_SETTING} = '${regionsSetting(person)}'`)
  const { rows } = await query(statement) as { rows: Array<Record<string, unknown>> }
  // an average of nothing is no value, and a sum of nothing is zero
  const found = rows.flatMap((row): Row[] => { const values = Object.values(row); const value = values.at(-1); return value === null ? [] : [[values.length === 1 || values[0] === null ? null : String(values[0]), Number(value)]] })
  return inOrder(question, found)
}
