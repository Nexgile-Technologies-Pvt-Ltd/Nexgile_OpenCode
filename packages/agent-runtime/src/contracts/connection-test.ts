/**
 * The test of a connection, whatever its kind (CNX-1, #2009). Each question has a line of its own, so that whoever repairs a connection knows where to
 * look: the network, the certificate, the account, or its rights. The page of the Console and the command `try-read` ask the same ones.
 */

/** `reached`: the system answers. `no_write`: a database refused to make a table, and its account has no right to change anything. */
export const TEST_QUESTIONS = ['reached', 'certificate', 'sign_in', 'can_read', 'no_write'] as const
export type TestQuestion = (typeof TEST_QUESTIONS)[number]

export interface TestStep {
  question: TestQuestion
  /** `not_tested`: a step before it failed, it does not apply, or nobody can know the answer. */
  state: 'yes' | 'no' | 'not_tested'
  /** The code of the failure, as a read would have it. Also of what was not tested, when somebody can do something about it. */
  code?: string
  message: string
  /** After so many milliseconds the system answered. */
  ms?: number
  /** So many tables, tools, functions or sites can be read. */
  count?: number
}

/** What a step says, without its question. */
export type Said = Omit<TestStep, 'question'>

/** While two secrets go on beside each other, and the system did not take the new one: how the one before does. */
export interface OldOne {
  works: boolean
  /** When it ends. Null: nobody knows. */
  until: Date | null
}

export interface ConnectionTest {
  /** The system answers, and no question has the wrong answer. Only then a page keeps a new database. */
  ok: boolean
  /** For example `Oracle 19.24`, or null when nobody got so far, or the system does not say it. */
  version: string | null
  steps: TestStep[]
  warnings: string[]
  /** Why it is not `ok`: what the first question with the wrong answer says, or, without steps, why nothing was asked. */
  code?: string
  message?: string
  old?: OldOne
}

export interface TestAsked {
  areaId: string
  connection: string
  /** Where each person signs in with an account of their own: whose account is tried. */
  forPerson: string | null
  /** Nobody has asked for this test: the Runtime looks whether a connection is repaired. Then no database is asked to make a table. */
  byItself?: true
  signal?: AbortSignal
}

const NOT_TESTED: Record<TestQuestion, string> = {
  reached: 'Does the server answer? Not tested yet.',
  certificate: 'Is the certificate right? Not tested yet.',
  sign_in: 'Does the server take the account? Not tested yet.',
  can_read: 'Can it read? Not tested yet.',
  no_write: 'Can it only read? Not tested yet.',
}

/** The lines of one test, while it runs. What nobody has answered at its end was not tested. */
export class TestSheet {
  private readonly said = new Map<TestQuestion, Said>()

  set(question: TestQuestion, said: Said): void {
    this.said.set(question, said)
  }

  of(question: TestQuestion): Said | null {
    return this.said.get(question) ?? null
  }

  result({ version = null, warnings = [], old }: { version?: string | null; warnings?: string[]; old?: OldOne | null } = {}): ConnectionTest {
    const steps = TEST_QUESTIONS.map((question): TestStep => ({ question, ...(this.said.get(question) ?? { state: 'not_tested' as const, message: NOT_TESTED[question] }) }))
    const wrong = steps.find(({ state }) => state === 'no')
    return { ok: this.said.get('reached')?.state === 'yes' && !wrong, version, warnings, steps, ...(wrong && { code: wrong.code!, message: wrong.message }), ...(old && { old }) }
  }
}

/** Nothing was asked. */
export const notAsked = ({ code, message }: { code: string; message: string }): ConnectionTest => ({ ok: false, version: null, warnings: [], steps: [], code, message })

export const saidYes = (message: string, facts: Pick<Said, 'ms' | 'count'> = {}): Said => ({ state: 'yes', message, ...facts })
export const saidNo = ({ code, message }: { code: string; message: string }): Said => ({ state: 'no', code, message })
export const notTested = (message: string, code?: string): Said => ({ state: 'not_tested', message, ...(code !== undefined && { code }) })

const day = (at: Date): string => `${at.toISOString().slice(0, 16).replace('T', ' ')} UTC`

/** What the line about the sign-in says when the new secret is refused, and another one goes on beside it. */
export function withOldOne(said: Said, old: OldOne): Said {
  const until = old.until === null ? '' : ` It goes on until ${day(old.until)}.`
  return { ...said, message: `${said.message} ${old.works ? `The one before still works, so agents go on with it.${until}` : 'The one before is refused, too.'}` }
}
