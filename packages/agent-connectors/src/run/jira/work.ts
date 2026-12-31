/**
 * Hours that people have written down for an issue.
 *
 * - The cloud: https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-worklogs/
 * - A data center: https://docs.atlassian.com/software/jira/docs/api/REST/latest/#api/2/issue-getIssueWorklog
 * - How long a day of work is: https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-jira-settings/#api-rest-api-3-configuration-get
 *
 * A mark of ours can stand with a work log of the cloud. A data center has none, so there a lost one is known by who wrote it, for when, how long and since when.
 */
import { BadInput, NotAllowed } from '../../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../../json.ts'
import { numberIn } from '../atlassian.ts'
import { dayOf, momentAt } from '../clock.ts'
import { attemptAt, CLOCKS_MS, isNotThere, isText, NOTHING_BEGUN, textOrNull } from '../common.ts'
import { isDay } from '../days.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import { asTime, attemptsIn, eachPage, get, type Held, idOf, issueIn, type Many, MARK, marked, myself, opened, sendAllowed, type Way } from './shared.ts'

interface Work { id: string; author?: JsonObject; comment?: Json; created: string; updated: string; started: string; timeSpent: string; timeSpentSeconds: number; properties?: Array<{ key: string; value: Json }> }
const workFrom = (way: Way, one: Work): JsonObject => ({
  log: textOrNull(one.id), by: (one.author?.[way.person] ?? null) as Json, byName: (one.author?.displayName ?? null) as Json, time: one.timeSpent, minutes: typeof one.timeSpentSeconds === 'number' ? Math.round(one.timeSpentSeconds / 60) : null, startedAt: asTime(one.started),
  text: one.comment === undefined || one.comment === null || one.comment === '' ? null : way.texts.read(one.comment), madeAt: asTime(one.created), changedAt: asTime(one.updated),
})
const worksOf = (parts: Held, issue: string, query: Record<string, Json | undefined> = {}, most?: number): Promise<Work[]> => eachPage(parts, '/issue/{issue}/worklog', { issue }, query, { name: 'worklogs', page: 100, ...(most !== undefined && { most }) })
const readWork = (way: Way): AppFunction => async (parts) => {
  const { input, limit } = parts
  const [from, to] = [isText(input.since) ? Date.parse(input.since) : null, isText(input.until) ? Date.parse(input.until) : null]
  const issue = await opened(parts, issueIn(input))
  // only the cloud can leave out what began before
  const all = await worksOf(parts, issue, way.isCloud ? { startedAfter: from === null ? undefined : from - 1, startedBefore: to ?? undefined } : {}, from === null && to === null ? limit + 1 : undefined)
  return { logs: all.filter(({ started }) => (from === null || Date.parse(started) >= from) && (to === null || Date.parse(started) < to)).map((one) => workFrom(way, one)) }
}

// ── How long, and when ────────────────────────────────────────────────────────

const PART = /^(\d+(?:[.,]\d+)?)\s*(w|d|h|m)$/
/** "2h 30m", as people write it in Jira. A day and a week are as long as the company says. */
export async function secondsIn(parts: Held, value: Json | undefined): Promise<number> {
  const words = String(value).trim().toLowerCase().replace(/(\d)\s+(?=[wdhm]\b)/g, '$1').replace(/([wdhm])(?=\d)/g, '$1 ').split(/\s+/)
  const found = words.map((one) => PART.exec(one))
  if (found.some((one) => one === null) || new Set(found.map((one) => one![2])).size < found.length) throw new BadInput('"time" has to be a time such as "2h 30m", with w for weeks, d for days, h for hours and m for minutes.')
  const [hour, needsDays] = [3_600, found.some((one) => one![2] === 'd' || one![2] === 'w')]
  const { workingHoursPerDay: hours = 8, workingDaysPerWeek: days = 5 } = needsDays ? ((await get<{ timeTrackingConfiguration?: { workingHoursPerDay?: number; workingDaysPerWeek?: number } }>(parts, '/configuration')).timeTrackingConfiguration ?? {}) : {}
  const each: Readonly<Record<string, number>> = { m: 60, h: hour, d: hours * hour, w: days * hours * hour }
  const seconds = Math.round(found.reduce((sum, one) => sum + Number(one![1]!.replace(',', '.')) * each[one![2]!]!, 0))
  if (seconds < 60) throw new BadInput('"time" has to be a minute at least.')
  return seconds
}
/** Jira takes a time only with its zone at the end, and without a colon in it. */
const written = (at: number): string => new Date(at).toISOString().replace('Z', '+0000')
const MORNING = 9 * 60
/** A day alone is one where the person of the connection is, and the work began there in the morning. */
async function startIn(way: Way, parts: Held & Pick<FunctionParts, 'input'>): Promise<number | null> {
  const { startedAt, day } = parts.input
  if (startedAt !== undefined && day !== undefined) throw new BadInput('Write "startedAt" or "day", not both.')
  if (isText(startedAt)) return Date.parse(startedAt)
  if (day === undefined) return null
  if (!isDay(day)) throw new BadInput('"day" has to be a day such as 2027-01-14.')
  return momentAt(dayOf(day), MORNING, (await myself(way, parts)).zone)
}
const HOW: Readonly<Record<string, string>> = { less: 'auto', stays: 'leave' }
/** What is left to do goes down with it, as Jira does it by itself, or stays. */
const estimateIn = ({ estimate }: JsonObject): { query: Record<string, string> } => ({ query: { adjustEstimate: HOW[String(estimate ?? 'less')]! } })

const writeWork = (way: Way): AppFunction => async (parts) => {
  const { input, run, known, now, writeDown } = parts
  const issue = await opened(parts, issueIn(input))
  const seconds = isObject(known) ? Number(known.seconds) : await secondsIn(parts, input.time)
  // the same moment again when it goes a second time
  const at = isObject(known) ? Number(known.at) : ((await startIn(way, parts)) ?? Math.floor(now().getTime() / 60_000) * 60_000 - seconds * 1_000)
  if (known === null) await writeDown({ seconds, at })
  const { value } = await sendAllowed('Work On Issues', parts, 'POST', '/issue/{issue}/worklog', { issue }, { timeSpentSeconds: seconds, started: written(at), ...(isText(input.text) && { comment: way.texts.written(input.text) }), ...(way.isCloud && { properties: marked([], run) }) }, estimateIn(input))
  return { ...workFrom(way, value as unknown as Work), issue }
}
const writtenWork = (way: Way): AppFunction => async (parts) => {
  const { input, run, known } = parts
  if (known === null) return { found: [] }
  const issue = issueIn(input)
  const [at, from] = [Number(known.at), Date.parse(attemptAt(run)) - CLOCKS_MS]
  const all = await worksOf(parts, issue, way.isCloud ? { startedAfter: at - 1, startedBefore: at + 1, expand: 'properties' } : {})
  const { me } = way.isCloud ? { me: '' } : await myself(way, parts)
  const isOurs = (one: Work): boolean => (way.isCloud
    ? attemptsIn({ [MARK]: one.properties?.find(({ key }) => key === MARK)?.value ?? null }).includes(run.attempt!)
    : one.author?.[way.person] === me && Date.parse(one.started) === at && one.timeSpentSeconds === Number(known.seconds) && Date.parse(one.created) >= from)
  return { found: all.filter(isOurs).map((one) => ({ ...workFrom(way, one), issue })) }
}
/** What people have written down about their own hours is theirs. */
async function ownWork(way: Way, parts: Held & Pick<FunctionParts, 'input'>): Promise<{ issue: string; work: Work }> {
  const issue = await opened(parts, issueIn(parts.input))
  const work = await get<Work>(parts, '/issue/{issue}/worklog/{log}', { issue, log: numberIn(parts.input, 'log', 'a work log') })
  if (work.author?.[way.person] !== (await myself(way, parts)).me) throw new NotAllowed('This work log is of somebody else. The connection changes only those that it has written itself.')
  return { issue, work }
}
const changeWork = (way: Way): AppFunction => async (parts) => {
  const { input, known, writeDown } = parts
  const { issue, work } = await ownWork(way, parts)
  const [seconds, at] = [input.time === undefined ? null : await secondsIn(parts, input.time), await startIn(way, parts)]
  const data = { ...(seconds !== null && { timeSpentSeconds: seconds }), ...(at !== null && { started: written(at) }), ...(input.text !== undefined && { comment: isText(input.text) ? way.texts.written(input.text) : way.isCloud ? null : '' }) }
  if (Object.keys(data).length === 0) throw new BadInput('Say what to change: nothing here does.')
  const before = known !== null && isObject(known.before) ? known.before : workFrom(way, work)
  if (known === null) await writeDown({ before }, 'before')
  // Jira takes the hours with every change
  const { value } = await sendAllowed('Edit Own Worklogs', parts, 'PUT', '/issue/{issue}/worklog/{log}', { issue, log: idOf(work) }, { timeSpentSeconds: work.timeSpentSeconds, ...data }, { ...estimateIn(input), mayRepeat: true })
  return { ...workFrom(way, value as unknown as Work), issue, before }
}
/** Jira takes the same hours twice as once, so it goes again at once when they are not there yet. */
const changedWork = (way: Way): AppFunction => async (parts) => {
  const { input, known } = parts
  if (!isObject(known?.before)) return NOTHING_BEGUN
  const { issue, work } = await ownWork(way, parts)
  const [seconds, at, text] = [input.time === undefined ? null : await secondsIn(parts, input.time), await startIn(way, parts), workFrom(way, work).text]
  const isSo = (seconds === null || work.timeSpentSeconds === seconds) && (at === null || Date.parse(work.started) === at) && (input.text === undefined || text === (isText(input.text) ? way.texts.read(way.texts.written(input.text)) : null))
  return isSo ? { found: [{ ...workFrom(way, work), issue, before: known.before }] } : NOTHING_BEGUN
}
const deleteWork = (way: Way): AppFunction => async (parts) => {
  const { issue, work } = await ownWork(way, parts)
  await sendAllowed('Delete Own Worklogs', parts, 'DELETE', '/issue/{issue}/worklog/{log}', { issue, log: idOf(work) }, undefined, estimateIn(parts.input))
  return {}
}
const goneWork: AppFunction = async (parts) => {
  try {
    await get(parts, '/issue/{issue}/worklog/{log}', { issue: issueIn(parts.input), log: numberIn(parts.input, 'log', 'a work log') })
    return { found: [] }
  } catch (error) {
    if (isNotThere(error)) return { found: [{}] }
    throw error
  }
}

export const WORK: Many = (way) => ({ 'read-work-logs': readWork(way), 'write-work-log': writeWork(way), 'written-work-log': writtenWork(way), 'change-work-log': changeWork(way), 'changed-work-log': changedWork(way), 'delete-work-log': deleteWork(way), 'gone-work-log': goneWork })
