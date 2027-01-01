/**
 * Reviews of a pull request, and the remarks to its lines.
 *
 * - Reviews: https://docs.github.com/en/rest/pulls/reviews
 * - Remarks to lines: https://docs.github.com/en/rest/pulls/comments
 * - Who is asked for one: https://docs.github.com/en/rest/pulls/review-requests
 *
 * An agent only remarks. The word that GitHub has for that stands here in the request, and no input can turn it into an approval.
 */
import { BadInput, KeptClosed } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { attemptAt, CLOCKS_MS, inAnswer, isSameText, isText, textOrNull } from '../common.ts'
import type { AppFunction } from '../index.ts'
import { type Asks, graph, isAfter, isSamePerson, list, loginOf, madeSince, nameOf, nodesIn, noteLast, numberIn, ownLogin, PAGE, pagesOf, REPO_PATH, repoOf, textOf, textsIn } from './common.ts'
import { wayTo } from './files.ts'
import { noOrders } from './guard.ts'
import { commentOf } from './issues.ts'
import { PULL_PATH, pullAt, refOf } from './pulls.ts'

export const VERDICTS: Readonly<Record<string, string>> = { APPROVED: 'approved', CHANGES_REQUESTED: 'changes_wanted', COMMENTED: 'commented', DISMISSED: 'dismissed' }
const COMMENTS_PATH = `${REPO_PATH}/pulls/comments`
const pullIn = (input: JsonObject) => ({ ...repoOf(input.repo), pull: numberIn(input, 'pull') })

// ── Reading ──────────────────────────────────────────────────────────────────

const THREADS = `query ($owner: String!, $name: String!, $pull: Int!, $after: String) { repository(owner: $owner, name: $name) { pullRequest(number: $pull) {
  reviewThreads(first: 100, after: $after) { nodes { isResolved comments(first: 1) { nodes { fullDatabaseId } } } pageInfo { hasNextPage endCursor } } } } }`
/** Which talks somebody has settled, by the number of their first remark. Only this way of asking tells it. */
async function settledIn({ ask }: Asks, values: JsonObject): Promise<Map<string, boolean>> {
  const all = new Map<string, boolean>()
  for (let after: Json = null, page = 0; page < 30; page++) {
    const { reviewThreads } = ((await graph({ ask }, THREADS, { ...values, after })).repository as JsonObject).pullRequest as { reviewThreads: JsonObject }
    for (const { isResolved, comments } of nodesIn(reviewThreads)) all.set(String(nodesIn(comments)[0]?.fullDatabaseId), isResolved === true)
    const { hasNextPage, endCursor } = reviewThreads.pageInfo as { hasNextPage: boolean; endCursor: string }
    if (!hasNextPage) break
    after = endCursor
  }
  return all
}
/** Reviews, and what they say to single lines, in the order of their time. One that nobody has sent yet is seen by its author only, and has no time. */
const readReviews = (isNew: boolean): AppFunction => async ({ input, ask, limit }) => {
  const values = pullIn(input)
  const all = (what: 'reviews' | 'comments') => pagesOf((page) => ask({ method: 'GET', path: `${PULL_PATH}/${what}`, query: { per_page: PAGE, page } }, values), { most: 30 * PAGE })
  const reviews = (await all('reviews')).filter((one) => isText(one.submitted_at)).map((one) => ({
    by: loginOf(one.user), verdict: VERDICTS[String(one.state)] ?? 'commented', text: String(one.body ?? ''), path: null, line: null, ...(isNew && { comment: null, answers: null, isSettled: null }), at: one.submitted_at!, link: one.html_url!,
  }))
  // a review without words that holds only remarks to lines says nothing by itself
  const remarks = await all('comments')
  const settled = isNew && remarks.length > 0 ? await settledIn({ ask }, values) : new Map<string, boolean>()
  const lines = remarks.map((one) => ({
    by: loginOf(one.user), verdict: null, text: String(one.body ?? ''), path: one.path!, line: one.line ?? one.original_line ?? null,
    ...(isNew && { comment: textOrNull(one.id), answers: one.in_reply_to_id === undefined ? null : String(one.in_reply_to_id), isSettled: settled.get(String(one.in_reply_to_id ?? one.id)) ?? null }), at: one.created_at!, link: one.html_url!,
  }))
  return { reviews: [...reviews.filter(({ verdict, text }) => verdict !== 'commented' || text !== ''), ...lines].sort((a, b) => Date.parse(String(a.at)) - Date.parse(String(b.at))).slice(0, limit + 1) }
}

// ── At which lines a remark can stand ────────────────────────────────────────

type Side = 'new' | 'old'
const SIDES: Readonly<Record<Side, string>> = { new: 'RIGHT', old: 'LEFT' }
type Span = [from: number, to: number]
/** `@@ -10,6 +12,8 @@`: the lines of the old and of the new file that stand in this part of what is shown. */
export function spansOf(patch: string): Record<Side, Span[]> {
  const spans: Record<Side, Span[]> = { new: [], old: [] }
  for (const [, oldFrom, oldCount = '1', newFrom, newCount = '1'] of patch.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)) {
    if (Number(oldCount) > 0) spans.old.push([Number(oldFrom), Number(oldFrom) + Number(oldCount) - 1])
    if (Number(newCount) > 0) spans.new.push([Number(newFrom), Number(newFrom) + Number(newCount) - 1])
  }
  return spans
}

/** A remark as GitHub takes it. Without a line, it is one to the whole file. */
function remarkFrom({ path, line, fromLine, side = 'new', text }: JsonObject, files: ReadonlyMap<string, string | null>): JsonObject {
  if (!isText(path)) throw new BadInput('"path" has to be the way to the file, such as "src/price.ts".')
  const { way } = wayTo(path)
  if (!isText(text)) throw new BadInput('The text is empty.')
  const body = noOrders(textOf(text))
  const patch = files.get(way)
  if (patch === undefined) throw new BadInput(`This pull request does not change "${way}". It changes: ${[...files.keys()].slice(0, 30).map((one) => `"${one}"`).join(', ')}${files.size > 30 ? ` and ${files.size - 30} more` : ''}.`)
  if (typeof line !== 'number') {
    if (typeof fromLine === 'number') throw new BadInput('"fromLine" needs "line", where the part ends.')
    return { path: way, body, subject_type: 'file' }
  }
  const [first, spans] = [typeof fromLine === 'number' ? fromLine : line, patch === null ? null : spansOf(patch)[side as Side]]
  if (first > line) throw new BadInput('"fromLine" has to stand before "line".')
  // GitHub gives no lines for a large file, and says by itself what it does not take
  if (spans && !spans.some(([from, to]) => first >= from && line <= to)) {
    throw new BadInput(`${first === line ? `Line ${line}` : `Lines ${first} to ${line}`} of "${way}" ${first === line ? 'does' : 'do'} not stand in what this pull request shows${spans.length === 0 ? ` of the ${side} file. Name no line, for a remark to the whole file` : `. A remark can stand at these lines of the ${side} file: ${spans.map(([from, to]) => (from === to ? String(from) : `${from} to ${to}`)).join(', ')}`}.`)
  }
  return { path: way, body, line, side: SIDES[side as Side], ...(first < line && { start_line: first, start_side: SIDES[side as Side] }) }
}
/** The files that it changes, each with what is shown of it. */
async function filesOf({ ask }: Asks, values: JsonObject): Promise<Map<string, string | null>> {
  const all = await pagesOf((page) => ask({ method: 'GET', path: `${PULL_PATH}/files`, query: { per_page: PAGE, page } }, values), { most: 30 * PAGE })
  return new Map(all.flatMap((one): Array<[string, string | null]> => (isText(one.filename) ? [[one.filename, isText(one.patch) ? one.patch : null]] : [])))
}

// ── Remarks to lines ─────────────────────────────────────────────────────────

const outputOf = (repo: Json, one: JsonObject): JsonObject => ({ repo, comment: textOrNull(one.id), link: one.html_url! })
const writeRemark: AppFunction = async ({ input, ask, writeDown }) => {
  const values = pullIn(input)
  const commit = inAnswer(refOf((await pullAt({ ask }, input)).head).sha, 'the last commit of the pull request')
  const body = { ...remarkFrom(input, await filesOf({ ask }, values)), commit_id: commit }
  await noteLast({ ask, writeDown }, `${PULL_PATH}/comments`, values, 'id')
  const { value } = await ask({ method: 'POST', path: `${PULL_PATH}/comments`, body: '${input.body}' }, { ...values, body })
  return outputOf(nameOf(values), value as JsonObject)
}
const remarksSince = async ({ input, run, ask, known }: Pick<Parameters<AppFunction>[0], 'input' | 'run' | 'ask' | 'known'>): Promise<JsonObject[]> => {
  const me = await ownLogin({ ask })
  const all = await madeSince({ ask }, `${PULL_PATH}/comments`, pullIn(input), Date.parse(attemptAt(run)) - CLOCKS_MS)
  return all.filter(isAfter({ known, run }, 'id')).filter((one) => isSamePerson(loginOf(one.user), me) && isSameText('text', textOf(String(input.text)), one.body))
}
const remarked: AppFunction = async (parts) => {
  const { path, line, repo } = parts.input
  const all = await remarksSince(parts)
  return { found: all.filter((one) => one.in_reply_to_id === undefined && one.path === wayTo(String(path)).way && (typeof line !== 'number' || (one.line ?? one.original_line) === line)).map((one) => outputOf(repo!, one)) }
}

/** The remark in the input, when it belongs to this pull request. */
async function remarkAt({ ask }: Asks, input: JsonObject): Promise<JsonObject> {
  const one = (await ask({ method: 'GET', path: `${COMMENTS_PATH}/{comment}` }, { ...repoOf(input.repo), comment: commentOf(input) })).value as JsonObject
  if (input.pull !== undefined && !String(one.pull_request_url).endsWith(`/pulls/${numberIn(input, 'pull')}`)) throw new BadInput(`The remark ${commentOf(input)} belongs to another pull request, and not to ${String(input.pull)}.`)
  return one
}
/** "Replies to replies are not supported": an answer goes to the first remark of the talk. */
const firstOf = (one: JsonObject): Json => inAnswer(one.in_reply_to_id ?? one.id, 'the number of the remark')
const answerRemark: AppFunction = async ({ input, ask, writeDown }) => {
  if (!isText(input.text)) throw new BadInput('The text is empty.')
  const [values, text] = [pullIn(input), noOrders(textOf(input.text))]
  const first = firstOf(await remarkAt({ ask }, input))
  await noteLast({ ask, writeDown }, `${PULL_PATH}/comments`, values, 'id')
  const { value } = await ask({ method: 'POST', path: `${PULL_PATH}/comments/{first}/replies`, body: { body: '${input.text}' } }, { ...values, first, text })
  return outputOf(nameOf(values), value as JsonObject)
}
const answeredRemark: AppFunction = async (parts) => {
  const first = firstOf(await remarkAt(parts, parts.input))
  return { found: (await remarksSince(parts)).filter((one) => one.in_reply_to_id === first).map((one) => outputOf(parts.input.repo!, one)) }
}
const deleteRemark: AppFunction = async ({ input, ask }) => {
  const [one, me] = [await remarkAt({ ask }, input), await ownLogin({ ask })]
  if (!isSamePerson(loginOf(one.user), me)) throw new KeptClosed(`"${loginOf(one.user) ?? 'Somebody'}" has written this remark, and not the account of this connection. An agent deletes only its own ones.`)
  await ask({ method: 'DELETE', path: `${COMMENTS_PATH}/{comment}` }, { ...repoOf(input.repo), comment: commentOf(input) })
  return {}
}
const goneRemark: AppFunction = async ({ input, ask }) => {
  const { status } = await ask({ method: 'GET', path: `${COMMENTS_PATH}/{comment}` }, { ...repoOf(input.repo), comment: commentOf(input) }, { takes: [404, 410] })
  return { found: status < 400 ? [] : [{}] }
}

// ── A whole review ───────────────────────────────────────────────────────────

const reviewsOf = ({ ask }: Asks, values: JsonObject): Promise<JsonObject[]> => pagesOf((page) => ask({ method: 'GET', path: `${PULL_PATH}/reviews`, query: { per_page: PAGE, page } }, values, { prepares: true, mayRepeat: true }), { most: 30 * PAGE })
const reviewFrom = (repo: Json, one: JsonObject): JsonObject => ({ repo, review: textOrNull(one.id), link: one.html_url! })
const writeReview: AppFunction = async ({ input, ask, writeDown }) => {
  if (!isText(input.text)) throw new BadInput('The text is empty.')
  const [values, text] = [pullIn(input), noOrders(textOf(input.text))]
  const commit = inAnswer(refOf((await pullAt({ ask }, input)).head).sha, 'the last commit of the pull request')
  const wanted = list<JsonObject>(input.remarks)
  const files = wanted.length > 0 ? await filesOf({ ask }, values) : new Map<string, string | null>()
  const comments = wanted.map((one, at) => {
    // a review takes remarks to lines only
    if (typeof one.line !== 'number') throw new BadInput(`Remark ${at + 1} of the review names no line. A remark to a whole file goes with an action of its own.`)
    return remarkFrom(one, files)
  })
  await writeDown({ after: Math.max(0, ...(await reviewsOf({ ask }, values)).map(({ id }) => Number(id))) })
  const { value } = await ask({ method: 'POST', path: `${PULL_PATH}/reviews`, body: { event: 'COMMENT', commit_id: '${input.commit}', body: '${input.text}', comments: '${input.comments}' } }, { ...values, commit, text, comments })
  return reviewFrom(nameOf(values), value as JsonObject)
}
const reviewed: AppFunction = async ({ input, ask, known }) => {
  if (typeof known?.after !== 'number') return { found: [] }
  const [me, after] = [await ownLogin({ ask }), known.after]
  const all = await reviewsOf({ ask }, pullIn(input))
  return { found: all.filter((one) => Number(one.id) > after && isSamePerson(loginOf(one.user), me) && isSameText('text', textOf(String(input.text)), one.body)).map((one) => reviewFrom(input.repo!, one)) }
}

// ── Who is asked for one ─────────────────────────────────────────────────────

const ASKED_PATH = `${PULL_PATH}/requested_reviewers`
const PERSON = /^@?([A-Za-z0-9][\w-]*(?:\[bot\])?)$/
const TEAM = /^@?([\w-]+)\/([\w.-]+)$/
/** `mia`, or `acme/reviewers` for a team. A team has to be one of the organisation, so its own name is enough for GitHub. */
function askedIn(input: JsonObject): { reviewers: string[]; team_reviewers: string[] } {
  const people = textsIn(input.people)
  if (people.length === 0) throw new BadInput('Say who is asked: "people" names nobody.')
  const [reviewers, teams] = [[] as string[], [] as string[]]
  for (const one of people) {
    const [person, team] = [PERSON.exec(one)?.[1], TEAM.exec(one)]
    if (person !== undefined) reviewers.push(person)
    else if (team && team[1]!.toLowerCase() === repoOf(input.repo).owner.toLowerCase()) teams.push(team[2]!)
    else throw new BadInput(`"${one}" is nobody who can be asked. Give the name with which somebody signs in, such as "octocat", or a team of the owner of the repository, such as "${repoOf(input.repo).owner}/reviewers".`)
  }
  return { reviewers, team_reviewers: teams }
}
/** Which of them GitHub has on its list. */
function onTheList(wanted: ReturnType<typeof askedIn>, there: JsonObject): Array<[string, boolean]> {
  const [people, teams] = [list<JsonObject>(there.requested_reviewers ?? there.users).map((one) => loginOf(one)), list<JsonObject>(there.requested_teams ?? there.teams).map(({ slug }) => String(slug).toLowerCase())]
  return [...wanted.reviewers.map((one): [string, boolean] => [one, people.some((person) => isSamePerson(person, one))]), ...wanted.team_reviewers.map((one): [string, boolean] => [one, teams.includes(one.toLowerCase())])]
}
const askForReview: AppFunction = async ({ input, ask, note }) => {
  const asked = askedIn(input)
  const { value } = await ask({ method: 'POST', path: ASKED_PATH, body: '${input.asked}' }, { ...pullIn(input), asked })
  const missing = onTheList(asked, value as JsonObject).filter(([, isThere]) => !isThere).map(([name]) => `"${name}"`)
  if (missing.length > 0) note(`GitHub has not put ${missing.join(', ')} on the list of those who are asked.`)
  return {}
}
const askedForReview: AppFunction = async ({ input, run, ask }) => {
  const [asked, values] = [askedIn(input), pullIn(input)]
  const missing = onTheList(asked, (await ask({ method: 'GET', path: ASKED_PATH }, values)).value as JsonObject).filter(([, isThere]) => !isThere).map(([name]) => name)
  if (missing.length === 0) return { found: [{}] }
  // whoever has given a review since then stands on the list no longer
  const [from, reviews] = [Date.parse(attemptAt(run)) - CLOCKS_MS, await reviewsOf({ ask }, values)]
  return { found: missing.every((name) => reviews.some((one) => isSamePerson(loginOf(one.user), name) && Date.parse(String(one.submitted_at)) >= from)) ? [{}] : [] }
}
const takeBackAsk: AppFunction = async ({ input, ask }) => {
  await ask({ method: 'DELETE', path: ASKED_PATH, body: '${input.asked}' }, { ...pullIn(input), asked: askedIn(input) })
  return {}
}
const tookBackAsk: AppFunction = async ({ input, ask }) => {
  const there = onTheList(askedIn(input), (await ask({ method: 'GET', path: ASKED_PATH }, pullIn(input))).value as JsonObject)
  return { found: there.some(([, isThere]) => isThere) ? [] : [{}] }
}

export const REVIEWS: Readonly<Record<string, AppFunction>> = {
  'read-reviews': readReviews(true), 'read-reviews-before': readReviews(false), 'write-remark': writeRemark, remarked, 'answer-remark': answerRemark, 'answered-remark': answeredRemark, 'delete-remark': deleteRemark, 'gone-remark': goneRemark,
  'write-review': writeReview, reviewed, 'ask-for-review': askForReview, 'asked-for-review': askedForReview, 'take-back-ask': takeBackAsk, 'took-back-ask': tookBackAsk,
}
