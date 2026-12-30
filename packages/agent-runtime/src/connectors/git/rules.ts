/**
 * What may be pushed (TOL-5). This is the border: it is asked with every push and every pull request, right before something leaves, with the settings
 * that the connection has then. The workbench asks the same before anybody is asked for a yes, so that a person never says yes to something that cannot go.
 */
import type { ContentShape } from '../../contracts/index.ts'
import { branchProblem, fitting, isRepositoryOf } from '../../git/index.ts'
import { type GitSettings, NAME_OF_SERVER, USUAL_AUTHOR_EMAIL, USUAL_BRANCHES, USUALLY_NEVER, USUALLY_NOT_IN_CODE } from './settings.ts'

type Rules = Readonly<Pick<GitSettings, 'server' | 'repositories' | 'branches' | 'author_email'>> & { readonly never?: readonly string[] | undefined; readonly hide?: readonly ContentShape[] | undefined }

/** What the Runtime has seen itself in the commits that are new, object by object. */
export interface SeenChange {
  /** Every file that one of the commits changes, also one that a later commit changes back: the history keeps it. */
  files: readonly string[]
  /** The addresses of all authors and of those who made the commits. */
  authors: readonly string[]
  /** What was found in the lines that are new, in names and in messages, with the first place of each. */
  holds: ReadonlyArray<{ shape: ContentShape; place: string }>
}

export interface Refusal {
  code: string
  message: string
}
const no = (code: string, message: string): Refusal => ({ code, message })

export function whyNotRepository({ repositories, server }: Rules, repository: string): Refusal | null {
  if (isRepositoryOf(repository, repositories)) return null
  return no('repository_not_allowed', `Agents do not work in the repository "${repository}". The settings of the connection allow ${named(repositories)}${server === 'other' ? '' : ` on ${NAME_OF_SERVER[server]}`}.`)
}

/** `main`: the branch with which the repository begins. Null: nobody knows it. */
export function whyNotBranch({ branches = USUAL_BRANCHES }: Rules, branch: string, main: string | null): Refusal | null {
  const problem = branchProblem(branch)
  if (problem !== null) return no('branch_not_allowed', problem)
  if (branch === main) return no('branch_not_allowed', `"${branch}" is the main branch of the repository. Nothing is pushed to it: open a pull request from a branch that begins with "${branches}".`)
  if (!branch.startsWith(branches)) return no('branch_not_allowed', `Agents push only to branches that begin with "${branches}", and this one is called "${branch}".`)
  return null
}

const WORDS: Partial<Record<ContentShape, string>> = { secret: 'a key or a password', card: 'the number of a card', iban: 'a bank account', us_ssn: 'a number of the US social security' }

export function whyNotChange({ never = USUALLY_NEVER, hide = USUALLY_NOT_IN_CODE, author_email = USUAL_AUTHOR_EMAIL }: Rules, { files, authors, holds }: SeenChange): Refusal | null {
  for (const file of files) {
    const pattern = fitting(never, file)
    if (pattern !== null) return no('file_not_allowed', `The commits change "${file}", and the settings of the connection keep agents away from "${pattern}". Take the change out of every commit, not only out of the last one.`)
  }
  const other = authors.find((one) => one !== author_email)
  if (other !== undefined) return no('author_not_allowed', `One of the commits is by "${other}". Only commits that the agent has made itself go out. Make it again with the tool "commit".`)
  const found = holds.find(({ shape }) => hide.includes(shape))
  if (found) return no('holds_secret', `${upper(WORDS[found.shape] ?? `a text of the kind "${found.shape}"`)} stands in ${found.place}. A repository keeps for good what was once in it. Take it out of every commit, not only out of the last one.`)
  return null
}

const upper = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1)
const named = (all: readonly string[]): string => `${all.slice(0, 5).map((one) => `"${one}"`).join(', ')}${all.length > 5 ? ` and ${all.length - 5} more` : ''}`
