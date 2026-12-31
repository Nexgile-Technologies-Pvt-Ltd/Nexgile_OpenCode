/**
 * Comments of a page: one below it or as an answer, and one that goes.
 *
 * - The cloud keeps those below a page and those at some words of it in two places: https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-comment/
 * - Own servers: https://developer.atlassian.com/server/confluence/rest/v10223/api-group-content-resource/#api-rest-api-content-post
 */
import { BadInput } from '../../calls/fill.ts'
import type { JsonObject } from '../../json.ts'
import { attemptAt, CLOCKS_MS, isNotThere, isText, textOrNull } from '../common.ts'
import type { AppFunction } from '../index.ts'
import { type Asks, checkedKind, CLOUD, commentIn, contentOf, isSameWords, OWN, ownAccount, pageIn, pageOf, placeOf, type Way } from './shared.ts'

const elsewhere = () => new BadInput('The comment that it answers stands at another page.')
const writtenIn = (input: JsonObject): string => {
  if (!isText(input.text)) throw new BadInput('The text is empty.')
  return input.text
}
export const writeCloudComment: AppFunction = async ({ input, ask }) => {
  const [page, text] = [pageIn(input), writtenIn(input)]
  const answers = input.answers === undefined ? null : commentIn(input, 'answers')
  const there = answers === null ? null : await placeOf({ ask }, answers)
  const place = there?.place ?? 'footer'
  if (there !== null && (await pageOf({ ask }, place, there.one)) !== page) throw elsewhere()
  const comment = { ...(answers === null ? { pageId: page } : { parentCommentId: answers }), body: CLOUD.closed(CLOUD.remarks.written(text)) }
  const { value } = await ask({ method: 'POST', path: `/api/v2/${place}-comments`, body: '${input.comment}' }, { comment })
  return { comment: textOrNull((value as JsonObject).id) }
}
export const writeOwnComment: AppFunction = async ({ input, ask }) => {
  const [page, text] = [pageIn(input), writtenIn(input)]
  checkedKind(await contentOf({ ask }, page, { expand: 'version' }), 'page', page)
  const answers = input.answers === undefined ? null : commentIn(input, 'answers')
  if (answers !== null && textOrNull(checkedKind(await contentOf({ ask }, answers, { expand: 'container' }), 'comment', answers).container?.id) !== page) throw elsewhere()
  const comment = { type: 'comment', container: { id: page, type: 'page' }, ...(answers !== null && { ancestors: [{ id: answers }] }), body: OWN.closed(OWN.remarks.written(text)) }
  const { value } = await ask({ method: 'POST', path: '/rest/api/content', body: '${input.comment}' }, { comment })
  return { comment: textOrNull((value as JsonObject).id) }
}
export const commented = (way: Way): AppFunction => async ({ input, run, ask }) => {
  const [from, me, ours] = [Date.parse(attemptAt(run)) - CLOCKS_MS, await ownAccount(way, { ask }), way.remarks.read(way.remarks.written(writtenIn(input)))]
  const all = await way.answersTo({ ask }, pageIn(input), input.answers === undefined ? null : commentIn(input, 'answers'))
  return { found: all.filter((one) => one.by?.id === me && Date.parse(one.at) >= from && isSameWords(way.remarks.read(one.text), ours)).slice(0, 1).map(({ id }) => ({ comment: id })) }
}
export const deleteCloudComment: AppFunction = async ({ input, ask }) => {
  const comment = commentIn(input, 'comment')
  const { place } = await placeOf({ ask }, comment)
  await ask({ method: 'DELETE', path: `/api/v2/${place}-comments/{comment}` }, { comment })
  return {}
}
export const deleteOwnComment: AppFunction = async ({ input, ask }) => {
  const comment = commentIn(input, 'comment')
  checkedKind(await contentOf({ ask }, comment, { expand: 'version' }), 'comment', comment)
  await ask({ method: 'DELETE', path: '/rest/api/content/{comment}' }, { comment })
  return {}
}
export const gone = (isLeft: (parts: Asks, input: JsonObject) => Promise<unknown>): AppFunction => async ({ input, ask }) => {
  try {
    await isLeft({ ask }, input)
    return { found: [] }
  } catch (error) {
    if (isNotThere(error)) return { found: [{}] }
    throw error
  }
}
