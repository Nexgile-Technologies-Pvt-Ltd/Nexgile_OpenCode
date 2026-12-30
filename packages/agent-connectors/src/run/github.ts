/**
 * GitHub: issues, the files, branches and commits of a repository, pull requests, and how a change of ours is found again.
 *
 * - Issues: https://docs.github.com/en/rest/issues/issues
 * - The search: https://docs.github.com/en/search-github/searching-on-github/searching-issues-and-pull-requests
 * - Files: https://docs.github.com/en/rest/repos/contents
 * - Pull requests and their reviews: https://docs.github.com/en/rest/pulls
 * - Discussions and projects: https://docs.github.com/en/graphql/guides/using-the-graphql-api-for-discussions
 * - Releases: https://docs.github.com/en/rest/releases, and workflows: https://docs.github.com/en/rest/actions
 * - What a repository lets somebody choose, and what was changed: https://docs.github.com/en/graphql/reference
 *
 * GitHub knows no key against repeats and takes no version of an issue. A text of ours is found by who wrote it, when, and what it says. Whoever has
 * no role to set labels, people, a milestone or a type gets no refusal: GitHub leaves them out and says yes. So the role is read before, and what
 * was left out all the same is told.
 *
 * Nothing here merges, approves or changes rights, on purpose (docs/agents/work-systems.md#github).
 */
import { type ChoicesOf, withinOne } from './choices.ts'
import type { AppFunction, FieldReader } from './index.ts'
import { FILES } from './github/files.ts'
import { BRANCHES } from './github/branches.ts'
import { CARE } from './github/care.ts'
import { COMMITS } from './github/commit.ts'
import { categoriesOf, DISCUSSIONS } from './github/discussions.ts'
import { CHOICES as OF_ISSUES, FIELDS as FIELDS_OF_ISSUES, ISSUES } from './github/issues.ts'
import { PROJECTS } from './github/projects.ts'
import { PULL_CHANGES } from './github/pull-changes.ts'
import { PULLS } from './github/pulls.ts'
import { RELEASE_ACTIONS, RELEASE_SHOWS } from './github/releases.ts'
import { REPOSITORIES } from './github/repositories.ts'
import { REVIEWS } from './github/reviews.ts'
import { RUNS, workflowsOf } from './github/runs.ts'
import { SEARCH } from './github/search.ts'
import { there } from './github/server.ts'
import { STARTS } from './github/starts.ts'
import type { Show } from './shown.ts'

/** Each of them asks the GitHub that the settings name: github.com, or a server of the company. */
const eachThere = <Parts extends Parameters<typeof there>[0], Answer>(all: Readonly<Record<string, (parts: Parts) => Answer>>): Record<string, (parts: Parts) => Answer> =>
  Object.fromEntries(Object.entries(all).map(([name, run]) => [name, (parts: Parts) => run(there(parts))]))

export const FIELDS: FieldReader = { of: (kind, parts) => FIELDS_OF_ISSUES.of(kind, there(parts)) }
export const CHOICES: ChoicesOf = eachThere({ ...OF_ISSUES, workflow: (parts) => workflowsOf(parts, withinOne(parts, 'repo')), category: categoriesOf })
export const RUN: Readonly<Record<string, AppFunction>> = eachThere({ ...ISSUES, ...FILES, ...BRANCHES, ...COMMITS, ...PULLS, ...PULL_CHANGES, ...REVIEWS, ...RELEASE_ACTIONS, ...RUNS, ...REPOSITORIES, ...CARE, ...SEARCH, ...DISCUSSIONS, ...PROJECTS, ...STARTS })
export const SHOW: Readonly<Record<string, Show>> = eachThere(RELEASE_SHOWS)
