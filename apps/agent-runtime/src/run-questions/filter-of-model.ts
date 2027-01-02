/**
 * The filter of the runs as a model writes it for a question (OBS-6), read into the words of the address of the page "Runs". From there it goes through
 * `finderOf` like the filter of a person, so what a tool counts is what the page shows.
 */
import { dayOf, startOfDay } from '@nexgile/agent-runtime/ledger'
import type { FilterWords } from '@nexgile/agent-runtime/run-questions'
import { ANY_MODEL, type RunChoices } from '@nexgile/agent-runtime/store'
import { startOf } from '@nexgile/agent-spec/cut'
import { LAST, timesOf } from '../runs/finder.ts'
import type { titlesIn } from '../runs/workflow-titles.ts'

/** What the model reads when it asked for something that cannot be asked. */
export class WrongFilter extends Error {}

/** What there is in the runs that the person may see, with the names that the model has for it. */
export class Known {
  private readonly releaseOf: Map<string, string>
  private readonly releaseName: Map<string, string>

  constructor(
    readonly choices: RunChoices,
    readonly titleOf: ReturnType<typeof titlesIn>,
  ) {
    this.releaseOf = new Map(choices.releases.map(({ package: of, id, version }) => [`${of} ${version}`, id]))
    this.releaseName = new Map(choices.releases.map(({ package: of, id, version }) => [id, `${of} ${version}`]))
  }

  packages(): string[] {
    return [...new Set(this.choices.workflows.map((one) => one.package))]
  }
  /** `refund 1.8.0`, as the model writes it. */
  release(id: string): string {
    return this.releaseName.get(id) ?? id
  }
  /** `Refunds 1.8.0`, as a person reads it. */
  releaseForPeople(id: string): string {
    const found = this.choices.releases.find((one) => one.id === id)
    return found ? `${this.titleOf.package(found.package) ?? found.package} ${found.version}` : id
  }
  releaseIds(text: string): string[] {
    const wanted = text.trim().toLowerCase()
    return [...this.releaseOf].flatMap(([name, id]) => (name.toLowerCase() === wanted || this.releaseForPeople(id).toLowerCase() === wanted || name.toLowerCase().endsWith(` ${wanted}`) ? [id] : []))
  }
}

const list = (names: readonly string[]): string => (names.length === 0 ? 'none' : names.slice(0, 40).join(', '))
const DAY = /^\d{4}-\d{2}-\d{2}$/
const MOMENT = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z)?$/
const isDay = (text: string): boolean => DAY.test(text) && !Number.isNaN(Date.parse(text)) && new Date(text).toISOString().startsWith(text)

/** `2026-12-25`, or a time that the clock on the wall of the area shows, as the words of the filter: a day, or a moment in UTC. */
export function timeWords(text: string, timeZone: string): string {
  const said = text.trim()
  if (isDay(said)) return said
  const [, day, hour, minute, isUtc] = MOMENT.exec(said) ?? []
  if (day === undefined || !isDay(day) || Number(hour) > 23 || Number(minute) > 59) throw new WrongFilter(`"${startOf(said, 40)}" is not a time. Write a day such as 2026-12-25, or a time such as 2026-12-25 09:30.`)
  if (isUtc) return new Date(said.replace(' ', 'T')).toISOString()
  const [year, month, date] = day.split('-').map(Number) as [number, number, number]
  const wanted = Number(hour) * 60 + Number(minute)
  const start = startOfDay(year, month, date, timeZone).getTime()
  // on the two days on which the clocks change, an hour later is not an hour more on the clock
  const shown = (at: number): number => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).formatToParts(at).map(({ type, value }) => [type, Number(value)]))
    return parts.hour! * 60 + parts.minute!
  }
  const first = start + wanted * 60_000
  const fits = [first, first - 3_600_000, first + 3_600_000].find((at) => shown(at) === wanted && dayOf(new Date(at), timeZone) === day)
  return new Date(fits ?? first).toISOString()
}

const STATES: Record<string, string> = { open: 'queued,running,waiting,paused', bad: 'failed,overdue' }
const PLAIN_STATES = ['waiting', 'failed', 'overdue', 'done', 'canceled', 'queued', 'running', 'paused']
const STARTS = ['person', 'api', 'schedule', 'event', 'workflow']
const FIELDS = ['package', 'workflow', 'agent', 'tool', 'release', 'model', 'state', 'error', 'started_by', 'search', 'longer_than_seconds', 'dearer_than_usd', 'last', 'from', 'to', 'as_page']
/** What a page can ask for and the model never reads: a person or a key, a choice of a connection, a tag, a cost centre, what stands in the record, and a text that somebody has typed. With `as_page` it holds all the same. */
export const OF_PAGE = ['who', 'choice', 'tag', 'costCentre', 'proof', 'search'] as const
/** What the model reads of the filter of a page: one value, meant as it stands. Everything else of it holds too, and the model hears that there is more. */
const READ = ['package', 'workflow', 'agent', 'tool', 'model', 'error', 'startedBy', 'state', 'release', 'longerThanMs', 'dearerThanUsd', 'last', 'from', 'to']
/** It has one value, and is not asked the other way round. */
const isPlain = (filter: FilterWords, field: string): boolean =>
  filter[field] !== undefined && !filter.not?.split(',').includes(field) && (['state', 'search'].includes(field) || !filter[field].includes(['model', 'tag', 'costCentre'].includes(field) ? '\n' : ','))
export const isRead = (filter: FilterWords, field: string): boolean => READ.includes(field) && isPlain(filter, field)
export const isOfPage = (filter: FilterWords, field: string): boolean => (OF_PAGE as readonly string[]).includes(field) && isPlain(filter, field)

/** With other words in the place of some. Those are meant as they stand, also where the filter asked for the other way round. */
export function withWords({ not, ...filter }: FilterWords, words: FilterWords): FilterWords {
  const left = not?.split(',').filter((field) => words[field] === undefined && filter[field] !== undefined) ?? []
  return { ...filter, ...words, ...(left.length > 0 && { not: left.join(',') }) }
}

/** An amount or a time of the model: a number, also as text. */
const numberOf = (field: string, value: unknown, most: number): number => {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  if (typeof number !== 'number' || !Number.isFinite(number) || number < 0 || number > most) throw new WrongFilter(`"${field}" is a number from 0 to ${most}.`)
  return number
}

/** `now`: when the person asked. Nothing after it is looked at, so the same question finds the same runs again. */
export function filterOfModel(given: unknown, known: Known, { timeZone, now }: { timeZone: string; now: Date }, ofPage: FilterWords = {}): FilterWords {
  if (given === undefined || given === null) return { to: now.toISOString() }
  if (typeof given !== 'object' || Array.isArray(given)) throw new WrongFilter('"filter" is an object.')
  const asked = Object.fromEntries(Object.entries(given as Record<string, unknown>).filter(([, value]) => value !== null && value !== undefined && value !== '' && !(Array.isArray(value) && value.length === 0)))
  const strange = Object.keys(asked).filter((field) => !FIELDS.includes(field))
  if (strange.length > 0) throw new WrongFilter(`"filter" has no field ${list(strange.map((field) => `"${startOf(field, 40)}"`))}. It has: ${FIELDS.join(', ')}.`)
  const textOf = (field: string): string | undefined => {
    const value = asked[field]
    if (value === undefined) return undefined
    if (typeof value !== 'string') throw new WrongFilter(`"${field}" is a text.`)
    return value.trim()
  }
  if (asked.as_page !== undefined && typeof asked.as_page !== 'boolean') throw new WrongFilter('"as_page" is true or left out.')
  // "these runs": the whole filter of the page, and what the model writes beside it takes the place of what stands there
  const { last: lastOfPage, from: fromOfPage, to: toOfPage, ...ofThePage } = asked.as_page ? ofPage : {}
  const kept: Record<string, string> = { ...ofThePage }
  /** What the model asks for itself. */
  const words: Record<string, string> = {}
  const onePackage = (): string | undefined => words.package ?? (isRead(kept, 'package') ? kept.package : undefined)
  const { choices, titleOf } = known

  const wanted = textOf('package')
  if (wanted !== undefined) {
    const found = known.packages().find((id) => id === wanted) ?? known.packages().find((id) => titleOf.package(id)?.toLowerCase() === wanted.toLowerCase())
    if (found === undefined) throw new WrongFilter(`There is no package "${startOf(wanted, 60)}" in these runs. There are: ${list(known.packages())}.`)
    // no run is of two packages
    if (onePackage() !== found) for (const field of ['workflow', 'agent', 'tool', 'release']) delete kept[field]
    words.package = found
  }
  const inPackage = (field: 'workflow' | 'agent' | 'tool', all: ReadonlyArray<{ package: string; id: string; title: string | null }>): void => {
    const name = textOf(field)
    if (name === undefined) return
    const here = all.filter((one) => onePackage() === undefined || one.package === onePackage())
    const byId = here.filter(({ id }) => id === name)
    const found = byId.length > 0 ? byId : here.filter(({ title }) => title?.toLowerCase() === name.toLowerCase())
    const packages = [...new Set(found.map((one) => one.package))]
    if (packages.length === 0) throw new WrongFilter(`There is no ${field} "${startOf(name, 60)}" in these runs. There are: ${list(here.map(({ id }) => id))}.`)
    if (packages.length > 1) throw new WrongFilter(`The packages ${list(packages)} all have a ${field} "${name}". Say in "package" which one is meant.`)
    words.package = packages[0]!
    words[field] = found[0]!.id
  }
  inPackage('workflow', choices.workflows.map(({ package: of, workflow }) => ({ package: of, id: workflow, title: titleOf.workflow(of, workflow) })))
  inPackage('agent', choices.agents.map(({ package: of, name }) => ({ package: of, id: name, title: titleOf.agent(of, name) })))
  inPackage('tool', choices.tools.map(({ package: of, name }) => ({ package: of, id: name, title: titleOf.tool(of, name) })))

  const release = textOf('release')
  if (release !== undefined) {
    const ids = known.releaseIds(release).filter((id) => onePackage() === undefined || choices.releases.some((one) => one.id === id && one.package === onePackage()))
    if (ids.length !== 1) throw new WrongFilter(`${ids.length === 0 ? `There is no release "${startOf(release, 60)}" in these runs` : `Several packages have a release "${release}"`}. There are: ${list(choices.releases.map(({ id }) => known.release(id)))}.`)
    words.release = ids[0]!
  }
  const oneOf = (field: string, to: string, all: readonly string[]): void => {
    const name = textOf(field)
    if (name === undefined) return
    const found = all.find((one) => one === name) ?? all.find((one) => one.toLowerCase() === name.toLowerCase() || one.slice(one.indexOf('/') + 1).toLowerCase() === name.toLowerCase())
    if (found === undefined) throw new WrongFilter(`There is no ${field.replace('_', ' ')} "${startOf(name, 60)}" in these runs. There are: ${list(all)}.`)
    words[to] = found
  }
  // no matter which, as the page Cost asks for the runs behind its numbers
  if (textOf('model') === ANY_MODEL) words.model = ANY_MODEL
  else oneOf('model', 'model', choices.models)
  oneOf('error', 'error', choices.errors)
  oneOf('started_by', 'startedBy', STARTS)
  const state = textOf('state')
  if (state !== undefined) {
    if (!Object.hasOwn(STATES, state) && !PLAIN_STATES.includes(state)) throw new WrongFilter(`"state" is one of ${[...Object.keys(STATES), ...PLAIN_STATES].join(', ')}.`)
    words.state = STATES[state] ?? state
  }
  const search = textOf('search')
  if (search !== undefined) words.search = startOf(search, 200)
  if (asked.longer_than_seconds !== undefined) words.longerThanMs = String(Math.round(numberOf('longer_than_seconds', asked.longer_than_seconds, 1e9) * 1000))
  if (asked.dearer_than_usd !== undefined) words.dearerThanUsd = numberOf('dearer_than_usd', asked.dearer_than_usd, 1e6).toFixed(9).replace(/\.?0+$/, '')

  const times = { last: textOf('last'), from: textOf('from'), to: textOf('to') }
  return { ...withWords(kept, words), ...timesOfModel(Object.values(times).some((time) => time !== undefined) ? times : { last: lastOfPage, from: fromOfPage, to: toOfPage }, { timeZone, now }) }
}

/** A time that has an end, as days and moments: "the last 7 days" of a question that was asked at noon ends at noon. */
export function timesOfModel({ last, from, to }: { last?: string; from?: string; to?: string }, { timeZone, now }: { timeZone: string; now: Date }): FilterWords {
  if (last !== undefined && from === undefined && to === undefined) {
    if (!Object.hasOwn(LAST, last)) throw new WrongFilter(`"last" is one of ${Object.keys(LAST).join(', ')}. For another time, take "from" and "to".`)
    const begin = timesOf({ last: last as keyof typeof LAST }, timeZone, now).from!
    return { from: LAST[last as keyof typeof LAST].per === 'day' ? dayOf(begin, timeZone) : begin.toISOString(), to: now.toISOString() }
  }
  const [first, end] = [from, to].map((time) => (time === undefined ? undefined : timeWords(time, timeZone)))
  const today = dayOf(now, timeZone)
  const isAhead = first !== undefined && (first.length === 10 ? first > today : first >= now.toISOString())
  if (isAhead) throw new WrongFilter('This time is still to come, so there are no runs in it. What will be cannot be answered: call answer with "cannot": "future".')
  const isOpen = end === undefined || (end.length === 10 ? end >= today : end >= now.toISOString())
  const times: FilterWords = { ...(first !== undefined && { from: first }), to: isOpen ? now.toISOString() : end! }
  try {
    timesOf(times, timeZone, now)
  } catch {
    throw new WrongFilter('"to" is not after "from".')
  }
  return times
}
