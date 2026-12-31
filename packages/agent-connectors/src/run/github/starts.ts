import type { Json, JsonObject } from '../../json.ts'
import { filled, inAnswer, isText, textOrNull } from '../common.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import { type Asks, commentFrom, graph, isBetween, isOthers, isPull, isSamePerson, list, loginOf, madeSince, MOST_PAGES, namesIn, nodesIn, PAGE, pagesOf, REPO_PATH, repoIn, repoOf, wordOf } from './common.ts'
import { FIELD_PARTS, issueFrom, pullFrom } from './issues.ts'
import { branchLink, type Place, placeOf } from './place.ts'
import { refOf } from './pulls.ts'
import { releaseFrom, RELEASES } from './releases.ts'
import { VERDICTS } from './reviews.ts'
import { FAILURES, MOST_RUNS, runFrom, runsPath, workflowIn } from './runs.ts'
import { part } from './server.ts'

// ── What is new ──────────────────────────────────────────────────────────────

/** The repository as it is called now: a list has no answer under an older name. And whose work counts: without `alsoOwn`, an agent would begin work because of what it has done itself. */
async function startingAt({ ask }: Asks, input: JsonObject): Promise<Place & { isWanted(by: string | null): boolean }> {
  const { place } = await placeOf({ ask }, repoOf(input.repo))
  return { ...place, isWanted: (by) => input.alsoOwn === true || !isSamePerson(by, place.me) }
}
const newIssues: AppFunction = async ({ input, run, ask }) => {
  const { repo, isWanted } = await startingAt({ ask }, input)
  const all = await madeSince({ ask }, `${REPO_PATH}/issues`, { ...repo }, Date.parse(run.since!), { state: 'all' })
  return { issues: all.filter((one) => !isPull(one) && isBetween(one.created_at, run) && isWanted(loginOf(one.user))).map((one) => issueFrom(one)) }
}
const newPulls: AppFunction = async ({ input, run, ask }) => {
  const { repo, isWanted } = await startingAt({ ask }, input)
  const all = await madeSince({ ask }, `${REPO_PATH}/pulls`, { ...repo }, Date.parse(run.since!), { state: 'all' })
  return { pulls: all.filter((one) => isBetween(one.created_at, run) && isWanted(loginOf(one.user))).map((one) => ({ ...pullFrom({ ...one, repository_url: one.url! }), from: refOf(one.head).label!, into: refOf(one.base).ref! })) }
}
const newComments: AppFunction = async ({ input, run, ask }) => {
  const { repo, isWanted } = await startingAt({ ask }, input)
  const all = await madeSince({ ask }, `${REPO_PATH}/issues/comments`, { ...repo }, Date.parse(run.since!))
  return { comments: all.filter((one) => isBetween(one.created_at, run) && isWanted(loginOf(one.user))).map((one) => ({ repo: repoIn(one), issue: Number(inAnswer(/\/issues\/(\d+)$/.exec(String(one.issue_url))?.[1], 'the issue of a comment')), isPull: /\/pull\/\d+#/.test(String(one.html_url)), ...commentFrom(one) })) }
}

/**
 * GitHub has no list of all reviews of a repository. A review changes its pull request, so the ones that were changed since then hold all new reviews,
 * and one question gives both. An answer at a line is a review too, without words of its own.
 */
const REVIEWS = 'pageInfo { hasPreviousPage startCursor } nodes { url state body submittedAt author { login } comments { totalCount } }'
const newReviews: AppFunction = async ({ input, run, ask }) => {
  const query = `query ($owner: String!, $name: String!, $after: String) { viewer { login } repository(owner: $owner, name: $name) { nameWithOwner
    pullRequests(first: 30, after: $after, orderBy: { field: UPDATED_AT, direction: DESC }) { pageInfo { hasNextPage endCursor }
    nodes { number title updatedAt author { login } headRefName baseRefName reviews(last: 50) { ${REVIEWS} } } } } }`
  const isOld = (at: Json | undefined): boolean => Date.parse(String(at)) < Date.parse(run.since!)
  const found: JsonObject[] = []
  let after: Json = null
  for (let page = 1; ; page++) {
    const { viewer, repository } = await graph({ ask }, query, { ...repoOf(input.repo), after })
    const [me, { nameWithOwner: repo, pullRequests }] = [loginOf(viewer), repository as JsonObject]
    const pulls = nodesIn(pullRequests)
    for (const pull of pulls) {
      const by = loginOf(pull.author)
      if (isOld(pull.updatedAt) || (input.onlyOwn === true && !isSamePerson(by, me))) continue
      for (const one of await reviewsSince({ ask }, repoOf(repo), pull, isOld)) {
        // one that is not sent yet has no time
        if (!isText(one.submittedAt) || !isBetween(one.submittedAt, run) || (input.alsoOwn !== true && isSamePerson(loginOf(one.author), me))) continue
        found.push({
          repo: repo!, pull: pull.number!, title: pull.title!, author: by, from: pull.headRefName!, into: pull.baseRefName!, review: /\d+$/.exec(String(one.url))?.[0] ?? null, verdict: VERDICTS[String(one.state)] ?? 'commented', text: String(one.body ?? ''),
          remarks: (one.comments as JsonObject).totalCount ?? null, by: loginOf(one.author), at: one.submittedAt, link: one.url!,
        })
      }
    }
    const { hasNextPage, endCursor } = (pullRequests as JsonObject).pageInfo as { hasNextPage: boolean; endCursor: string }
    const goesOn = hasNextPage && !isOld(pulls.at(-1)?.updatedAt)
    if (!goesOn || page === MOST_PAGES) return { reviews: found, more: goesOn }
    after = endCursor
  }
}
/** The newest ones come with their pull request, and older ones are asked for while they can still count. */
async function reviewsSince({ ask }: Asks, repo: JsonObject, { number, reviews }: JsonObject, isOld: (at: Json | undefined) => boolean): Promise<JsonObject[]> {
  const all: JsonObject[] = []
  let part = reviews as JsonObject
  for (let page = 1; ; page++) {
    const nodes = nodesIn(part)
    all.unshift(...nodes)
    const { hasPreviousPage, startCursor } = part.pageInfo as { hasPreviousPage: boolean; startCursor: string }
    if (!hasPreviousPage || page === MOST_PAGES || nodes.some(({ submittedAt }) => isText(submittedAt) && isOld(submittedAt))) return all
    const { repository } = await graph({ ask }, `query ($owner: String!, $name: String!, $pull: Int!, $before: String) { repository(owner: $owner, name: $name) { pullRequest(number: $pull) { reviews(last: 100, before: $before) { ${REVIEWS} } } } }`, { ...repo, pull: number!, before: startCursor })
    part = ((repository as JsonObject).pullRequest as JsonObject).reviews as JsonObject
  }
}

const PUSHES: Readonly<Record<string, string>> = { push: 'written', force_push: 'replaced', branch_creation: 'made', pr_merge: 'merged', merge_queue_merge: 'merged' }
/** `<https://api.github.com/repositories/1/activity?per_page=100&after=djE6…>; rel="next"`: this list goes on after a sign, and not with a number. */
const nextAfter = (links: string | null): string | null => { const next = /<([^<>]+)>; rel="next"/.exec(links ?? '')?.[1]; return next !== undefined && URL.canParse(next) ? new URL(next).searchParams.get('after') : null }
const newPushes: AppFunction = async ({ input, run, ask }) => {
  const { repo, link, isWanted, ...place } = await startingAt({ ask }, input)
  const branch = isText(input.branch) ? input.branch.trim() : null
  const all: JsonObject[] = []
  let after: string | null = null
  let more = false
  for (let page = 1; ; page++) {
    const query = { per_page: PAGE, ...(branch !== null && { ref: '${input.ref}' }), ...(after !== null && { after: '${input.after}' }) }
    const { value, headerOf } = await ask({ method: 'GET', path: `${REPO_PATH}/activity`, query }, { ...repo, ref: `refs/heads/${branch}`, after })
    if (!Array.isArray(value)) throw new TypeError('GitHub gave no list.')
    const lines = value as JsonObject[]
    all.push(...lines)
    after = nextAfter(headerOf('link'))
    if (after === null || lines.length === 0 || Date.parse(String(lines.at(-1)!.timestamp)) < Date.parse(run.since!)) break
    if (page === MOST_PAGES) { more = true; break }
  }
  return {
    more,
    pushes: all.filter((one) => PUSHES[String(one.activity_type)] !== undefined && isBetween(one.timestamp, run) && isWanted(loginOf(one.actor))).map((one) => {
      const [name, kind] = [String(inAnswer(one.ref, 'the branch of a push')).replace(/^refs\/heads\//, ''), PUSHES[String(one.activity_type)]!]
      return {
        repo: `${repo.owner}/${repo.name}`, branch: name, isMain: name === place.main, kind, push: textOrNull(one.id), before: kind === 'made' ? null : one.before!, commit: one.after!, by: loginOf(one.actor), at: one.timestamp!,
        link: kind === 'made' ? branchLink({ link, ...place, repo }, name) : filled`${link}/compare/${one.before}...${one.after}`,
      }
    }),
  }
}

/** A run can be done again for so many days, and its number and its first day stay the same: https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs */
const REPEATED_FOR_MS = 31 * 86_400_000
const failedRuns: AppFunction = async ({ input, run, ask }) => {
  const workflow = input.workflow === undefined ? null : workflowIn(input)
  const { repo, isWanted } = await startingAt({ ask }, input)
  const created = `>=${new Date(Date.parse(run.since!) - REPEATED_FOR_MS).toISOString().slice(0, 10)}`
  const all: JsonObject[] = []
  for (const status of FAILURES) all.push(...(await pagesOf((page) => ask({ method: 'GET', path: runsPath(workflow), query: { created, status, ...(isText(input.branch) && { branch: '${input.branch}' }), per_page: PAGE, page } }, { ...repo, workflow, branch: input.branch ?? null }), { most: MOST_RUNS }, (value) => (value as JsonObject).workflow_runs)))
  return { runs: all.map((one): JsonObject => ({ repo: `${repo.owner}/${repo.name}`, ...runFrom(one), at: one.updated_at! })).filter(({ at, by }) => isBetween(at, run) && isWanted(by as string | null)) }
}
/** The list is in the order in which the commits were made, and a release for an old commit can go out today: so not only the first ones are looked at. */
const MOST_RELEASES = 1_000
const newReleases: AppFunction = async ({ input, run, ask }) => {
  const { repo, isWanted } = await startingAt({ ask }, input)
  const isNew = (one: JsonObject): boolean => one.draft !== true && isText(one.published_at) && isBetween(one.published_at, run) && isWanted(loginOf(one.author)) && (input.alsoPreviews === true || one.prerelease !== true)
  let pages = 0
  const all = await pagesOf((page) => ask({ method: 'GET', path: RELEASES, query: { per_page: PAGE, page } }, { ...repo }), { most: MOST_RELEASES, isWanted: isNew, goesOn: () => ++pages * PAGE < MOST_RELEASES })
  return { releases: all.map((one) => ({ repo: `${repo.owner}/${repo.name}`, ...releaseFrom(one), text: String(one.body ?? ''), at: one.published_at! })) }
}

/** What each line of the history of an issue changes: its name for us, and what was there before and is there now. */
const HISTORY: Readonly<Record<string, { ask: string; says(one: JsonObject): JsonObject }>> = {
  LabeledEvent: { ask: 'label { name }', says: (one) => ({ field: 'labels', from: null, to: wordOf(one.label) }) },
  UnlabeledEvent: { ask: 'label { name }', says: (one) => ({ field: 'labels', from: wordOf(one.label), to: null }) },
  AssignedEvent: { ask: 'assignee { ... on User { login } ... on Bot { login } ... on Mannequin { login } }', says: (one) => ({ field: 'assignees', from: null, to: loginOf(one.assignee) }) },
  UnassignedEvent: { ask: 'assignee { ... on User { login } ... on Bot { login } ... on Mannequin { login } }', says: (one) => ({ field: 'assignees', from: loginOf(one.assignee), to: null }) },
  MilestonedEvent: { ask: 'milestoneTitle', says: (one) => ({ field: 'milestone', from: null, to: one.milestoneTitle! }) },
  DemilestonedEvent: { ask: 'milestoneTitle', says: (one) => ({ field: 'milestone', from: one.milestoneTitle!, to: null }) },
  RenamedTitleEvent: { ask: 'previousTitle currentTitle', says: (one) => ({ field: 'title', from: one.previousTitle!, to: one.currentTitle! }) },
  IssueTypeAddedEvent: { ask: 'issueType { name }', says: (one) => ({ field: 'kind', from: null, to: wordOf(one.issueType) }) },
  IssueTypeChangedEvent: { ask: 'issueType { name } prevIssueType { name }', says: (one) => ({ field: 'kind', from: wordOf(one.prevIssueType), to: wordOf(one.issueType) }) },
  IssueTypeRemovedEvent: { ask: 'issueType { name }', says: (one) => ({ field: 'kind', from: wordOf(one.issueType), to: null }) },
  IssueFieldAddedEvent: { ask: `value ${part('options', 'options { name }')} issueField { ${FIELD_PARTS} }`, says: (one) => ({ field: fieldIn(one), from: null, to: valueIn(one.value, one.options) }) },
  IssueFieldChangedEvent: { ask: `previousValue newValue ${part('options', 'previousOptions { name } newOptions { name }')} issueField { ${FIELD_PARTS} }`, says: (one) => ({ field: fieldIn(one), from: valueIn(one.previousValue, one.previousOptions), to: valueIn(one.newValue, one.newOptions) }) },
  IssueFieldRemovedEvent: { ask: `issueField { ${FIELD_PARTS} }`, says: (one) => ({ field: fieldIn(one), from: null, to: null }) },
}
const fieldIn = ({ issueField }: JsonObject): string => wordOf(issueField) ?? 'more'
const valueIn = (value: Json | undefined, options: Json | undefined): string | null => (list(options).length > 0 ? namesIn(list<JsonObject>(options)).join(', ') : value === null || value === undefined ? null : String(value))
const itemType = (name: string): string => name.replace(/(?<=[a-z])(?=[A-Z])/g, '_').toUpperCase()
/** Something for each kind of line. Those about fields stand last, because not every GitHub knows them. */
const eachOf = (types: Readonly<Record<string, string>>, between: string, says: (name: string, ask: string) => string): string =>
  Object.entries(types).map(([name, ask], index) => { const text = `${index === 0 ? '' : between}${says(name, ask)}`; return name.startsWith('IssueField') ? part('fields', text) : text }).join('')

/** The issues that somebody touched since then, each with the lines of its history that `types` name. */
async function histories({ ask }: Asks, { input, run }: Pick<FunctionParts, 'input' | 'run'>, types: Readonly<Record<string, string>>, more = ''): Promise<{ all: JsonObject[]; more: boolean }> {
  const query = `query ($owner: String!, $name: String!, $since: DateTime!, $after: String) { repository(owner: $owner, name: $name) { nameWithOwner
    issues(first: 50, after: $after, filterBy: { since: $since }, orderBy: { field: UPDATED_AT, direction: ASC }) { pageInfo { hasNextPage endCursor }
    nodes { number title url createdAt ${part('statuses', 'status { name }')} issueType { name } ${more} timelineItems(first: 100, since: $since, itemTypes: [${eachOf(types, ', ', itemType)}]) { pageInfo { hasNextPage } nodes { __typename ${eachOf(types, ' ', (name, parts) => `... on ${name} { id createdAt actor { login } ${parts} }`)} } } } } } }`
  const all: JsonObject[] = []
  // it has more lines than were read, and one of those can lie in this time: a shorter time is asked for then
  const isCut = ({ timelineItems }: JsonObject) => ((timelineItems as JsonObject).pageInfo as JsonObject).hasNextPage === true && Date.parse(String(nodesIn(timelineItems).at(-1)?.createdAt)) <= Date.parse(run.until!)
  let after: Json = null
  for (let page = 1; ; page++) {
    const { issues, nameWithOwner } = (await graph({ ask }, query, { ...repoOf(input.repo), since: run.since!, after })).repository as JsonObject
    all.push(...nodesIn(issues).map((one) => ({ ...one, repo: nameWithOwner! })))
    const { hasNextPage, endCursor } = (issues as JsonObject).pageInfo as { hasNextPage: boolean; endCursor: string }
    const goesOn = hasNextPage && endCursor !== after
    if (!goesOn || page === MOST_PAGES) return { all, more: goesOn || all.some(isCut) }
    after = endCursor
  }
}
const headOf = (one: JsonObject): JsonObject => ({ repo: one.repo!, issue: one.number!, title: one.title!, kind: wordOf(one.issueType), link: one.url! })
const changedIssues: AppFunction = async (parts) => {
  const { input, run } = parts
  const isWanted = await isOthers(parts, input)
  const { all, more } = await histories(parts, parts, Object.fromEntries(Object.entries(HISTORY).map(([name, { ask }]) => [name, ask])), 'userContentEdits(first: 100) { nodes { id editedAt editor { login } } }')
  const lines = (one: JsonObject): Line[] => [
    ...nodesIn(one.timelineItems).map((line) => ({ change: textOrNull(line.id), at: String(line.createdAt), by: loginOf(line.actor), changes: [HISTORY[String(line.__typename)]!.says(line)] })),
    // the first one is the text with which it was made
    ...nodesIn(one.userContentEdits).filter(({ editedAt }) => Date.parse(String(editedAt)) > Date.parse(String(one.createdAt))).map((edit) => ({ change: textOrNull(edit.id), at: String(edit.editedAt), by: loginOf(edit.editor), changes: [{ field: 'text', from: null, to: null }] })),
  ]
  return { changes: all.flatMap((one) => together(lines(one).filter(({ at, by }) => isBetween(at, run) && isWanted(by))).map((change) => ({ ...headOf(one), ...change }))) as unknown as Json[], more }
}
interface Line { change: string | null; at: string; by: string | null; changes: JsonObject[] }
/**
 * GitHub writes a line for each label and each field, although somebody has saved them at once: what one person did in the same second is one change.
 * It has the number of its last line. If somebody asks in the middle of it, the whole change comes with the next question, and nothing of it is lost.
 */
function together(lines: readonly Line[]): Line[] {
  const all = new Map<string, Line>()
  for (const line of lines) {
    const key = `${line.at} ${line.by}`
    const before = all.get(key)
    all.set(key, { ...line, changes: [...(before?.changes ?? []), ...line.changes] })
  }
  return [...all.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
}
const movedIssues: AppFunction = async (parts) => {
  const { input, run } = parts
  const isWanted = await isOthers(parts, input)
  const { all, more } = await histories(parts, parts, { ClosedEvent: 'stateReason', ReopenedEvent: '' })
  return {
    more,
    moves: all.flatMap((one) => nodesIn(one.timelineItems).filter((line) => isBetween(line.createdAt, run) && isWanted(loginOf(line.actor))).map((line) => ({
      ...headOf(one), change: line.id!, state: line.__typename === 'ClosedEvent' ? 'closed' : 'open', reason: isText(line.stateReason) && line.__typename === 'ClosedEvent' ? line.stateReason.toLowerCase() : null, status: wordOf(one.status), at: line.createdAt!, by: loginOf(line.actor),
    }))),
  }
}

export const STARTS: Readonly<Record<string, AppFunction>> = {
  'new-issues': newIssues, 'changed-issues': changedIssues, 'moved-issues': movedIssues, 'new-comments': newComments, 'new-pulls': newPulls,
  'new-reviews': newReviews, 'new-pushes': newPushes, 'failed-runs': failedRuns, 'new-releases': newReleases,
}
