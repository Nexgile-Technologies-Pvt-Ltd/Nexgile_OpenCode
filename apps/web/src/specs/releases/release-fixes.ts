/**
 * RPO-14: what the section of the fixes on release branches works out: whether it is shown, the words of an answer and of
 * what closed a fix, and the words for what an action was refused for (`specs.releaseFixes.*`).
 */
import type { ReleaseFix, ReleaseFixAnswer, ReleaseFixes, ReleaseFixOutcome } from '@nexgile/platform-client'
import { codeOf } from '../../shell/errors'
import { specsProblem, type SpecsProblem } from '../specs-errors'

/** What the list says about one file of a fix. */
export const FILE_KEYS: Readonly<Record<ReleaseFixAnswer, string>> = {
  there: 'specs.releaseFixes.file.there',
  missing: 'specs.releaseFixes.file.missing',
  unclear: 'specs.releaseFixes.file.unclear',
}

export const ANSWER_KEYS: Readonly<Record<ReleaseFix['answer'], string>> = {
  missing: 'specs.releaseFixes.missing',
  unclear: 'specs.releaseFixes.unclear',
}

export const OUTCOME_KEYS: Readonly<Record<ReleaseFixOutcome, string>> = {
  on_main: 'specs.releaseFixes.closed.onMain',
  taken_back: 'specs.releaseFixes.closed.takenBack',
  not_needed: 'specs.releaseFixes.closed.notNeeded',
}

/** A project whose releases name no branch, and that has no fixes, has nothing to read here. */
export function showsReleaseFixes(view: ReleaseFixes): boolean {
  return view.state === 'ready' && (view.watched || view.branches.length > 0 || view.open.length + view.closed.length > 0)
}

export const shortCommit = (sha: string): string => sha.slice(0, 7)

/** Why an action on a fix failed. `gone`: the list shown is out of date, so it is read again. */
export function releaseFixProblem(error: unknown): SpecsProblem {
  if (codeOf(error) === 'conflict') return { key: 'specs.releaseFixes.errors.conflict', gone: true }
  const problem = specsProblem(error)
  return problem.gone ? { ...problem, key: 'specs.releaseFixes.errors.gone' } : problem
}
