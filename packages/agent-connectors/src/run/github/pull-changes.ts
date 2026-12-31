/**
 * Making and changing a pull request (https://docs.github.com/en/rest/pulls/pulls).
 *
 * What is missing here is missing on purpose: nothing merges, and nothing lets GitHub merge by itself. An agent prepares, and a person decides.
 */
import { BadInput, ChangedThere, KeptClosed } from '../../calls/fill.ts'
import { isObject, type JsonObject } from '../../json.ts'
import { inAnswer, isSameText, isText, textOrNull } from '../common.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import { type Asks, changeGraph, graph, isAfter, isPull, isSamePerson, ISSUE_PATH, labelsOf, list, loginOf, nameOf, nodesIn, noteLast, numberIn, PAGE, pagesOf, type Repo, REPO_PATH, repoOf, textOf, titleOf, wordOf } from './common.ts'
import { isBranchName, noOrders, notMain, ownBranch } from './guard.ts'
import { isGiven, issueAt, leftOut, plainChange, setBy, squeezedEnd, tellLeftOut } from './issues.ts'
import { canBeChanged, placeOf } from './place.ts'
import { PULL_PATH, pullAt, refOf } from './pulls.ts'

const pullIn = (input: JsonObject) => ({ ...repoOf(input.repo), pull: numberIn(input, 'pull') })
/** The name of a branch that is only read, so it can be any one of this repository. */
function branchIn(input: JsonObject, field: 'from' | 'into'): string {
  const value = input[field]
  if (!isText(value) || !isBranchName(value)) throw new BadInput(`"${field}" has to be the name of a branch of this repository, such as "agent/new-price".`)
  return value
}

// ── Making one ───────────────────────────────────────────────────────────────

const makePull: AppFunction = async ({ input, ask, note, writeDown }) => {
  const from = branchIn(input, 'from')
  const [title, text] = [titleOf(input.title), isText(input.text) ? noOrders(textOf(input.text)) : '']
  const wanted = isText(input.into) ? branchIn(input, 'into') : null
  const { place, found } = await placeOf({ ask, note }, repoOf(input.repo), {
    fields: `from: ref(qualifiedName: $from) { target { oid } associatedPullRequests(states: [OPEN], first: 50) { nodes { number baseRefName headRepository { nameWithOwner } } } } into: ref(qualifiedName: $into) { target { oid } }`,
    takes: '$from: String!, $into: String!', values: { from: `refs/heads/${from}`, into: `refs/heads/${wanted ?? from}` },
  })
  canBeChanged(place)
  const [into, repo] = [wanted ?? place.main, nameOf(place.repo)]
  if (into === null) throw new BadInput(`"${repo}" is empty, so there is nothing that a pull request could change.`)
  if (!isObject(found.from)) throw new BadInput(`"${repo}" has no branch "${from}".`)
  if (!isObject(found.into)) throw new BadInput(`"${repo}" has no branch "${into}".`)
  if (from === into) throw new BadInput(`"from" and "into" are both "${into}". Make a branch for the change first.`)
  const open = nodesIn(found.from.associatedPullRequests).find(({ baseRefName }) => baseRefName === into)
  if (open) throw new BadInput(`Pull request #${String(open.number)} from "${from}" into "${into}" is open already. What is written into the branch goes into it by itself. To change its title or its text, change that one.`)
  await noteLast({ ask, writeDown }, `${REPO_PATH}/pulls`, place.repo, 'number')
  const { value } = await ask({ method: 'POST', path: `${REPO_PATH}/pulls`, body: { title: '${input.title}', head: '${input.from}', base: '${input.into}', body: '${input.text}', draft: '${input.draft}' } }, { ...place.repo, title, from, into, text, draft: input.draft === true })
  return madeFrom(repo, value as JsonObject)
}
const madeFrom = (repo: string, one: JsonObject): JsonObject => ({ repo, pull: one.number!, commit: refOf(one.head).sha!, link: one.html_url! })
const madePull: AppFunction = async ({ input, run, ask, known }) => {
  const { place: { repo, me } } = await placeOf({ ask }, repoOf(input.repo))
  const from = branchIn(input, 'from')
  const all = await pagesOf((page) => ask({ method: 'GET', path: `${REPO_PATH}/pulls`, query: { state: 'all', head: '${input.head}', sort: 'created', direction: 'desc', per_page: PAGE, page } }, { ...repo, head: `${repo.owner}:${from}` }), { most: 3 * PAGE })
  // GitHub keeps one open for a pair of branches, so what came after our look and is by us is ours
  return { found: all.filter(isAfter({ known, run }, 'number')).filter((one) => refOf(one.head).ref === from && (!isText(input.into) || refOf(one.base).ref === input.into) && isSamePerson(loginOf(one.user), me) && one.title === titleOf(input.title)).map((one) => madeFrom(nameOf(repo), one)) }
}

// ── Changing one ─────────────────────────────────────────────────────────────

/** A pull request is an issue too, and labels, people and the milestone stand there. */
async function asIssue({ ask }: Asks, input: JsonObject): Promise<JsonObject> {
  const one = await issueAt({ ask }, { repo: input.repo!, issue: numberIn(input, 'pull') })
  if (!isPull(one)) throw new BadInput(`${String(input.pull)} is an issue, and not a pull request. There is an action of its own for it.`)
  return one
}
const STATE = 'query ($owner: String!, $name: String!, $pull: Int!) { repository(owner: $owner, name: $name) { pullRequest(number: $pull) { id isDraft state baseRefName } } }'
const stateOf = async ({ ask }: Asks, repo: Repo, pull: number): Promise<JsonObject> => ((await graph({ ask }, STATE, { ...repo, pull })).repository as JsonObject).pullRequest as JsonObject
const CHANGING = ['title', 'text', 'addText', 'into', 'labels', 'addLabels', 'removeLabels', 'assignees', 'milestone', 'draft']

const changePull: AppFunction = async ({ input, run, ask, note }) => {
  const values = pullIn(input)
  const repo = repoOf(input.repo)
  if (!CHANGING.some((name) => isGiven(input[name]))) throw new BadInput('Say what to change: nothing here does.')
  const into = input.into === undefined ? null : branchIn(input, 'into')
  for (const field of ['text', 'addText'] as const) if (isText(input[field])) noOrders(input[field], field)
  const before = await asIssue({ ask }, input)
  if (isText(run.version) && before.updated_at !== run.version) throw new ChangedThere('Somebody has changed this pull request since it was read, or written a comment. Read it again.')
  const { body: set } = await setBy({ ask }, input, repo, before)
  const plain: JsonObject = { ...plainChange(input, before), ...(into !== null && { base: into }) }
  const now = into !== null || typeof input.draft === 'boolean' ? await stateOf({ ask }, repo, values.pull) : null
  if (now && now.state !== 'OPEN') throw new BadInput(`This pull request is ${now.state === 'MERGED' ? 'merged' : 'closed'}, so "into" and "draft" cannot be changed.`)
  if (Object.keys(plain).length > 0) await ask({ method: 'PATCH', path: PULL_PATH, body: '${input.body}' }, { ...values, body: plain })
  if (Object.keys(set).length > 0) {
    const { value } = await ask({ method: 'PATCH', path: ISSUE_PATH, body: '${input.body}' }, { ...repo, issue: values.pull, body: set })
    tellLeftOut(note, set, value as JsonObject)
  }
  if (now && typeof input.draft === 'boolean' && now.isDraft !== input.draft) {
    const name = input.draft ? 'convertPullRequestToDraft' : 'markPullRequestReadyForReview'
    await changeGraph({ ask }, `mutation ($id: ID!) { ${name}(input: { pullRequestId: $id }) { pullRequest { isDraft } } }`, { id: now.id! })
  }
  return {}
}
const changedPull: AppFunction = async ({ input, ask }) => {
  const [repo, there] = [repoOf(input.repo), await asIssue({ ask }, input)]
  const { addText, ...rest } = input
  const [{ body: set }, plain] = [await setBy({ ask }, input, repo, there), plainChange(rest, there)]
  const isThere = (plain.title === undefined || plain.title === there.title) && (plain.body === undefined || isSameText('text', String(plain.body), there.body)) && (!isText(addText) || squeezedEnd(String(there.body ?? ''), textOf(addText, 'addText')))
    && (set.labels === undefined || list<string>(set.labels).length === labelsOf(there).length) && (set.assignees === undefined || list<string>(set.assignees).length === list(there.assignees).length) && leftOut(set, there).length === 0
  if (!isThere) return { found: [] }
  if (input.into === undefined && typeof input.draft !== 'boolean') return { found: [{}] }
  const now = await stateOf({ ask }, repo, numberIn(input, 'pull'))
  return { found: (input.into === undefined || now.baseRefName === input.into) && (typeof input.draft !== 'boolean' || now.isDraft === input.draft) ? [{}] : [] }
}

const setState = (state: 'open' | 'closed'): AppFunction => async ({ input, ask }) => {
  const one = await pullAt({ ask }, input)
  if (one.merged === true) throw new BadInput(`This pull request is merged, so nobody can ${state === 'open' ? 'open' : 'close'} it any more.`)
  if (one.state !== state) await ask({ method: 'PATCH', path: PULL_PATH, body: { state: '${input.state}' } }, { ...pullIn(input), state })
  return {}
}
const isInState = (state: 'open' | 'closed'): AppFunction => async ({ input, ask }) => ({ found: (await pullAt({ ask }, input)).state === state ? [{}] : [] })

// ── Taking in what came into its target ──────────────────────────────────────

const HEAD = 'query ($owner: String!, $name: String!, $pull: Int!) { repository(owner: $owner, name: $name) { nameWithOwner defaultBranchRef { name } pullRequest(number: $pull) { state mergeable headRefName headRefOid baseRefName headRepository { nameWithOwner } } } }'
interface Head { repo: Repo; branch: string; commit: string; into: string; one: JsonObject }
/** Its branch, when an agent may write there: this is a commit into it. */
async function headOf({ ask, settings }: Pick<FunctionParts, 'ask' | 'settings'>, input: JsonObject): Promise<Head> {
  const repository = (await graph({ ask }, HEAD, pullIn(input))).repository as JsonObject
  const [one, name] = [repository.pullRequest as JsonObject, isText(repository.nameWithOwner) ? repository.nameWithOwner : nameOf(repoOf(input.repo))]
  const from = isObject(one.headRepository) ? inAnswer(one.headRepository.nameWithOwner, 'the repository from which the pull request comes') : null
  if (from !== name) throw new KeptClosed(from === null ? 'The repository from which this pull request comes is gone.' : `This pull request comes from ${from}, and not from ${name} itself. An agent writes only to branches of the repository that it was given.`)
  const branch = ownBranch(settings, one.headRefName)
  notMain(settings, branch, wordOf(repository.defaultBranchRef))
  return { repo: repoOf(name), branch, commit: inAnswer(one.headRefOid, 'the last commit of the pull request') as string, into: inAnswer(one.baseRefName, 'the branch into which it goes') as string, one }
}
/** How many commits of its target are not in it. */
const behindBy = async ({ ask }: Asks, { repo, branch, into }: Head): Promise<number> =>
  Number(inAnswer(((await ask({ method: 'GET', path: `${REPO_PATH}/compare/{between}`, query: { per_page: 1 } }, { ...repo, between: `${into}...${branch}` })).value as JsonObject).behind_by, 'the number of commits that are missing'))
/** "202 Accepted": GitHub makes the commit a moment later. */
const LOOKS_MS = [500, 1_000, 1_500, 2_000, 3_000]
const bringUpToDate: AppFunction = async ({ input, ask, settings, note, wait, writeDown }) => {
  const head = await headOf({ ask, settings }, input)
  if (head.one.state !== 'OPEN') throw new BadInput(`This pull request is ${head.one.state === 'MERGED' ? 'merged' : 'closed'}, so there is nothing to bring up to date.`)
  const behind = await behindBy({ ask }, head)
  if (behind === 0) {
    note(`The branch had everything of "${head.into}" already, so nothing was changed.`)
    return { branch: head.branch, commit: head.commit, before: head.commit, taken: 0 }
  }
  if (head.one.mergeable === 'CONFLICTING') throw new BadInput(`"${head.into}" and "${head.branch}" have changed the same lines, so GitHub cannot put them together by itself. Read the files in both branches, write into "${head.branch}" what shall stand there, or ask a person.`)
  await writeDown({ before: head.commit, taken: behind })
  await ask({ method: 'PUT', path: `${PULL_PATH}/update-branch`, body: { expected_head_sha: '${input.commit}' } }, { ...pullIn(input), commit: head.commit })
  for (const ms of LOOKS_MS) {
    await wait(ms)
    const { status, value } = await ask({ method: 'GET', path: `${REPO_PATH}/git/ref/heads/{branch}` }, { ...head.repo, branch: head.branch }, { mayRepeat: true })
    const commit = status < 400 ? (textOrNull(((value as JsonObject).object as JsonObject).sha) ?? head.commit) : head.commit
    if (commit !== head.commit) return { branch: head.branch, commit, before: head.commit, taken: behind }
  }
  note('GitHub has taken the order and is still at it. Read the pull request in a moment to see its new commit.')
  return { branch: head.branch, commit: null, before: head.commit, taken: behind }
}
const isUpToDate: AppFunction = async ({ input, ask, settings, known }) => {
  if (!isText(known?.before)) return { found: [] }
  const head = await headOf({ ask, settings }, input)
  return { found: head.commit !== known.before && (await behindBy({ ask }, head)) === 0 ? [{ branch: head.branch, commit: head.commit, before: known.before, taken: known.taken ?? 0 }] : [] }
}

export const PULL_CHANGES: Readonly<Record<string, AppFunction>> = {
  'make-pull': makePull, 'made-pull': madePull, 'change-pull': changePull, 'changed-pull': changedPull, 'close-pull': setState('closed'), 'closed-pull': isInState('closed'), 'reopen-pull': setState('open'), 'open-pull': isInState('open'),
  'bring-up-to-date': bringUpToDate, 'is-up-to-date': isUpToDate,
}
