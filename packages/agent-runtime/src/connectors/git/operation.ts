/** What the package says about a call to a Git server, and the values that its input has for it (docs/agents/repositories.md). */
import { GIT_INPUT, type GitAction, GitActionCallSchema, type GitRead, GitReadCallSchema } from '@nexgile/agent-spec/schema'
import type { JsonObject } from '../../contracts/index.ts'
import { branchProblem, GIT_ID } from '../../git/index.ts'
import { CallFailure } from '../failure.ts'

export interface GitReading { git: GitRead; limit: number }
export interface GitDoing { git: GitAction; isNewBranch: boolean }

export function gitReadOf(operation: JsonObject): GitReading {
  const result = GitReadCallSchema.safeParse(operation)
  if (!result.success) throw new TypeError(`The operation is no read of a Git server: ${result.error.issues[0]!.message}`)
  return { git: result.data.git, limit: result.data.limit ?? 1 }
}
/** With the call, the gateway says how the key of the action is sent, and a Git server takes none. */
export function gitActionOf({ key_sent_as: _none, ...call }: JsonObject): GitDoing {
  const result = GitActionCallSchema.safeParse(call)
  if (!result.success) throw new TypeError(`The operation is no action at a Git server: ${result.error.issues[0]!.message}`)
  return { git: result.data.git, isNewBranch: result.data.new_branch === true }
}

/** The values of the input by their names. Nothing else of the input goes anywhere. */
export class GitInput {
  constructor(
    private readonly git: GitRead | GitAction,
    private readonly input: JsonObject,
  ) {
    for (const name of Object.keys(GIT_INPUT[git].needed)) if (this.may(name) === null) throw bad(`"${git}" needs the field "${name}" in its input.`)
  }

  /** Null: it is not there, or empty. */
  may(name: string): string | null {
    const value = this.input[name]
    if (value === undefined || value === null || value === '') return null
    if (typeof value !== 'string') throw bad(`"${name}" has to be a text.`)
    return value
  }
  must(name: string): string {
    const value = this.may(name)
    if (value === null) throw bad(`"${this.git}" needs the field "${name}" in its input.`)
    return value
  }
  branch(name: string): string {
    const value = this.must(name)
    const problem = branchProblem(value)
    if (problem !== null) throw bad(problem)
    return value
  }
  mayBranch = (name: string): string | null => (this.may(name) === null ? null : this.branch(name))
  /** The whole name: with a short one, another commit could be meant tomorrow. */
  commit(name = 'commit'): string {
    const value = this.must(name).toLowerCase()
    if (!GIT_ID.test(value)) throw bad(`"${name}" is no commit. It has 40 signs from 0 to 9 and a to f.`)
    return value
  }
  /** `214`, `#214`, `!214`, or the address of its page on this server. */
  number(name: string, site: string): string {
    const value = this.must(name).trim()
    const plain = /^[#!]?(\d{1,18})$/.exec(value)?.[1]
    if (plain) return plain
    const inside = value.startsWith(`${site}/`) ? /\/(?:issues|pull|pulls|pull-requests|pullrequest|merge_requests|work_items|_workitems\/edit)\/(\d{1,18})(?:[/?#].*)?$/.exec(value)?.[1] : undefined
    if (inside === undefined) throw bad(`"${name}" is neither a number, such as "214", nor the address of a page on ${site}.`)
    return inside
  }
}
const bad = (message: string): CallFailure => new CallFailure('refused', 'bad_input', message)
