/** Why a look at the home of the map ended early (USE-9). What it reached before is kept. */
import type { CompanyMapFileMistake, CompanyMapHomeProblem } from '@nexgile/platform-client'
import { PASSING as PASSING_AT_HOST, problemOfHost } from '../../../studio/git/problems.ts'
import { MISTAKES, type HomeProblem } from './store.ts'

/** Somebody has to do something, in the repository or here. */
export class Stopped extends Error {
  override readonly name = 'Stopped'
  constructor(readonly problem: Omit<HomeProblem, 'since'>) {
    super(problem.code)
  }
}
/** Another program works on it by now, or somebody chose another home. */
export class NotMine extends Error {
  override readonly name = 'NotMine'
}

export const mistakesOf = (commit: string, mistakes: readonly CompanyMapFileMistake[]): Stopped => new Stopped({ code: 'mistakes', commit, total: mistakes.length, mistakes: mistakes.slice(0, MISTAKES) })

const PASSING: ReadonlySet<string> = PASSING_AT_HOST
export const isPassing = (code: CompanyMapHomeProblem): boolean => PASSING.has(code)

/** Null: a mistake of ours, which nobody at the host can repair. `isWriting`: a commit was on its way. */
export function problemOf(error: unknown, isWriting: boolean): Omit<HomeProblem, 'since'> | null {
  if (error instanceof Stopped) return error.problem
  const facts = problemOfHost(error, isWriting)
  return facts && { code: facts.code as CompanyMapHomeProblem, ...(facts.said !== undefined && { said: facts.said }), ...(facts.retryAt && { retryAt: facts.retryAt.toISOString() }) }
}
