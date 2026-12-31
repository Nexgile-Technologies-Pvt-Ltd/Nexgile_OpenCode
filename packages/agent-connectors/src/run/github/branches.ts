/**
 * Branches, commits and tags.
 *
 * - Branches: https://docs.github.com/en/rest/branches/branches, and as names of commits: https://docs.github.com/en/rest/git/refs
 * - Commits: https://docs.github.com/en/rest/commits/commits
 * - Who has made a branch: https://docs.github.com/en/rest/repos/repos#list-repository-activities
 *
 * A branch is only the name of a commit. So whoever deletes one gets the number of its last commit, and with it somebody can make it again.
 */
import { BadInput, KeptClosed } from '../../calls/fill.ts'
import { isObject, type JsonObject } from '../../json.ts'
import { inAnswer, isText } from '../common.ts'
import type { AppFunction } from '../index.ts'
import { type Asks, isSamePerson, list, loginOf, MOST_PAGES, nameOf, nodesIn, PAGE, pagesOf, personFor, type Repo, REPO_PATH, repoOf, since, wordOf } from './common.ts'
import { wayTo } from './files.ts'
import { mayWriteTo, notMain, ownBranch } from './guard.ts'
import { branchLink, canBeChanged, COMMIT_BEHIND, commitBehind, placeOf, stillAt } from './place.ts'
import { CHANGES } from './pulls.ts'

const REF_PATH = `${REPO_PATH}/git/refs/heads/{branch}`

// ── Branches ─────────────────────────────────────────────────────────────────

const listBranches: AppFunction = async ({ input, ask, limit, settings, note }) => {
  const words = isText(input.words) ? input.words.toLowerCase().split(/\s+/).filter((one) => one !== '') : []
  const { place } = await placeOf({ ask, note }, repoOf(input.repo))
  const all = await pagesOf((page) => ask({ method: 'GET', path: `${REPO_PATH}/branches`, query: { per_page: PAGE, page } }, { ...place.repo }), {
    most: limit + 1, isWanted: ({ name }) => isText(name) && words.every((word) => name.toLowerCase().includes(word)), onCut: () => note(`Only the first ${MOST_PAGES * PAGE} branches were read.`),
  })
  return {
    branches: all.slice(0, limit + 1).map(({ name, commit, protected: isProtected }) => ({
      branch: name!, commit: (commit as JsonObject).sha!, isMain: name === place.main, isProtected: isProtected === true, mayWrite: !place.isArchived && mayWriteTo(settings, name as string, place.main), link: branchLink(place, name as string),
    })),
  }
}

const makeBranch: AppFunction = async ({ input, ask, settings, note, writeDown }) => {
  const branch = ownBranch(settings, input.branch)
  const from = isText(input.from) ? input.from : 'HEAD'
  const { place, found } = await placeOf({ ask, note }, repoOf(input.repo), { fields: `ref(qualifiedName: $ref) { target { oid } } from: object(expression: $from) { ${COMMIT_BEHIND} }`, takes: '$ref: String!, $from: String!', values: { ref: `refs/heads/${branch}`, from } })
  notMain(settings, branch, place.main)
  canBeChanged(place)
  if (isObject(found.ref)) throw new BadInput(`"${nameOf(place.repo)}" has a branch "${branch}" already. Its last commit is ${inAnswer((found.ref.target as JsonObject).oid, 'the last commit of the branch')}. Take another name, or work on in this one.`)
  const commit = commitBehind(found.from)
  if (commit === null) throw new BadInput(place.main === null ? `${nameOf(place.repo)} is empty: nobody has written anything there yet, so there is no commit from which a branch could begin.` : `${nameOf(place.repo)} has no branch, tag or commit "${from}" from which a branch could begin.`)
  await writeDown({ commit })
  await ask({ method: 'POST', path: `${REPO_PATH}/git/refs`, body: { ref: '${input.ref}', sha: '${input.sha}' } }, { ...place.repo, ref: `refs/heads/${branch}`, sha: commit })
  return { repo: nameOf(place.repo), branch, commit, link: branchLink(place, branch) }
}
/** The number of the last commit. Null: there is no such branch. */
async function lastOf({ ask }: Asks, repo: Repo, branch: string): Promise<string | null> {
  const { status, value } = await ask({ method: 'GET', path: `${REPO_PATH}/git/ref/heads/{branch}` }, { ...repo, branch }, { takes: [404] })
  return status === 404 ? null : inAnswer(((value as JsonObject).object as JsonObject).sha, 'the last commit of the branch') as string
}
const madeBranch: AppFunction = async ({ input, ask, settings, known }) => {
  if (!isText(known?.commit)) return { found: [] }
  const branch = ownBranch(settings, input.branch)
  const { place } = await placeOf({ ask }, repoOf(input.repo))
  return { found: (await lastOf({ ask }, place.repo, branch)) === known.commit ? [{ repo: nameOf(place.repo), branch, commit: known.commit, link: branchLink(place, branch) }] : [] }
}

/** Who has made it, when GitHub still knows it. */
async function makerOf({ ask }: Asks, repo: Repo, branch: string): Promise<string | null> {
  const { status, value } = await ask({ method: 'GET', path: `${REPO_PATH}/activity`, query: { ref: '${input.branch}', activity_type: 'branch_creation', per_page: 1 } }, { ...repo, branch: `refs/heads/${branch}` }, { takes: [404] })
  return status === 404 ? null : loginOf(list<JsonObject>(value)[0]?.actor)
}
const deleteBranch: AppFunction = async ({ input, ask, settings, note, writeDown }) => {
  const branch = ownBranch(settings, input.branch)
  const { place, found } = await placeOf({ ask, note }, repoOf(input.repo), {
    fields: 'ref(qualifiedName: $ref) { target { oid } associatedPullRequests(states: [OPEN], first: 5) { nodes { number } } } pullRequests(states: [OPEN], baseRefName: $branch, first: 5) { nodes { number } }',
    takes: '$ref: String!, $branch: String!', values: { ref: `refs/heads/${branch}`, branch },
  })
  notMain(settings, branch, place.main)
  canBeChanged(place)
  if (!isObject(found.ref)) throw new BadInput(`"${nameOf(place.repo)}" has no branch "${branch}".`)
  const commit = inAnswer((found.ref.target as JsonObject).oid, 'the last commit of the branch') as string
  stillAt(branch, commit, input.lastCommit)
  const needs = [...nodesIn(found.ref.associatedPullRequests), ...nodesIn(found.pullRequests)].map(({ number }) => `#${String(number)}`)
  if (needs.length > 0) throw new BadInput(`Pull request ${needs.join(', ')} is open and needs the branch "${branch}". Close it first.`)
  const maker = await makerOf({ ask }, place.repo, branch)
  if (maker !== null && !isSamePerson(maker, place.me)) throw new KeptClosed(`"${maker}" has made the branch "${branch}", and not the account of this connection. An agent deletes only its own ones.`)
  await writeDown({ commit })
  await ask({ method: 'DELETE', path: REF_PATH }, { ...place.repo, branch })
  return { from: commit }
}
const goneBranch: AppFunction = async ({ input, ask, known }) => {
  if (!isText(known?.commit)) return { found: [] }
  return { found: (await lastOf({ ask }, repoOf(input.repo), String(input.branch))) === null ? [{ from: known.commit }] : [] }
}

const listTags: AppFunction = async ({ input, ask, limit }) => {
  const repo = repoOf(input.repo)
  const words = isText(input.words) ? input.words.toLowerCase() : ''
  const all = await pagesOf((page) => ask({ method: 'GET', path: `${REPO_PATH}/tags`, query: { per_page: PAGE, page } }, { ...repo }), { most: limit + 1, isWanted: ({ name }) => isText(name) && name.toLowerCase().includes(words) })
  return { tags: all.slice(0, limit + 1).map(({ name, commit }) => ({ tag: name!, commit: (commit as JsonObject).sha! })) }
}

// ── Commits ──────────────────────────────────────────────────────────────────

/** `author` is an account at GitHub, when the mail address of the commit belongs to one. Else the name in the commit is all that there is. */
export const commitFrom = ({ sha, html_url, commit, author }: JsonObject): JsonObject => {
  const { message, author: writer, committer } = commit as JsonObject
  return { commit: sha!, message: message!, by: loginOf(author) ?? wordOf(writer), at: (committer as JsonObject | null)?.date ?? (writer as JsonObject).date!, link: html_url! }
}
const listCommits: AppFunction = async ({ input, ask, limit }) => {
  const { branch, path, author, from, until } = input
  const query = {
    ...(isText(branch) && { sha: '${input.branch}' }), ...(isText(path) && { path: '${input.path}' }), ...(isText(author) && { author: personFor(author, 'author') }), ...(isText(from) && { since: since(from, 'from') }), ...(isText(until) && { until: since(until, 'until') }),
  }
  const all = await pagesOf((page) => ask({ method: 'GET', path: `${REPO_PATH}/commits`, query: { ...query, per_page: PAGE, page } }, { ...repoOf(input.repo), branch: branch ?? null, path: isText(path) ? wayTo(path).way : null }), { most: limit + 1 })
  return { commits: all.slice(0, limit + 1).map(commitFrom) }
}

/** "3000 files" is the most that GitHub gives for one commit, and 300 for two that are compared. */
const MOST_FILES = 3_000
const changedFrom = (one: JsonObject): JsonObject => ({ path: one.filename!, was: one.previous_filename ?? null, change: CHANGES[String(one.status)] ?? 'changed', added: one.additions!, removed: one.deletions!, lines: one.patch ?? null })
const readCommit: AppFunction = async ({ input, ask, note }) => {
  const values = { ...repoOf(input.repo), commit: input.commit! }
  let first: JsonObject | null = null
  const files = await pagesOf(async (page) => {
    const answer = await ask({ method: 'GET', path: `${REPO_PATH}/commits/{commit}`, query: { per_page: PAGE, page } }, values)
    first ??= answer.value as JsonObject
    return answer
  }, { most: MOST_FILES }, (value) => (value as JsonObject).files ?? [])
  if (files.length >= MOST_FILES) note(`GitHub gives the first ${MOST_FILES} files of a commit.`)
  const { stats, parents } = first! as JsonObject
  return { ...commitFrom(first!), before: list<JsonObject>(parents).map(({ sha }) => sha!), added: (stats as JsonObject).additions!, removed: (stats as JsonObject).deletions!, files: files.map(changedFrom) }
}

const compare: AppFunction = async ({ input, ask, note }) => {
  const [from, to] = [String(input.from), String(input.to)]
  // with "...", the changes of "to" since both were the same: what a pull request shows
  const answer = await ask({ method: 'GET', path: `${REPO_PATH}/compare/{between}`, query: { per_page: PAGE } }, { ...repoOf(input.repo), between: `${from}...${to}` })
  const one = answer.value as JsonObject
  const [commits, files] = [list<JsonObject>(one.commits), list<JsonObject>(one.files)]
  if (commits.length < Number(one.total_commits)) note(`There are ${String(one.total_commits)} commits, and only the first ${commits.length} stand here.`)
  if (files.length >= 300) note('GitHub gives the first 300 files that differ.')
  return { ahead: one.ahead_by!, behind: one.behind_by!, isSame: one.status === 'identical', common: (one.merge_base_commit as JsonObject).sha!, commits: commits.map(commitFrom), files: files.map(changedFrom), link: one.html_url! }
}

export const BRANCHES: Readonly<Record<string, AppFunction>> = {
  'list-branches': listBranches, 'make-branch': makeBranch, 'made-branch': madeBranch, 'delete-branch': deleteBranch, 'gone-branch': goneBranch, 'list-tags': listTags,
  'list-commits': listCommits, 'read-commit': readCommit, compare,
}
