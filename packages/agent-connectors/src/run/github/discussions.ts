/**
 * Discussions: the talks of a repository that are no piece of work. GitHub gives them by GraphQL only.
 *
 * Read on 30 December 2026: https://docs.github.com/en/graphql/guides/using-the-graphql-api-for-discussions.
 */
import { BadInput, KeptClosed } from '../../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../../json.ts'
import { type ChoicesOf, withinOne } from '../choices.ts'
import { attemptAt, CLOCKS_MS, inAnswer, isSameText, isText, textOrNull } from '../common.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import { type Asks, changeGraph, graph, isSamePerson, loginOf, nameOf, named, nodesIn, PAGE, type Repo, repoOf, since, textOf, titleOf } from './common.ts'
import { noOrders } from './guard.ts'
import { quoted, wordsIn } from './issues.ts'
import { canBeChanged, type Place, placeOf } from './place.ts'

const ONE = 'number title url createdAt updatedAt closed stateReason isAnswered locked author { login } category { id name isAnswerable } comments { totalCount }'
const PAGING = 'pageInfo { hasNextPage endCursor }'
const reasonOf = (value: Json | undefined): string | null => (isText(value) && value !== 'REOPENED' ? value.toLowerCase() : null)
const discussionFrom = (repo: Repo, one: JsonObject): JsonObject => ({
  repo: nameOf(repo), discussion: one.number!, title: one.title!, category: (one.category as JsonObject).name!, by: loginOf(one.author), state: one.closed === true ? 'closed' : 'open', reason: one.closed === true ? reasonOf(one.stateReason) : null,
  // null: nobody can mark an answer in this category
  isAnswered: (one.category as JsonObject).isAnswerable === true ? one.isAnswered === true : null, isLocked: one.locked === true, comments: (one.comments as JsonObject).totalCount!, madeAt: one.createdAt!, changedAt: one.updatedAt!, link: one.url!,
})
export function discussionIn(input: JsonObject): number {
  const { discussion } = input
  if (typeof discussion !== 'number' || !Number.isSafeInteger(discussion) || discussion < 1) throw new BadInput('"discussion" has to be a number, such as 12.')
  return discussion
}

// ── Categories ───────────────────────────────────────────────────────────────

const CATEGORIES = 'discussionCategories(first: 100) { nodes { id name description isAnswerable } }'
const NUMBER_OF_CATEGORY = 'the number of the category'
interface Category { id: string | null; name: string; about: string | null }
const categoriesIn = (repository: JsonObject): Category[] => nodesIn(repository.discussionCategories).flatMap(({ id, name, description }) => (isText(name) ? [{ id: textOrNull(id), name, about: isText(description) ? description : null }] : []))
async function talksOf(parts: Asks & Partial<Pick<FunctionParts, 'note'>>, named: Repo): Promise<{ place: Place; id: string | null; categories: Category[] }> {
  const { place, found } = await placeOf(parts, named, { fields: `id hasDiscussionsEnabled ${CATEGORIES}` })
  if (found.hasDiscussionsEnabled !== true) throw new BadInput(`"${nameOf(place.repo)}" has no discussions. Somebody who looks after it can switch them on in its settings.`)
  return { place, id: textOrNull(found.id), categories: categoriesIn(found) }
}
function categoryIn(value: Json | undefined, all: readonly Category[], repo: Repo): Category {
  const one = all.find(({ name }) => name.toLowerCase() === String(value).trim().toLowerCase())
  if (!one) throw new BadInput(`"${nameOf(repo)}" has no category "${String(value)}". Its categories: ${named(all.map(({ name }) => name))}.`)
  return one
}
export const categoriesOf: ChoicesOf[string] = async (parts) => (await talksOf(parts, repoOf(withinOne(parts, 'repo')))).categories.map(({ name, about }) => ({ value: name, title: name, ...(about !== null && { about }) }))

// ── Reading ──────────────────────────────────────────────────────────────────

const LIST = `query ($owner: String!, $name: String!, $first: Int!, $after: String, $category: ID, $states: [DiscussionState!], $answered: Boolean) { repository(owner: $owner, name: $name) {
  discussions(first: $first, after: $after, categoryId: $category, states: $states, answered: $answered, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { ${ONE} } ${PAGING} } } }`
const SEARCH = `query ($question: String!, $first: Int!, $after: String) { search(type: DISCUSSION, query: $question, first: $first, after: $after) { nodes { ... on Discussion { ${ONE} } } ${PAGING} } }`

const findDiscussions: AppFunction = async ({ input, ask, note, limit }) => {
  const { place: { repo }, categories } = await talksOf({ ask, note }, repoOf(input.repo))
  const category = isText(input.category) ? categoryIn(input.category, categories, repo) : null
  const { state, words, changedSince } = input
  const from = isText(changedSince) ? Date.parse(since(changedSince, 'changedSince')) : Number.NEGATIVE_INFINITY
  const wanted = isText(words) ? wordsIn(words) : []
  if (isText(words) && wanted.length === 0) throw new BadInput('"words" has to have a word with a letter or a digit in it: GitHub looks for nothing else.')
  // the list of the repository knows at once what is new, and the search is some moments behind
  const question = [`repo:${nameOf(repo)}`, ...(isText(state) ? [`is:${state}`] : []), ...(typeof input.isAnswered === 'boolean' ? [input.isAnswered ? 'is:answered' : 'is:unanswered'] : []), ...(category ? [`category:${quoted(category.name, 'category')}`] : []),
    ...(isText(changedSince) ? [`updated:>=${since(changedSince, 'changedSince')}`] : []), 'sort:updated-desc', ...wanted].join(' ')
  const all: JsonObject[] = []
  for (let after: Json = null; all.length <= limit; ) {
    const first = Math.min(PAGE, limit + 1)
    const page = (wanted.length > 0 ? (await graph({ ask }, SEARCH, { question, first, after })).search
      : ((await graph({ ask }, LIST, { ...repo, first, after, category: category && inAnswer(category.id, NUMBER_OF_CATEGORY), states: isText(state) ? [state.toUpperCase()] : null, answered: typeof input.isAnswered === 'boolean' ? input.isAnswered : null })).repository as JsonObject).discussions) as JsonObject
    const nodes = nodesIn(page)
    all.push(...nodes.filter((one) => Date.parse(String(one.updatedAt)) >= from))
    const { hasNextPage, endCursor } = page.pageInfo as { hasNextPage: boolean; endCursor: string }
    if (!hasNextPage || endCursor === after || nodes.some((one) => Date.parse(String(one.updatedAt)) < from)) break
    after = endCursor
  }
  return { found: all.slice(0, limit + 1).map((one) => discussionFrom(repo, one)) }
}

const COMMENT = 'id databaseId body createdAt url isAnswer viewerDidAuthor author { login }'
const MOST_REPLIES = 50
const READ = `query ($owner: String!, $name: String!, $discussion: Int!, $after: String) { repository(owner: $owner, name: $name) { discussion(number: $discussion) {
  ${ONE} body talk: comments(first: ${PAGE}, after: $after) { nodes { ${COMMENT} replies(first: ${MOST_REPLIES}) { totalCount nodes { ${COMMENT} } } } ${PAGING} } } } }`
const commentFrom = (one: JsonObject): JsonObject => ({ comment: one.id!, by: loginOf(one.author), text: String(one.body ?? ''), at: one.createdAt!, isAnswer: one.isAnswer === true, link: one.url! })
/** So many comments are read at once. */
const MOST_COMMENTS = 300
const readDiscussion: AppFunction = async ({ input, ask, note }) => {
  const [repo, discussion] = [repoOf(input.repo), discussionIn(input)]
  const talk: JsonObject[] = []
  let [first, isWhole]: [JsonObject | null, boolean] = [null, true]
  for (let after: Json = null; ; ) {
    const one = ((await graph({ ask }, READ, { ...repo, discussion, after })).repository as JsonObject).discussion as JsonObject
    first ??= one
    talk.push(...nodesIn(one.talk))
    const { hasNextPage, endCursor } = (one.talk as JsonObject).pageInfo as { hasNextPage: boolean; endCursor: string }
    if (!hasNextPage || endCursor === after) break
    if (talk.length >= MOST_COMMENTS) {
      isWhole = false
      note(`This discussion has more than ${MOST_COMMENTS} comments, and the first ${MOST_COMMENTS} stand here.`)
      break
    }
    after = endCursor
  }
  const cut = talk.filter(({ replies }) => Number((replies as JsonObject).totalCount) > MOST_REPLIES)
  if (cut.length > 0) note(`${cut.length} comments have more than ${MOST_REPLIES} answers, and the first ${MOST_REPLIES} of each stand here.`)
  return { ...discussionFrom(repo, first!), text: String(first!.body ?? ''), isWhole: isWhole && cut.length === 0, talk: talk.map((one) => ({ ...commentFrom(one), answers: nodesIn(one.replies).map(commentFrom) })) }
}

// ── Writing ──────────────────────────────────────────────────────────────────

const startedFrom = (repo: Repo, one: JsonObject): JsonObject => ({ repo: nameOf(repo), discussion: one.number!, link: one.url! })
const NEWEST = `query ($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { discussions(first: ${PAGE}, orderBy: { field: CREATED_AT, direction: DESC }) { nodes { number title url body createdAt author { login } category { name } } } } }`
const newest = async (parts: Asks, repo: Repo): Promise<JsonObject[]> => nodesIn(((await graph(parts, NEWEST, { ...repo })).repository as JsonObject).discussions)
const makeDiscussion: AppFunction = async ({ input, ask, note, writeDown }) => {
  if (!isText(input.text)) throw new BadInput('The text is empty.')
  const [title, text] = [titleOf(input.title), noOrders(textOf(input.text))]
  const { place, id, categories } = await talksOf({ ask, note }, repoOf(input.repo))
  canBeChanged(place)
  const category = categoryIn(input.category, categories, place.repo)
  await writeDown({ after: Number((await newest({ ask }, place.repo))[0]?.number ?? 0) })
  const made = await changeGraph({ ask }, 'mutation ($repository: ID!, $category: ID!, $title: String!, $text: String!) { createDiscussion(input: { repositoryId: $repository, categoryId: $category, title: $title, body: $text }) { discussion { number url } } }', { repository: inAnswer(id, 'the number of the repository'), category: inAnswer(category.id, NUMBER_OF_CATEGORY), title, text })
  return startedFrom(place.repo, (made.createDiscussion as JsonObject).discussion as JsonObject)
}
const madeDiscussion: AppFunction = async ({ input, ask, known }) => {
  if (typeof known?.after !== 'number') return { found: [] }
  const { place: { repo, me } } = await placeOf({ ask }, repoOf(input.repo))
  const isOurs = (one: JsonObject): boolean => Number(one.number) > Number(known.after) && isSamePerson(loginOf(one.author), me) && one.title === titleOf(input.title) && isSameText('text', textOf(String(input.text)), one.body)
  return { found: (await newest({ ask }, repo)).filter(isOurs).map((one) => startedFrom(repo, one)) }
}

const TALK = `query ($owner: String!, $name: String!, $discussion: Int!) { viewer { login } repository(owner: $owner, name: $name) { nameWithOwner discussion(number: $discussion) { id locked closed
  comments(last: ${PAGE}) { nodes { ${COMMENT} replies(last: ${MOST_REPLIES}) { nodes { ${COMMENT} } } } } } } }`
async function talkOf(parts: Asks, input: JsonObject): Promise<{ me: string | null; one: JsonObject; all: JsonObject[] }> {
  const answer = await graph(parts, TALK, { ...repoOf(input.repo), discussion: discussionIn(input) })
  const one = (answer.repository as JsonObject).discussion as JsonObject
  return { me: loginOf(answer.viewer), one, all: nodesIn(one.comments).flatMap((each) => [each, ...nodesIn(each.replies).map((reply) => ({ ...reply, answers: each.id! }))]) }
}
const COMMENT_AT = 'query ($comment: ID!) { node(id: $comment) { ... on DiscussionComment { id body viewerDidAuthor author { login } replyTo { id } discussion { id number repository { nameWithOwner } } } } }'
/** The comment that the input names, when it stands in this discussion. A number of something else says nothing about what it is. */
async function commentAt(parts: Asks, input: JsonObject, field: 'comment' | 'answerTo'): Promise<JsonObject> {
  const [repo, wrong] = [nameOf(repoOf(input.repo)), `"${field}" has to be a comment of this discussion, as "read-discussion" gives it.`]
  if (!isText(input[field]) || !/^[\w=-]{1,200}$/.test(input[field])) throw new BadInput(wrong)
  const { node } = await graph(parts, COMMENT_AT, { comment: input[field] })
  const there = isObject(node) && isObject(node.discussion) ? node.discussion : null
  if (there?.number !== discussionIn(input) || String((there.repository as JsonObject).nameWithOwner).toLowerCase() !== repo.toLowerCase()) throw new BadInput(wrong)
  return node as JsonObject
}
const writtenFrom = (input: JsonObject, one: JsonObject): JsonObject => ({ repo: input.repo!, discussion: input.discussion!, comment: one.id!, link: one.url! })
const writeInDiscussion: AppFunction = async ({ input, ask, writeDown }) => {
  if (!isText(input.text)) throw new BadInput('The text is empty.')
  const text = noOrders(textOf(input.text))
  const { one, all } = await talkOf({ ask }, input)
  if (one.locked === true) throw new BadInput('Somebody has locked this discussion, so nobody without a role there can write in it.')
  const above = input.answerTo === undefined ? null : await commentAt({ ask }, input, 'answerTo')
  // an answer to an answer stands under the same comment: GitHub knows two steps, and no third one
  const under = above === null ? null : inAnswer(isObject(above.replyTo) ? above.replyTo.id : above.id, 'the number of the comment')
  await writeDown({ after: Math.max(0, ...all.map(({ databaseId }) => Number(databaseId ?? 0))) })
  const made = await changeGraph({ ask }, 'mutation ($discussion: ID!, $text: String!, $under: ID) { addDiscussionComment(input: { discussionId: $discussion, body: $text, replyToId: $under }) { comment { id url } } }', { discussion: inAnswer(one.id, 'the number of the discussion'), text, under })
  return writtenFrom(input, (made.addDiscussionComment as JsonObject).comment as JsonObject)
}
const writtenInDiscussion: AppFunction = async ({ input, run, ask, known }) => {
  const { me, all } = await talkOf({ ask }, input)
  const isNew = (one: JsonObject): boolean => (typeof known?.after === 'number' ? Number(one.databaseId) > known.after : Date.parse(String(one.createdAt)) >= Date.parse(attemptAt(run)) - CLOCKS_MS)
  return { found: all.filter((one) => isNew(one) && isSamePerson(loginOf(one.author), me) && (one.answers === undefined) === (input.answerTo === undefined) && isSameText('text', textOf(String(input.text)), one.body)).map((one) => writtenFrom(input, one)) }
}
const deleteDiscussionComment: AppFunction = async ({ input, ask }) => {
  const one = await commentAt({ ask }, input, 'comment')
  if (one.viewerDidAuthor !== true) throw new KeptClosed(`"${loginOf(one.author) ?? 'Somebody else'}" has written this comment, and not the account of this connection. An agent deletes only its own ones.`)
  await changeGraph({ ask }, 'mutation ($comment: ID!) { deleteDiscussionComment(input: { id: $comment }) { comment { id } } }', { comment: inAnswer(one.id, 'the number of the comment') })
  return {}
}
/** One with answers below it stays as an empty place, and GitHub says when it was deleted. */
const goneDiscussionComment: AppFunction = async ({ input, ask }) => ({ found: (await talkOf({ ask }, input)).all.some(({ id, body }) => id === input.comment && isText(body)) ? [] : [{}] })

const REASONS: Readonly<Record<string, string>> = { resolved: 'RESOLVED', outdated: 'OUTDATED', duplicate: 'DUPLICATE' }
const setClosed = (isClosed: boolean): AppFunction => async ({ input, ask }) => {
  const { one } = await talkOf({ ask }, input)
  if (one.closed === isClosed) return {}
  await (isClosed
    ? changeGraph({ ask }, 'mutation ($discussion: ID!, $reason: DiscussionCloseReason) { closeDiscussion(input: { discussionId: $discussion, reason: $reason }) { discussion { id } } }', { discussion: inAnswer(one.id, 'the number of the discussion'), reason: REASONS[isText(input.reason) ? input.reason : 'resolved']! })
    : changeGraph({ ask }, 'mutation ($discussion: ID!) { reopenDiscussion(input: { discussionId: $discussion }) { discussion { id } } }', { discussion: inAnswer(one.id, 'the number of the discussion') }))
  return {}
}
const isInState = (isClosed: boolean): AppFunction => async ({ input, ask }) => ({ found: (await talkOf({ ask }, input)).one.closed === isClosed ? [{}] : [] })

export const DISCUSSIONS: Readonly<Record<string, AppFunction>> = {
  'find-discussions': findDiscussions, 'read-discussion': readDiscussion, 'make-discussion': makeDiscussion, 'made-discussion': madeDiscussion, 'write-in-discussion': writeInDiscussion, 'written-in-discussion': writtenInDiscussion,
  'delete-discussion-comment': deleteDiscussionComment, 'gone-discussion-comment': goneDiscussionComment, 'close-discussion': setClosed(true), 'closed-discussion': isInState(true), 'reopen-discussion': setClosed(false), 'open-discussion': isInState(false),
}
