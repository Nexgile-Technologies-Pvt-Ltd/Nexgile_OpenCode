/** How a step fails: with a code for a program and a sentence for a person, also after the engine has kept it as text. */
import type { ExprCode } from '@nexgile/agent-spec/expr'
import { type Problem, type StandsFor, StepFailed } from '../contracts/index.ts'

/**
 * The work of a step has failed, and the message says why. It holds no secret and no value of the run. `again`: another attempt may go
 * better, and nothing was changed outside; the retry of the step decides whether there is one.
 */
export class StepProblem extends Error {
  override readonly name = 'StepProblem'
  constructor(
    readonly code: string,
    readonly says: string,
    readonly again = false,
  ) {
    // The engine keeps the message of an error and nothing else, so the code stands in it
    super(`[${code}] ${says}`)
  }
}

/**
 * The release cannot be run as it is. Its check finds that before it is installed; the Runtime does not rely on it. `mends`: what brings a run
 * on that began with it. Another `version` of the Runtime can read it, or somebody installs the files of the `release` again. Null: nothing does.
 */
export class CannotRun extends Error {
  override readonly name = 'CannotRun'
  constructor(
    message: string,
    readonly mends: StandsFor | null = 'version',
  ) {
    super(message)
  }
}

/** The release is whole, and this version of the Runtime cannot read it: somebody went back to an older one, or both work side by side. */
export class OnlyAnotherVersion extends CannotRun {}

/** Where a value does not fit its schema, as the end of a sentence. */
export const placeOf = ({ path, message }: { path: ReadonlyArray<string | number>; message: string }): string => `${path.length === 0 ? '' : `, at "${path.join('.')}"`}. ${message}`

/** An expression of the file that gives nothing with the values of this run. */
export const notReadable = (path: ReadonlyArray<string | number>, { code, message }: { code?: ExprCode; message: string }): StepProblem => new StepProblem(code === 'value_too_large' ? code : 'expression', `${path.join('.')}: ${message}`)

const CODED = /^\[([a-z][a-z0-9_.-]{0,99})\] ([\s\S]+)$/i

/** What the record and the pages say about a step that failed in the engine. */
export function problemOf({ code, reason }: StepFailed): Problem {
  if (code === 'timeout') return { code: 'timeout', message: 'It took too long.' }
  const coded = CODED.exec(reason)
  if (coded) return { code: coded[1]!, message: coded[2]! }
  // An error of our own code or of the database. Its words may hold anything, so only the operator reads them, at the engine
  return { code: 'internal', message: 'Something went wrong in the Runtime itself. An operator finds the reason at the failed runs.' }
}
