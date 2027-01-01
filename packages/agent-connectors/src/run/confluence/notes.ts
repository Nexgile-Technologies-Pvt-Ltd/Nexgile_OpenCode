/**
 * What stands beside the text of a page: the notes at its words, and values that programs keep there.
 *
 * - The cloud: https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-comment/#api-inline-comments-comment-id-put and
 *   https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-content-properties/#api-pages-page-id-properties-get
 * - Own servers show whether a note is settled, and take no change of that: https://developer.atlassian.com/server/confluence/rest/v10223/api-group-content-property/
 */
import { BadInput } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { inAnswer, NOTHING_BEGUN } from '../common.ts'
import type { AppFunction } from '../index.ts'
import { commented, writeCloudComment, writeOwnComment } from './comments.ts'
import { type Asks, checkedKind, commentIn, type CommentV2, commentOwn, contentOf, get, isSettled, OF_COMMENT, openPage, pageIn, some, TEXT, type Way } from './shared.ts'

// ── Notes at the words of a page ───────────────────────────────────────────────

const noNote = (comment: string) => new BadInput(`${comment} is no note in the text of a page. "read-notes-in-text" says which there are.`)
/** A note of the cloud with its text, because a change wants the whole of it again. */
async function cloudNote(parts: Asks, comment: string): Promise<CommentV2> {
  const { value, status } = await get(parts, '/api/v2/inline-comments/{comment}', { comment }, TEXT, { takes: [404] })
  if (status === 404) throw noNote(comment)
  return value as unknown as CommentV2
}
const answerNote = (way: Way): AppFunction => async (parts) => {
  const { ask } = parts
  const { note: _, ...input } = parts.input
  const note = commentIn(parts.input, 'note')
  if (way.isCloud) {
    if (isSettled(await cloudNote({ ask }, note))) throw new BadInput('This note is settled. "open-note-again" opens it, and then somebody can answer it.')
  } else {
    const one = commentOwn(checkedKind(await contentOf({ ask }, note, { expand: OF_COMMENT }), 'comment', note))
    if (one.on === null) throw noNote(note)
    if (one.isResolved) throw new BadInput('This note is settled, and Confluence Data Center opens one again only in the browser.')
  }
  return (way.isCloud ? writeCloudComment : writeOwnComment)({ ...parts, input: { ...input, answers: note } })
}

/** The same answer, written by us since this attempt began. */
const answeredNote = (way: Way): AppFunction => ({ input: { note, ...input }, ...parts }) => commented(way)({ ...parts, input: { ...input, answers: note! } })

const settleNote = (way: Way, toSettled: boolean): AppFunction => async ({ input, known, writeDown, ask }) => {
  const note = commentIn(input, 'note')
  const one = await cloudNote({ ask }, note)
  if (one.parentCommentId !== undefined) throw new BadInput('This is an answer. Give the number of the note itself.')
  if (one.resolutionStatus === 'dangling') throw new BadInput('The words at which this note stood are gone from the page, so it is settled for good.')
  if (isSettled(one) !== toSettled) {
    if (known === null) await writeDown({ isSettled: !toSettled })
    const body = { representation: 'atlas_doc_format', value: inAnswer(one.body?.atlas_doc_format?.value, 'the text of the note') }
    await ask({ method: 'PUT', path: '/api/v2/inline-comments/{note}', body: '${input.data}' }, { note, data: { version: { number: inAnswer(one.version.number, 'the version of the note') + 1 }, body, resolved: toSettled } })
  } else if (known === null) throw new BadInput(toSettled ? 'This note is settled already.' : 'This note is open.')
  return { note, page: one.pageId ?? null, isSettled: toSettled }
}
const settledNote = (way: Way, toSettled: boolean): AppFunction => async ({ input, known, ask }) => {
  if (known === null) return NOTHING_BEGUN
  const one = await cloudNote({ ask }, commentIn(input, 'note'))
  return { found: isSettled(one) === toSettled ? [{ note: one.id, page: one.pageId ?? null, isSettled: toSettled }] : [] }
}

// ── Values of programs ────────────────────────────────────────────────────────

interface Property { id?: string; key: string; value: Json; version?: { number: number } }
const MOST_PROPERTIES = 1_000
/** https://developer.atlassian.com/cloud/confluence/content-properties/: at most 32 KB of JSON */
const MOST_OF_A_VALUE = 32_768
const keyIn = ({ key }: JsonObject): string => {
  if (typeof key !== 'string' || !/^[\w.:-]{1,255}$/.test(key)) throw new BadInput('"key" has letters, digits and the signs . _ : - only, such as "review.state".')
  return key
}
const said = (value: Json): { value: string; isJson: boolean } => (typeof value === 'string' ? { value, isJson: false } : { value: JSON.stringify(value), isJson: true })
const propertiesOf = (way: Way, parts: Asks, page: string): Promise<Property[]> =>
  some<Property>(parts, way.isCloud ? { path: '/api/v2/pages/{page}/properties', values: { page }, each: 250 } : { path: '/rest/api/content/{page}/property', values: { page }, query: { expand: 'version' } }, MOST_PROPERTIES)
async function propertyOf(way: Way, parts: Asks, page: string, key: string): Promise<Property | null> {
  if (way.isCloud) return (await some<Property>(parts, { path: '/api/v2/pages/{page}/properties', values: { page }, query: { key } }, 1, (one) => one.key === key))[0] ?? null
  const { value, status } = await get(parts, '/rest/api/content/{page}/property/{key}', { page, key }, { expand: 'version' }, { takes: [404] })
  return status === 404 ? null : (value as unknown as Property)
}
const readProperties = (way: Way): AppFunction => async ({ input, limit, ask }) => {
  const page = await openPage(way, { ask }, pageIn(input))
  const all = (await propertiesOf(way, { ask }, page.id)).filter(({ key }) => input.key === undefined || key === input.key)
  return { properties: all.slice(0, limit + 1).map(({ key, value }) => ({ key, ...said(value) })) }
}
/** Nothing in "value" takes the property away. The answer has the value of before, for whoever takes this back. */
function valueIn({ value, isJson }: JsonObject): { value: Json } | null {
  if (value === null || value === undefined) return null
  const text = String(value)
  if (new TextEncoder().encode(text).length > MOST_OF_A_VALUE) throw new BadInput('A property takes at most 32 KB.')
  if (isJson !== true) return { value: text }
  try {
    return { value: JSON.parse(text) as Json }
  } catch {
    throw new BadInput('"value" is no JSON. Leave "isJson" out for a text.')
  }
}
const isSameValue = (there: Property | null, wanted: { value: Json } | null): boolean => (there === null || wanted === null ? there === wanted : inOrder(there.value) === inOrder(wanted.value))
/** A system may give the fields of a value back in another order. */
const inOrder = (value: Json): string => JSON.stringify(value, (_, one: Json) => (one !== null && typeof one === 'object' && !Array.isArray(one) ? Object.fromEntries(Object.entries(one).sort(([a], [b]) => (a < b ? -1 : 1))) : one))
const writeProperty = (way: Way): AppFunction => async ({ input, known, writeDown, ask }) => {
  const [page, key, wanted] = [await openPage(way, { ask }, pageIn(input)), keyIn(input), valueIn(input)]
  const there = await propertyOf(way, { ask }, page.id, key)
  const before = known === null ? (there === null ? { value: null, isJson: null } : said(there.value)) : (known.before as JsonObject)
  if (known === null) await writeDown({ before }, 'before')
  if (!isSameValue(there, wanted)) {
    const at = way.isCloud ? { path: '/api/v2/pages/{page}/properties', its: '/api/v2/pages/{page}/properties/{property}', property: there === null ? '' : inAnswer(there.id, 'the number of the property') } : { path: '/rest/api/content/{page}/property', its: '/rest/api/content/{page}/property/{property}', property: key }
    const next = { ...(there?.id !== undefined && !way.isCloud && { id: there.id }), key, ...(wanted !== null && { value: wanted.value }), ...(there !== null && { version: { number: inAnswer(there.version?.number, 'the version of the property') + 1 } }) }
    if (there === null) await ask({ method: 'POST', path: at.path, body: '${input.next}' }, { page: page.id, next })
    else if (wanted === null) await ask({ method: 'DELETE', path: at.its }, { page: page.id, property: at.property })
    else await ask({ method: 'PUT', path: at.its, body: '${input.next}' }, { page: page.id, property: at.property, next })
  }
  return { page: page.id, key, before: before.value ?? null, beforeIsJson: before.isJson ?? null }
}
const wroteProperty = (way: Way): AppFunction => async ({ input, known, ask }) => {
  if (known === null) return { found: [], goesOn: true }
  const [page, key] = [pageIn(input), keyIn(input)]
  return { found: isSameValue(await propertyOf(way, { ask }, page, key), valueIn(input)) ? [{ page, key, before: (known.before as JsonObject).value ?? null, beforeIsJson: (known.before as JsonObject).isJson ?? null }] : [], goesOn: true }
}
/** The same the other way round: the names of what goes in are those of what the other one has given. */
const isBack = (one: AppFunction): AppFunction => async ({ input: { before, beforeIsJson, ...input }, ...parts }) => {
  const turned = ({ before: value = null, beforeIsJson: isJson = null, ...rest }: JsonObject): JsonObject => ({ ...rest, value, isJson })
  const answer = (await one({ ...parts, input: { ...input, value: before ?? null, isJson: beforeIsJson ?? null } })) as JsonObject
  return Array.isArray(answer.found) ? { ...answer, found: (answer.found as JsonObject[]).map(turned) } : turned(answer)
}

export const noteFunctions = (way: Way): Readonly<Record<string, AppFunction>> => ({
  'answer-note': answerNote(way), 'answered-note': answeredNote(way), 'read-properties': readProperties(way), 'write-property': writeProperty(way), 'wrote-property': wroteProperty(way),
  'put-property-back': isBack(writeProperty(way)), 'property-is-back': isBack(wroteProperty(way)),
  // in a data center only the browser settles a note
  ...(way.isCloud && { 'settle-note': settleNote(way, true), 'open-note-again': settleNote(way, false), 'settled-note': settledNote(way, true), 'opened-note': settledNote(way, false) }),
})
