/**
 * Calls to a server of Git repositories (`kind: git`, TOL-5, docs/agents/repositories.md). What each of them needs has fixed names in the input: on a
 * workbench the Runtime fills in the branch, the commit and what has changed, and the agent writes only the title and the text.
 */
import { z } from 'zod'
import { PACKAGE_LIMITS } from './limits.ts'

export const GIT_READS = ['pull_requests', 'branch', 'comments', 'checks', 'issue'] as const
export type GitRead = (typeof GIT_READS)[number]
export const GIT_ACTIONS = ['push', 'open_pull_request', 'answer_review'] as const
export type GitAction = (typeof GIT_ACTIONS)[number]
/** These give a list. */
const LISTS: readonly GitRead[] = ['pull_requests', 'comments', 'checks']

export const GitReadCallSchema = z
  .strictObject({
    git: z.enum(GIT_READS, { error: 'Write "pull_requests", "branch", "comments", "checks" or "issue".' }).describe('What is read of a repository: "pull_requests" that are open for a branch, one "branch" with its last commit, the "comments" of a pull request, the "checks" of a commit, or an "issue".'),
    limit: z.int().min(1).max(PACKAGE_LIMITS.readRows).describe('The most entries, for one that gives a list.').optional(),
  })
  .superRefine(({ git, limit }, ctx) => {
    if (limit !== undefined && !LISTS.includes(git)) ctx.addIssue({ code: 'custom', message: `"${git}" gives one thing. Take "limit" out.`, path: ['limit'] })
    if (limit === undefined && LISTS.includes(git)) ctx.addIssue({ code: 'custom', message: 'Say how many entries there are at most: "limit".', path: ['limit'] })
  })
export const GitActionCallSchema = z
  .strictObject({
    git: z.enum(GIT_ACTIONS, { error: 'Write "push", "open_pull_request" or "answer_review".' }).describe('What is done in a repository: "open_pull_request" pushes the branch of the agent and opens a pull request for it, "push" sends more commits to one that is open, "answer_review" writes a comment there. Nothing merges, and nothing is pushed with force.'),
    new_branch: z.literal(true).describe('Only for "push": also a branch for which no pull request is open. For a server without pull requests. Without it, such a push is refused.').optional(),
  })
  .superRefine(({ git, new_branch }, ctx) => {
    if (new_branch && git !== 'push') ctx.addIssue({ code: 'custom', message: 'This is only for "push": a pull request always has a branch of its own. Take it out.', path: ['new_branch'] })
  })
export type GitReadCall = z.infer<typeof GitReadCallSchema>
export type GitActionCall = z.infer<typeof GitActionCallSchema>
export type GitCall = GitReadCall | GitActionCall
export const isGitCall = <Call extends object>(call: Call): call is Extract<Call, GitCall> => 'git' in call

type Kind = 'string' | 'integer'
interface FieldsOfCall { needed: Readonly<Record<string, Kind>>; possible: Readonly<Record<string, Kind>> }
/** How much a change is, for a rule about the approval or a limit: "${input.files} > 20". */
const SIZE = { commits: 'integer', files: 'integer', added: 'integer', removed: 'integer' } as const
/** The fields that the input of each call has to have, and those that it can have. No other one goes to the server. */
export const GIT_INPUT: Readonly<Record<GitRead | GitAction, FieldsOfCall>> = {
  pull_requests: { needed: { repository: 'string' }, possible: { branch: 'string' } },
  branch: { needed: { repository: 'string', branch: 'string' }, possible: { commit: 'string' } },
  comments: { needed: { repository: 'string', pull_request: 'string' }, possible: {} },
  checks: { needed: { repository: 'string', commit: 'string' }, possible: { pull_request: 'string', branch: 'string' } },
  issue: { needed: { repository: 'string', issue: 'string' }, possible: {} },
  push: { needed: { repository: 'string', branch: 'string', commit: 'string' }, possible: SIZE },
  open_pull_request: { needed: { repository: 'string', branch: 'string', into: 'string', commit: 'string', title: 'string', text: 'string' }, possible: SIZE },
  answer_review: { needed: { repository: 'string', pull_request: 'string', text: 'string' }, possible: { comment: 'string' } },
}
/** Of an action, those that the agent writes. The others the Runtime fills in. */
export const GIT_WRITTEN_BY_AGENT: Readonly<Record<GitAction, readonly string[]>> = { push: [], open_pull_request: ['title', 'text'], answer_review: ['text', 'comment'] }

type Given = Readonly<Record<string, Kind | 'boolean' | 'time'>>
/** What each call gives. Of a list, each entry. */
export const GIT_OUTPUT: Readonly<Record<GitRead | GitAction, Given>> = {
  pull_requests: { number: 'string', title: 'string', state: 'string', address: 'string', branch: 'string', into: 'string', commit: 'string', is_draft: 'boolean', has_conflict: 'boolean' },
  // `commit` is empty when the branch is not there. `has_commit`: the commit of the input is a part of it
  branch: { name: 'string', is_there: 'boolean', commit: 'string', has_commit: 'boolean' },
  comments: { id: 'string', author: 'string', text: 'string', file: 'string', line: 'integer', at: 'time', is_done: 'boolean' },
  checks: { name: 'string', state: 'string', address: 'string', words: 'string' },
  issue: { number: 'string', title: 'string', text: 'string', state: 'string', address: 'string' },
  push: { commit: 'string', branch: 'string', is_new: 'boolean' },
  open_pull_request: { number: 'string', address: 'string', commit: 'string', is_new: 'boolean' },
  answer_review: { id: 'string', address: 'string' },
}
export const givesGitList = (git: GitRead | GitAction): boolean => (LISTS as readonly string[]).includes(git)
