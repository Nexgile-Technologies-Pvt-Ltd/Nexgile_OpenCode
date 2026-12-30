/** What the makers of cases share. */
import type { ExprValues } from '../expr/index.ts'
import type { PackageTest } from '../schema/tests.ts'
import type { Json } from '../schema/values.ts'

export type JsonFields = { [name: string]: Json }

/** A case before it has its id and its mark: everything of the test that depends on the rule or the action. */
export interface Draft {
  /** What makes this case the same one next time, although the day or the result is another. */
  same: Json
  title: string
  /** Left out when nothing is to be said beside the title. */
  description?: string
  at: string
  input: JsonFields
  person?: PackageTest['person']
  start?: PackageTest['start']
  answers?: PackageTest['answers']
  expect: PackageTest['expect']
}

export interface Drafts {
  cases: Draft[]
  /** What is not tested here, and why; and what looks wrong in the rule itself. */
  notes: string[]
}

export interface MakeOptions {
  /** The most cases for one rule or action. */
  most: number
}

/** For whom the made cases work, where the rule or the action says something of the person. Nobody of this name is anywhere. */
export const MADE_PERSON = { account: 'somebody', name: 'Somebody in a test', email: 'somebody@example.test' } as const satisfies NonNullable<PackageTest['person']>

/** The run in which a case is decided. */
export const runAt = (at: string): NonNullable<ExprValues['run']> => ({ id: 'made', caseId: 'made', startedAt: at, timeZone: 'UTC', person: { id: MADE_PERSON.account, name: MADE_PERSON.name, email: MADE_PERSON.email } })
