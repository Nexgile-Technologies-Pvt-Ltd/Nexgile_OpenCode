/** Who of GitHub may write to a repository, and when that has to be asked before a pull request is read for somebody. */
import type { PullRequestData } from './pull-request-job.ts'

/** Whether GitHub's permission answer lets the person write: `admin` or `write` (`maintain` reads as `write`). */
export const mayWrite = (answer: unknown): boolean => {
  const a = (answer ?? {}) as { permission?: unknown; role_name?: unknown }
  return a.permission === 'admin' || a.permission === 'write' || a.role_name === 'maintain'
}

/**
 * Whether somebody may have opened it who can only read there: on a public repository GitHub takes a pull request between two branches that are there without the
 * right to write, and without a fork, at least from every member of the organisation that owns it
 * (https://docs.github.com/en/pull-requests/how-tos/create-pull-requests/creating-a-pull-request). Its words are theirs, and whoever reads it costs us money, as with a
 * fork. So it counts as one unless its author may write there. A program has the access that the owner gave it. `isKnownPrivate` counts where the answer does not say it.
 */
export const mayBeOfStranger = <T extends Pick<PullRequestData, 'author' | 'authorIsProgram' | 'fork' | 'private'>>(pr: T, isKnownPrivate: boolean): pr is T & { author: string } =>
  !pr.fork && !(pr.private ?? isKnownPrivate) && typeof pr.author === 'string' && pr.authorIsProgram === false
