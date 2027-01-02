/**
 * Up to fifty new issues with one request, each with its own result: https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/#api-rest-api-3-issue-bulk-post
 *
 * Jira makes those that are right and says of the others what is wrong. Each one carries the mark of the attempt with its place in the list. When no answer
 * came, those that are there are found by it, and only the others go out again. The same issue that the same run has made before is given back.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput, NotAllowed, NotReady, NotYet } from '../../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../../json.ts'
import { fieldNameOf } from '../../names.ts'
import { isText, NOTHING_BEGUN, squeezed, stillComing, versionOf } from '../common.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import { inNames, INPUTS, issueFor, type Metas, namedFields, type Screens } from './fields.ts'
import { withThisMark } from './found.ts'
import { type Asks, getWith, type Issue, keyOf, linkTo, type Many, MARK, projectIn, refusal, send, type Way, within } from './shared.ts'

const MOST = 50
interface Wanted { title: string; digest: string; fields: JsonObject | null; metas: Metas; reason: string | null; /** Only a right is missing. */ isRight?: false }
interface Noted { attempts: string[]; begunAt: string; made: Record<string, string> }

/** The same question goes out once in one call: fifty issues have few kinds and few people. */
function remembering<T extends Asks>(parts: T): T {
  const kept = new Map<string, ReturnType<T['ask']>>()
  const ask: Asks['ask'] = (request, values, how) => {
    if (request.method !== 'GET' || how !== undefined) return parts.ask(request, values, how)
    const key = JSON.stringify([request, values])
    if (!kept.has(key)) kept.set(key, parts.ask(request, values) as ReturnType<T['ask']>)
    return kept.get(key)!
  }
  return { ...parts, ask }
}
/** A field of the company by the name that people see: the call names it so too. */
const inTitles = (metas: Metas, reason: string): string =>
  Object.entries(metas).reduce((words, [id, { name }]) => (Object.hasOwn(INPUTS, id) ? words : words.replaceAll(`"${fieldNameOf(id)}" (${name})`, `"${name}"`).replaceAll(`"${fieldNameOf(id)}"`, `"${name}"`)), reason)
/** Each one as Jira takes it, or why it cannot be made. Nothing goes out before all of them were looked at. */
async function wantedIn(way: Way, parts: FunctionParts, project: string): Promise<Wanted[]> {
  const [asking, screens, all] = [remembering(parts), new Map() as Screens, [] as Wanted[]]
  const seen = new Map<string, number>()
  for (const { fields: own, ...one } of parts.input.issues as JsonObject[]) {
    const same = await versionOf([project, one as Json, own ?? null])
    // two of the same in one list are two
    const times = seen.get(same) ?? 0
    seen.set(same, times + 1)
    const wanted = { title: String(one.title), digest: `${same.slice(0, 16)}${times === 0 ? '' : `.${times}`}` }
    let its: Metas = {}
    try {
      const fields = await issueFor(way, asking, { ...one, project }, (metas) => namedFields((its = metas), own), screens)
      all.push({ ...wanted, fields, metas: its, reason: null })
    } catch (error) {
      if (!(error instanceof BadInput || error instanceof NotAllowed)) throw error
      all.push({ ...wanted, fields: null, metas: its, reason: inTitles(its, error.message), ...(error instanceof NotAllowed && { isRight: false as const }) })
    }
  }
  return all
}
const markOf = (attempt: string, place: number): JsonObject[] => [{ key: MARK, value: { attempts: [attempt], place } }]
const placeIn = ({ properties }: Issue): number | null => { const mark = properties?.[MARK]; return isObject(mark) && typeof mark.place === 'number' ? mark.place : null }
interface Answer { issues?: Array<{ key: string }>; errors?: Array<{ failedElementNumber: number; elementErrors: Json }> }

const makeIssues = (way: Way): AppFunction => async (parts) => {
  const { input, run, known, now, note, settings } = parts
  const project = within(parts, projectIn(input))
  if ((input.issues as Json[]).length > MOST) throw new BadInput(`At most ${MOST} issues go at once.`)
  if (isObject(known?.answer)) return known.answer
  const wanted = await wantedIn(way, parts, project)
  const keys = new Map<number, { issue: string; isNew: boolean }>()
  const noted: Noted = { attempts: [], begunAt: now().toISOString(), made: {} }
  if (known !== null) {
    const { attempts, begunAt, made } = known as unknown as Noted
    const left = stillComing(now(), begunAt)
    if (left > 0) throw new NotYet('No answer came from Jira, and it may still be at work on the issues.', left)
    Object.assign(noted, { attempts: [...attempts], made })
    for (const attempt of attempts) {
      const found = await withThisMark(way, { ...parts, run: { ...run, attempt } }, { projects: [project], titles: new Set(wanted.map(({ title }) => squeezed(title))), count: wanted.length })
      for (const one of found) { const place = placeIn(one); if (place !== null) keys.set(place, { issue: keyOf(one), isNew: true }) }
    }
    if (keys.size > 0) note(`The first answer of Jira was lost. ${keys.size} of the issues were there already, and only the others were made now.`)
  }
  const before = Object.assign({}, ...(await parts.inRun()).map((one) => (isObject(one.made) ? one.made : {}))) as Record<string, string>
  for (const [place, { digest }] of wanted.entries()) if (!keys.has(place) && before[digest] !== undefined) keys.set(place, { issue: before[digest], isNew: false })
  const madeNow = () => Object.fromEntries(wanted.flatMap(({ digest }, place) => { const one = keys.get(place); return one ? [[digest, one.issue]] : [] }))
  const sent = wanted.flatMap(({ fields, metas }, place) => (fields !== null && !keys.has(place) ? [{ place, fields, metas }] : []))
  if (sent.length > 0) {
    noted.attempts = [...new Set([...noted.attempts, run.attempt!])]
    await parts.writeDown({ ...noted, made: madeNow() } as unknown as JsonObject)
    const { value } = await send(parts, 'POST', '/issue/bulk', {}, { issueUpdates: sent.map(({ place, fields }) => ({ fields, properties: markOf(run.attempt!, place) })) }, { takes: [400] })
    const { issues = [], errors = [] } = (isObject(value) ? value : {}) as unknown as Answer
    for (const { failedElementNumber, elementErrors } of errors) wanted[sent[failedElementNumber]!.place]!.reason = refusal(inNames(sent[failedElementNumber]!.metas, elementErrors))
    const rest = sent.filter((_, index) => !errors.some(({ failedElementNumber }) => failedElementNumber === index))
    if (rest.length !== issues.length) throw new TypeError('another number of issues')
    for (const [index, { key }] of issues.entries()) keys.set(rest[index]!.place, { issue: keyOf({ key }), isNew: true })
  }
  if (keys.size === 0) {
    const why = wanted.every(({ isRight }) => isRight === false) ? NotAllowed : BadInput
    throw new why(`None of them can be made. ${wanted.map(({ title, reason }, place) => `${place + 1}. "${startOf(title, 80)}": ${reason}`).slice(0, 5).join(' ')}${wanted.length > 5 ? ` And ${wanted.length - 5} more.` : ''}`)
  }
  const all = wanted.map(({ title, reason }, place) => {
    const one = keys.get(place)
    return { number: place + 1, title, issue: one?.issue ?? null, link: one ? linkTo(way, settings, one.issue) : null, isNew: one?.isNew ?? false, reason: one ? null : reason }
  })
  const answer = { made: all.filter(({ isNew }) => isNew).length, there: all.filter(({ issue, isNew }) => issue !== null && !isNew).length, refused: all.filter(({ issue }) => issue === null).length, issues: all }
  // whoever asks again in this run gets those that are there
  await parts.writeDown({ ...noted, made: madeNow(), answer } as unknown as JsonObject, 'before')
  return answer
}
const madeIssues: AppFunction = async (parts) => {
  const { known, now } = parts
  if (known === null) return NOTHING_BEGUN
  if (isObject(known.answer)) {
    // Jira has said what became of each of them. The last one says whether that still holds
    const last = (known.answer.issues as JsonObject[]).findLast(({ issue }) => issue !== null)!
    return (await getWith(parts, '/issue/{issue}', { issue: last.issue! }, { fields: 'project' }, { takes: [404] })).status === 404 ? NOTHING_BEGUN : { found: [known.answer] }
  }
  if (isText(known.begunAt) && stillComing(now(), known.begunAt) > 0) throw new NotReady('No answer came from Jira, and it may still be at work on the issues.')
  return NOTHING_BEGUN
}

export const MANY: Many = (way) => ({ 'make-issues': makeIssues(way), 'made-issues': madeIssues })
