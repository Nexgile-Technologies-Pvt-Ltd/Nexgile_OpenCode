/**
 * The tools of a question about runs (OBS-6): each one reads the numbers of the runs that the person may see, through the filter of the page "Runs", and
 * gives them to the model as facts with their filter. Never a text of a case: a run has a mark here and no name, because its name is the key of a case, and
 * whoever writes to us can have chosen it.
 */
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { dayAfter, dayOf } from '@nexgile/agent-runtime/ledger'
import { COMPARED, type Compared, type Compares, compareTimes, dayWords, type Facts, type FilterWords, type InGroup, type Looked, type LooksWanted, momentWords, type NewFact, type OneTime, type Reason, type RunLooks, type Used } from '@nexgile/agent-runtime/run-questions'
import {
  type AreaTx, factsOfRuns, findRuns, groupsOfRuns, listRunChoices, listRuns, listWaitsFor, numbersOfRuns, oldestRunAt, rolesOf, RUN_GROUPS, type RunFinder, type RunGroup, type RunGroupBy, type RunNumbers, type RunSummary, type Store, stepsOfRun, topRuns, type UsedInRuns, usesOfRuns,
} from '@nexgile/agent-runtime/store'
import { startOf } from '@nexgile/agent-spec/cut'
import { z } from 'zod'
import type { Caller } from '../http/caller.ts'
import { barsFor, FINDER, finderOf, timesOf } from '../runs/finder.ts'
import { seesAllRuns } from '../runs/may-see.ts'
import { packagesForTitles, titlesIn } from '../runs/workflow-titles.ts'
import type { Runtime } from '../runtime.ts'
import { filterOfModel, isOfPage, isRead, Known, OF_PAGE, timesOfModel, timeWords, withWords, WrongFilter } from './filter-of-model.ts'

const DAY_MS = 86_400_000
/** What there is to ask for is that of the runs of so many days. */
const KNOWN_DAYS = 90
/** In a list for the model. */
const MOST_ROWS = 12
const MOST_BARS = 31
/** Of the time before a change, at least: a week has a weekend in it. */
const LEAST_DAYS_BEFORE = 7
/** Without a time in the question, the change is looked for in so many days. */
const SEARCHED_DAYS = 28
const MOST_STEPS = 15
const BAD = 'failed,overdue'
const Finder = z.object(FINDER)

export type LooksParts = Pick<Runtime, 'releases' | 'log'> & { store: Store }

/** Null: the person has no role in the area any more, or does not see every run any more, as they did when they asked. */
export async function looksFor(parts: LooksParts, wanted: LooksWanted): Promise<RunLooks | null> {
  const { areaId, personId, now, timeZone, seesAll } = wanted
  const titleOf = titlesIn(await packagesForTitles(parts, areaId))
  const forPerson = seesAll ? undefined : personId
  const found = await parts.store.inArea(areaId, async (tx) => {
    const roles = new Set((await rolesOf(tx, personId)).map(({ role }) => role))
    const caller: Caller = { kind: 'person', id: personId, name: '', email: null, groups: [], signInId: '', signedInAt: now, areas: new Map([[areaId, roles]]) }
    if (roles.size === 0 || (seesAll && !seesAllRuns(caller, areaId))) return null
    return { caller, choices: await listRunChoices(tx, { from: new Date(now.getTime() - KNOWN_DAYS * DAY_MS), to: now, forPerson }) }
  }, 'run_questions.choices')
  if (!found) return null
  const known = new Known(found.choices, titleOf)
  const looks = new Looks(parts, wanted, known, (words) => ({ ...finderOf(Finder.parse(words), { caller: found.caller, area: areaId, timeZone, now }), forPerson }))
  return {
    about: looks.about(),
    names: looks.names(),
    filterWords: (filter) => looks.filterWords(filter),
    async look(tool, input) {
      try {
        return await looks[tool](input)
      } catch (error) {
        if (error instanceof WrongFilter) return { text: error.message, isError: true, filters: [], shown: [] }
        throw error
      }
    },
  }
}

const isError = (text: string): Looked => ({ text, isError: true, filters: [], shown: [] })
const share = (part: number, whole: number): number => (whole === 0 ? 0 : part / whole)
const quoted = (text: string): string => `"${text}"`

/** The one release with which the change came, and what its runs used. */
interface OfRelease {
  filter: FilterWords
  uses: UsedInRuns[]
}

class Looks {
  private readonly facts: Facts
  private readonly now: Date
  private readonly timeZone: string
  /** Until when a tool looks, and in which time zone the days are. */
  private readonly time: { timeZone: string; now: Date }

  constructor(
    private readonly parts: LooksParts,
    private readonly wanted: LooksWanted,
    private readonly known: Known,
    private readonly finderOf: (words: FilterWords) => RunFinder,
  ) {
    this.facts = wanted.facts
    this.now = wanted.now
    this.timeZone = wanted.timeZone
    this.time = { timeZone: wanted.timeZone, now: wanted.now }
  }

  private inArea<T>(work: (tx: AreaTx) => Promise<T>, what: string): Promise<T> {
    return this.parts.store.inArea(this.wanted.areaId, work, `run_questions.${what}`)
  }
  private read(given: unknown): FilterWords {
    return filterOfModel(given, this.known, this.time, this.wanted.filter)
  }

  // --- What the model knows before it looks ---------------------------------------------------------------------------------------------------

  about(): string {
    const { choices, titleOf } = this.known
    const { now, timeZone, wanted } = this
    const today = dayOf(now, timeZone)
    const named = (id: string, title: string | null): string => (title === null || title === id ? id : `${id} (${quoted(title)})`)
    const some = (all: readonly string[], most = 40): string => (all.length === 0 ? 'none' : all.length <= most ? all.join(', ') : `${all.slice(0, most).join(', ')} and ${all.length - most} more`)
    const packages = this.known.packages().slice(0, 30).map((id) => {
      const ofThis = <T extends { package: string }>(list: readonly T[]): T[] => list.filter((one) => one.package === id)
      return [
        `- package ${named(id, titleOf.package(id))}`,
        `  workflows: ${some(ofThis(choices.workflows).map(({ workflow }) => named(workflow, titleOf.workflow(id, workflow))))}`,
        `  agents: ${some(ofThis(choices.agents).map(({ name }) => named(name, titleOf.agent(id, name))))}`,
        `  tools: ${some(ofThis(choices.tools).map(({ name }) => named(name, titleOf.tool(id, name))))}`,
        `  releases, the newest first: ${some(ofThis(choices.releases).toSorted((a, b) => b.version.localeCompare(a.version, 'en', { numeric: true })).map((release) => this.known.release(release.id)), 10)}`,
      ].join('\n')
    })
    const hidden = OF_PAGE.flatMap((field) => (isOfPage(wanted.filter, field) ? [{ who: 'that one person or one key has started', choice: 'that work with one of several connections', tag: 'with one tag', costCentre: 'of one cost centre or without one', proof: 'with one kind of event in their record', search: 'that somebody has looked for by name' }[field]] : []))
    // there are too many ways to ask with "or" and with "not" to say each of them
    if (Object.keys(wanted.filter).some((field) => field !== 'not' && !isRead(wanted.filter, field) && !isOfPage(wanted.filter, field))) hidden.push('for which something else holds that the person has asked for')
    return [
      `Now it is ${momentWords(now, timeZone)} in the area (${timeZone}).`,
      `The last days: ${Array.from({ length: 10 }, (_, back) => dayAfter(today, -back)).map((day) => `${day} is ${dayWords(day).slice(0, 3)}`).join(', ')}.`,
      wanted.seesAll ? 'The person sees every run of this area.' : 'The person sees only their own runs, and so do the tools.',
      `The page shows the runs with this filter: ${this.filterWords(wanted.filter)}${hidden.length > 0 ? `, and also only those ${hidden.join(' and ')}, which you cannot read` : ''}. For "these runs" and "here" give "as_page": true: it is this whole filter.`,
      `What there is in the runs of the last ${KNOWN_DAYS} days:`,
      ...(packages.length > 0 ? packages : ['- no runs at all']),
      `- models: ${some(choices.models)}`,
      `- errors: ${some(choices.errors)}`,
    ].join('\n')
  }

  names(): string[] {
    const { choices, titleOf } = this.known
    const both = (id: string, title: string | null): string[] => (title === null ? [id] : [id, title])
    return [
      ...this.known.packages().flatMap((id) => both(id, titleOf.package(id))), ...choices.workflows.flatMap((one) => both(one.workflow, titleOf.workflow(one.package, one.workflow))), ...choices.agents.flatMap((one) => both(one.name, titleOf.agent(one.package, one.name))),
      ...choices.tools.flatMap((one) => both(one.name, titleOf.tool(one.package, one.name))), ...choices.releases.map(({ version }) => version), ...choices.models, ...choices.errors,
    ]
  }

  /** In the words in which the model writes a filter itself. What the person typed into the search is left out: it can be the name of a customer. */
  filterWords(filter: FilterWords): string {
    const names: Record<string, string> = { startedBy: 'started_by' }
    const words = Object.entries(filter).flatMap(([field, value]) => {
      if (!isRead(filter, field)) return []
      if (field === 'longerThanMs') return [['longer_than_seconds', Number(value) / 1000]]
      if (field === 'dearerThanUsd') return [['dearer_than_usd', Number(value)]]
      if (field === 'release') return [['release', this.known.release(value)]]
      if (field === 'state') return [['state', value === BAD ? 'bad' : value === 'queued,running,waiting,paused' ? 'open' : value]]
      return [[names[field] ?? field, value]]
    })
    return JSON.stringify(Object.fromEntries(words))
  }

  // --- count_runs -----------------------------------------------------------------------------------------------------------------------------

  /** The first line of what a tool says about some runs. */
  private numbers(filter: FilterWords, { runs, errors, costUsd, half, p95 }: RunNumbers): { text: string; count: string } {
    const { facts } = this
    const count = facts.mark({ kind: 'count', value: runs, filter })
    if (runs === 0) return { text: `${count} runs`, count }
    const bad = { ...filter, state: BAD }
    const parts = [
      `${count} runs`,
      ...(filter.state === undefined ? [errors === 0 ? 'none of them with an error' : `${facts.mark({ kind: 'count', value: errors, filter: bad })} of them with an error, which is ${facts.mark({ kind: 'share', value: share(errors, runs), filter: bad })}`] : []),
      ...(half === null ? ['none of them is over, so nobody knows how long they work'] : [`half of them worked no longer than ${facts.mark({ kind: 'ms', value: half, filter })} and nearly all of them no longer than ${facts.mark({ kind: 'ms', value: p95!, filter })}`]),
      `cost ${facts.mark({ kind: 'usd', value: costUsd, filter })} together and ${facts.mark({ kind: 'usd', value: usd(Number(costUsd) / runs), filter })} for one`,
    ]
    return { text: parts.join('; '), count }
  }

  async count_runs({ filter: given, by }: JsonObject): Promise<Looked> {
    const filter = this.read(given)
    const finder = this.finderOf(filter)
    const { from: _from, to: _to, ...rest } = finder
    const all = [...RUN_GROUPS, 'tool', 'model', 'hour', 'day', 'week']
    if (by !== undefined && by !== null && !all.includes(String(by))) return isError(`"by" is one of ${all.join(', ')}, or left out.`)
    const inTime = by === 'hour' || by === 'day' || by === 'week' ? by : null
    return this.inArea(async (tx) => {
      const { edges } = await barsFor(tx, finder, undefined, this.timeZone, this.now)
      const bars = inTime === null ? null : await this.bars(tx, finder, inTime)
      const { total } = await numbersOfRuns(tx, rest, [edges[0]!, edges.at(-1)!])
      const { text, count } = this.numbers(filter, total)
      const lines = [`These runs: ${text}.`]
      if (total.runs > 0 && bars) {
        const { parts } = await numbersOfRuns(tx, rest, bars.edges)
        if (bars.per !== inTime) lines.push(`There would be too many lines for each ${inTime}, so here is each ${bars.per}.`)
        lines.push(...parts.map((one, at) => this.barLine(filter, bars, at, one)))
      } else if (total.runs > 0 && by !== undefined && by !== null) {
        lines.push(...(by === 'tool' || by === 'model' ? this.useLines(filter, (await usesOfRuns(tx, finder)).filter(({ kind }) => (kind === 'model') === (by === 'model')), by) : this.groupLines(filter, await groupsOfRuns(tx, finder, by as RunGroupBy), by as RunGroupBy)))
      }
      return { text: lines.join('\n'), isError: false, filters: [filter], shown: [idOf(count)] }
    }, 'count')
  }

  private async bars(tx: AreaTx, finder: RunFinder, wanted: 'hour' | 'day' | 'week'): Promise<{ edges: Date[]; per: 'hour' | 'day' | 'week' | 'month' }> {
    for (const per of ['hour', 'day', 'week', 'month'] as const) {
      if (['hour', 'day', 'week', 'month'].indexOf(per) < ['hour', 'day', 'week'].indexOf(wanted)) continue
      const found = await barsFor(tx, finder, per, this.timeZone, this.now).catch(() => null)
      if (found && found.edges.length <= MOST_BARS + 1) return found
    }
    return barsFor(tx, finder, undefined, this.timeZone, this.now)
  }

  private barLine(filter: FilterWords, { edges, per }: { edges: Date[]; per: string }, at: number, { runs, errors, half, costUsd }: RunNumbers): string {
    const { timeZone, facts } = this
    const [begin, end] = [edges[at]!, edges[at + 1]!]
    const day = dayOf(begin, timeZone)
    const isWhole = per !== 'hour' && begin.getTime() === timesOf({ from: day }, timeZone, this.now).from!.getTime()
    // the last one ends now, and the others where the next one begins
    const own: FilterWords = { ...filter, from: isWhole ? day : begin.toISOString(), to: end >= this.now ? this.now.toISOString() : per === 'day' && isWhole ? day : end.toISOString() }
    const when = isWhole ? facts.mark({ kind: 'day', value: day, filter: own }) : facts.mark({ kind: 'moment', value: begin.toISOString(), filter: own })
    const said = runs === 0 ? ['no runs'] : [
      `${facts.mark({ kind: 'count', value: runs, filter: own })} runs`, ...(errors > 0 && filter.state === undefined ? [`${facts.mark({ kind: 'count', value: errors, filter: { ...own, state: BAD } })} with an error`] : []),
      ...(half === null ? [] : [`half no longer than ${facts.mark({ kind: 'ms', value: half, filter: own })}`]), `cost ${facts.mark({ kind: 'usd', value: costUsd, filter: own })}`,
    ]
    return `- ${per === 'day' ? '' : `${per} from `}${when}: ${said.join(', ')}`
  }

  private groupLines(filter: FilterWords, groups: readonly RunGroup[], by: RunGroupBy): string[] {
    const { facts } = this
    const lines = groups.slice(0, MOST_ROWS).map((group) => {
      const own = this.filterOfGroup(filter, by, group)
      const parts = [
        `${facts.mark({ kind: 'count', value: group.runs, filter: own })} runs`, ...(group.errors > 0 && by !== 'error' && by !== 'state' && filter.state === undefined ? [`${facts.mark({ kind: 'count', value: group.errors, filter: { ...own, state: BAD } })} with an error (${facts.mark({ kind: 'share', value: share(group.errors, group.runs), filter: { ...own, state: BAD } })})`] : []),
        ...(group.half === null ? [] : [`half no longer than ${facts.mark({ kind: 'ms', value: group.half, filter: own })}, nearly all no longer than ${facts.mark({ kind: 'ms', value: group.p95!, filter: own })}`]),
        `cost ${facts.mark({ kind: 'usd', value: usd(Number(group.costUsd) / group.runs), filter: own })} for one`, ...(by === 'release' ? [`the first one on ${this.when(group.firstAt, own)}`] : []),
      ]
      return `- ${this.nameOfGroup(by, group, own)}: ${parts.join(', ')}`
    })
    if (groups.length === 0) return ['None of them has one.']
    return groups.length > MOST_ROWS ? [...lines, `And ${groups.length - MOST_ROWS} more with fewer runs.`] : lines
  }

  private useLines(filter: FilterWords, uses: readonly UsedInRuns[], by: 'tool' | 'model'): string[] {
    const { facts } = this
    if (uses.length === 0) return [`None of them used a ${by}.`]
    return uses.toSorted((a, b) => (by === 'model' ? Number(b.costUsd) - Number(a.costUsd) : 0) || b.tookMs - a.tookMs).slice(0, MOST_ROWS).map((use) => {
      const own = this.filterOfUse(filter, use)
      const parts = [
        `${facts.mark({ kind: 'calls', value: use.times, filter: own })} calls in ${facts.mark({ kind: 'count', value: use.runs, filter: own })} runs`,
        `one call takes ${facts.mark({ kind: 'ms', value: use.half, filter: own })} in the middle and up to ${facts.mark({ kind: 'ms', value: use.high, filter: own })}`,
        ...(use.errors > 0 ? [`${facts.mark({ kind: 'calls', value: use.errors, filter: own })} calls failed (${facts.mark({ kind: 'share', value: share(use.errors, use.times), filter: own })})`] : []),
        ...(use.kind === 'model' ? [`cost ${facts.mark({ kind: 'usd', value: use.costUsd, filter: own })}`] : []),
      ]
      return `- ${this.nameOfUse(use)}: ${parts.join(', ')}`
    })
  }

  // --- compare_times --------------------------------------------------------------------------------------------------------------------------

  async compare_times({ filter: given, what: asked, since, until, before }: JsonObject): Promise<Looked> {
    const what = (asked ?? 'time') as Compared
    if (!COMPARED.includes(what)) return isError(`"what" is one of ${COMPARED.join(', ')}.`)
    const { from, to, last: _last, ...base } = this.read(given)
    const textOf = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value : undefined)
    // a time in the filter is meant as the second one
    const first = textOf(since) === undefined ? from : timeWords(textOf(since)!, this.timeZone)
    const end: string = timesOfModel({ from: first, to: textOf(until) ?? to }, this.time).to ?? this.now.toISOString()
    const isFound = first === undefined
    const begin = first ?? (await this.inArea((tx) => this.dayOfChange(tx, base, what), 'change'))
    if (begin === null) return { text: `In the last ${SEARCHED_DAYS} days there are too few of these runs to find a change. Count them, or name a time with "since".`, isError: false, filters: [], shown: [] }
    const after: FilterWords = { ...base, ...timesOfModel({ from: begin, to: end }, this.time) }
    const earlier: FilterWords = { ...base, ...this.timeBefore(begin, end, textOf(before)) }
    const [was, is] = await this.inArea(async (tx) => [await this.oneTime(tx, earlier), await this.oneTime(tx, after)] as const, 'compare')
    const now = this.numbers(after, is.numbers)
    const then = this.numbers(earlier, was.numbers)
    const lines = [
      `${isFound ? 'The largest change of the last weeks begins' : 'The second time begins'} on ${this.whenWord(begin, after)}.`,
      `Since then: ${now.text}.`,
      `Before, from ${this.whenWord(earlier.from!, earlier)} on: ${then.text}.`,
    ]
    const filters = [after, earlier]
    if (was.numbers.runs === 0 || is.numbers.runs === 0) return { text: [...lines, `There ${was.numbers.runs === 0 ? 'were no such runs before' : 'are no such runs since'}, so nothing can be compared.`].join('\n'), isError: false, filters, shown: [idOf(now.count)] }
    const compared = compareTimes(what, was.time, is.time)
    const examples = await this.inArea((tx) => this.examples(tx, after, what, compared), 'examples')
    const [alone] = compared.releases.filter(({ is: how }) => how === 'alone')
    const ofRelease = alone && withWords(after, { package: alone.release.package, release: alone.release.name })
    const uses = ofRelease ? await this.inArea((tx) => usesOfRuns(tx, this.finderOf(ofRelease)), 'uses') : []
    lines.push(...this.changeLines(what, compared, after, earlier, ofRelease && { filter: ofRelease, uses }), ...(examples.length > 0 ? [`${what === 'errors' ? 'Some with an error' : what === 'cost' ? 'The dearest since' : 'The slowest since'}: ${examples.map((id) => this.facts.mark({ kind: 'run', value: id, filter: after })).join(', ')}.`] : []))
    const releases = compared.releases.filter(({ is: how }) => how !== 'with_all').map(({ release }) => idOf(this.releaseMark(release.name, after)))
    return { text: lines.join('\n'), isError: false, filters, shown: [idOf(now.count), ...examples.slice(0, 1).map((id) => idOf(this.facts.mark({ kind: 'run', value: id, filter: after }))), ...releases] }
  }

  /** The time before `since`: as long as the one behind it, and a week at least. */
  private timeBefore(since: string, end: string, before: string | undefined): FilterWords {
    const { timeZone, now } = this
    const { from, to } = timesOf({ from: since, to: end }, timeZone, now)
    const last = since.length === 10 ? dayAfter(since, -1) : since
    if (before !== undefined) {
      const begins = timeWords(before, timeZone)
      const { from: first } = timesOf({ from: begins }, timeZone, now)
      if (first! >= from!) throw new WrongFilter('"before" is not before "since".')
      return { from: begins, to: last }
    }
    const days = Math.max(LEAST_DAYS_BEFORE, Math.ceil((to!.getTime() - from!.getTime()) / DAY_MS))
    return { from: dayAfter(dayOf(from!, timeZone), -days), to: last }
  }

  /** The day on which the runs changed the most, in the last weeks: the one that parts them into two times that are the most like themselves. */
  private async dayOfChange(tx: AreaTx, base: FilterWords, what: Compared): Promise<string | null> {
    const { timeZone, now } = this
    const first = dayAfter(dayOf(now, timeZone), 1 - SEARCHED_DAYS)
    const finder = this.finderOf({ ...base, from: first, to: now.toISOString() })
    const { from: _from, to: _to, ...rest } = finder
    const { edges } = await barsFor(tx, finder, 'day', timeZone, now)
    const { parts } = await numbersOfRuns(tx, rest, edges)
    const firstWith = parts.findIndex(({ runs }) => runs > 0)
    if (firstWith === -1) return null
    const days = parts.slice(firstWith).map(({ runs, errors, costUsd, half, timed }) =>
      what === 'count' ? { size: runs, weight: 1 } : what === 'errors' ? { size: share(errors, runs), weight: runs } : what === 'cost' ? { size: share(Number(costUsd), runs), weight: runs } : { size: half ?? 0, weight: half === null ? 0 : timed })
    let best: { at: number; gain: number } | null = null
    for (let at = 1; at < days.length; at++) {
      const side = (some: typeof days) => {
        const weight = some.reduce((sum, day) => sum + day.weight, 0)
        return { weight, middle: weight === 0 ? 0 : some.reduce((sum, day) => sum + day.size * day.weight, 0) / weight }
      }
      const [left, right] = [side(days.slice(0, at)), side(days.slice(at))]
      if (left.weight === 0 || right.weight === 0) continue
      const gain = ((left.weight * right.weight) / (left.weight + right.weight)) * (left.middle - right.middle) ** 2
      if (gain > (best?.gain ?? 0)) best = { at, gain }
    }
    return best && dayOf(edges[firstWith + best.at]!, timeZone)
  }

  private async oneTime(tx: AreaTx, words: FilterWords): Promise<{ numbers: RunNumbers; time: OneTime }> {
    const finder = this.finderOf(words)
    const { from, to, ...rest } = finder
    const { total } = await numbersOfRuns(tx, rest, [from!, to!])
    const groups = {} as OneTime['groups']
    for (const by of ['release', 'workflow', 'error', 'start'] as const) groups[by] = await groupsOfRuns(tx, finder, by)
    return { numbers: total, time: { days: (to!.getTime() - from!.getTime()) / DAY_MS, groups, uses: await usesOfRuns(tx, finder) } }
  }

  private async examples(tx: AreaTx, after: FilterWords, what: Compared, { reasons }: Compares): Promise<string[]> {
    if (what === 'count') return []
    const first = reasons[0]
    const words = first?.why === 'error' ? { ...after, package: first.error.package, error: first.error.name } : first?.why === 'each_call' || first?.why === 'how_often' ? this.filterOfUse(after, first.use) : after
    return what === 'errors' ? findRuns(tx, { ...this.finderOf(words.state === undefined ? { ...words, state: BAD } : words), limit: 3 }) : topRuns(tx, this.finderOf(words), what === 'cost' ? 'dearest' : 'slowest', 3)
  }

  private changeLines(what: Compared, { before, after, reasons, releases }: Compares, now: FilterWords, then: FilterWords, alone: OfRelease | undefined): string[] {
    const { facts } = this
    const size = (value: number, filter: FilterWords): string => facts.mark(what === 'time' ? { kind: 'ms', value: Math.round(value), filter } : what === 'errors' ? { kind: 'share', value, filter: { ...filter, state: BAD } } : what === 'cost' ? { kind: 'usd', value: usd(value), filter } : { kind: 'times', value: Math.round(value * 10) / 10, filter })
    const small = Math.abs(after - before) <= Math.abs(before) * 0.1
    const words = { time: ['A run works longer', 'A run works shorter', 'on average'], errors: ['More runs end with an error', 'Fewer runs end with an error', ''], cost: ['A run costs more', 'A run costs less', 'on average'], count: ['There are more runs', 'There are fewer runs', 'a day'] }[what]
    const lines = [after === before ? 'Nothing has changed.' : `${after > before ? words[0] : words[1]} than before: ${size(after, now)} ${words[2]}, before ${size(before, then)}.${small ? ' That is almost no change.' : ''}`.replace(' ,', ',')]
    if (after === before) return lines
    if (reasons.length > 0) lines.push('What makes this difference, the largest part first:', ...reasons.map((reason, at) => `${at + 1}. ${this.reasonLine(what, reason, now, then, alone)}`))
    else lines.push('No tool, model, workflow or error makes a part of this difference that is worth a word. The tools show no reason.')
    for (const { release, is, others } of releases) {
      const own = { ...now, package: release.package, release: release.name }
      const mark = this.releaseMark(release.name, now)
      const begun = `Release ${mark} has its first run on ${this.when(release.firstAt, own)}, and ${facts.mark({ kind: 'count', value: release.runs, filter: own })} runs since.`
      const [other] = others
      const theirs = other && { ...now, package: other.package, release: other.name }
      const compare = theirs === undefined || other!.half === null || release.half === null || what !== 'time' ? '' : ` Half of its runs worked no longer than ${facts.mark({ kind: 'ms', value: release.half, filter: own })}, and those of ${this.releaseMark(other!.name, now)} no longer than ${facts.mark({ kind: 'ms', value: other!.half, filter: theirs })}.`
      lines.push(`${begun}${compare} ${is === 'alone' ? 'The runs of other releases in the same time are as before, so the change came with this release.' : is === 'only' ? 'All runs since are of this release, so the change can have come with it.' : 'The runs of other releases changed too, so this release is not the reason.'}`)
    }
    return lines
  }

  private reasonLine(what: Compared, reason: Reason, now: FilterWords, then: FilterWords, alone: OfRelease | undefined): string {
    const { facts } = this
    const part = 'part' in reason ? ` This makes ${facts.mark({ kind: 'share', value: Math.round(Math.min(reason.part, 1) * 100) / 100, filter: now })} of the difference.` : ''
    switch (reason.why) {
      case 'each_call': {
        const [own, old] = [this.filterOfUse(now, reason.use), this.filterOfUse(then, reason.use)]
        if (what === 'cost') return `${this.nameOfUse(reason.use)}: one call costs ${facts.mark({ kind: 'usd', value: usd(reason.after), filter: own })}, before ${facts.mark({ kind: 'usd', value: usd(reason.before), filter: old })}.${part}`
        const spread = ({ low, half, high }: UsedInRuns, filter: FilterWords): string => (high <= low * 1.2 ? facts.mark({ kind: 'ms', value: half, filter }) : `${facts.mark({ kind: 'ms', value: low, filter })} to ${facts.mark({ kind: 'ms', value: high, filter })}`)
        // together with the calls of the releases before, it would be "720 ms to 11 s"
        const inRelease = alone?.uses.find((use) => use.package === reason.use.package && use.kind === reason.use.kind && use.name === reason.use.name)
        if (alone && inRelease) return `${this.nameOfUse(reason.use)}: one call takes ${spread(inRelease, this.filterOfUse(alone.filter, reason.use))} in ${this.releaseMark(alone.filter.release!, now)}, before ${spread(reason.was, old)}.${part}`
        return `${this.nameOfUse(reason.use)}: one call takes ${spread(reason.now, own)}, before ${spread(reason.was, old)}.${part}`
      }
      case 'how_often': {
        const [own, old] = [this.filterOfUse(now, reason.use), this.filterOfUse(then, reason.use)]
        const times = (value: number, filter: FilterWords): string => facts.mark({ kind: 'times', value: Math.round(value * 10) / 10, filter })
        if (reason.before === 0) return `${this.nameOfUse(reason.use)}: it is new. A run calls it ${times(reason.after, own)} times, and before no run did.${part}`
        if (reason.after === 0) return `${this.nameOfUse(reason.use)}: no run calls it any more. Before, a run did it ${times(reason.before, old)} times.${part}`
        return `${this.nameOfUse(reason.use)}: a run calls it ${times(reason.after, own)} times, before ${times(reason.before, old)} times.${part}`
      }
      case 'mix': {
        const { package: of, name: workflow } = reason.workflow
        const [own, old] = [{ ...now, package: of, workflow }, { ...then, package: of, workflow }]
        return `The mix of the runs: ${facts.mark({ kind: 'share', value: reason.after, filter: own })} of them are now of the workflow ${this.nameOfWorkflow(reason.workflow)}, before ${facts.mark({ kind: 'share', value: reason.before, filter: old })}.${part}`
      }
      case 'error': {
        const { package: of, name: error } = reason.error
        const [own, old] = [{ ...now, package: of, error }, { ...then, package: of, error }]
        return `The error ${reason.error.name}: ${facts.mark({ kind: 'share', value: reason.after, filter: own })} of the runs (${facts.mark({ kind: 'count', value: reason.runs, filter: { ...own, state: BAD } })} runs), before ${facts.mark({ kind: 'share', value: reason.before, filter: old })}.${part}`
      }
      case 'calls_fail': {
        const [own, old] = [this.filterOfUse(now, reason.use), this.filterOfUse(then, reason.use)]
        return `${this.nameOfUse(reason.use)}: ${facts.mark({ kind: 'share', value: reason.after, filter: own })} of its calls fail, before ${facts.mark({ kind: 'share', value: reason.before, filter: old })}.`
      }
      case 'more_runs': {
        const [own, old] = [this.filterOfGroup(now, reason.of, reason.group), this.filterOfGroup(then, reason.of, reason.group)]
        const times = (value: number, filter: FilterWords): string => facts.mark({ kind: 'times', value: Math.round(value * 10) / 10, filter })
        return `${reason.of === 'start' ? `Runs begun by ${STARTED[reason.group.name] ?? reason.group.name}` : `The workflow ${this.nameOfWorkflow(reason.group)}`}: ${times(reason.after, own)} runs a day, before ${times(reason.before, old)}.${part}`
      }
    }
  }

  // --- find_runs and open_run ------------------------------------------------------------------------------------------------------------------

  async find_runs({ filter: given, order = 'newest', most = 5 }: JsonObject): Promise<Looked> {
    const filter = this.read(given)
    if (!['newest', 'slowest', 'dearest'].includes(String(order))) return isError('"order" is one of newest, slowest, dearest.')
    const limit = Math.min(10, Math.max(1, Math.round(Number(most)) || 5))
    return this.inArea(async (tx) => {
      const finder = this.finderOf(filter)
      const { from, to, ...rest } = finder
      const begin = from ?? (await oldestRunAt(tx, { forPerson: finder.forPerson })) ?? new Date(to!.getTime() - DAY_MS)
      const { total } = begin < to! ? await numbersOfRuns(tx, rest, [begin, to!]) : { total: { runs: 0 } }
      const count = this.facts.mark({ kind: 'count', value: total.runs, filter })
      if (total.runs === 0) return { text: `There are ${count} such runs.`, isError: false, filters: [filter], shown: [idOf(count)] }
      const ids = order === 'newest' ? await findRuns(tx, { ...finder, limit }) : await topRuns(tx, finder, order as 'slowest' | 'dearest', limit)
      const runs = await listRuns(tx, { ids, limit: ids.length })
      const known = await factsOfRuns(tx, ids)
      const lines = ids.flatMap((id) => {
        const run = runs.find((one) => one.id === id)
        return run ? [`- ${this.runLine(run, known.get(id)?.workedMs ?? null, filter)}`] : []
      })
      return { text: [`There are ${count} such runs. ${order === 'newest' ? 'The newest' : order === 'slowest' ? 'Those that worked the longest' : 'The dearest'}:`, ...lines].join('\n'), isError: false, filters: [filter], shown: [idOf(count), ...ids.slice(0, 2).map((id) => idOf(this.facts.mark({ kind: 'run', value: id, filter })))] }
    }, 'find')
  }

  /** `filter`: the runs among which it was found. */
  private runLine(run: RunSummary, workedMs: number | null, filter: FilterWords): string {
    const { facts } = this
    const own: FilterWords = { search: run.id }
    return [
      `${facts.mark({ kind: 'run', value: run.id, filter })} of ${this.nameOfWorkflow({ package: run.package, name: run.workflow })}`, `release ${this.releaseMark(run.releaseId, own)}`, `made ${this.when(run.createdAt, own)}`,
      `state ${run.state}${run.error ? ` with the error ${run.error.code}${run.error.step ? ` in the step ${run.error.step}` : ''}` : ''}`, ...(workedMs === null ? [] : [`worked ${facts.mark({ kind: 'ms', value: Math.round(workedMs), filter: own })}`]), `cost ${facts.mark({ kind: 'usd', value: run.costUsd, filter: own })}`,
    ].join(', ')
  }

  async open_run({ run: mark, search }: JsonObject): Promise<Looked> {
    const { facts } = this
    const known = typeof mark === 'string' ? facts.get(mark.replaceAll(/[{}\s]/g, '')) : undefined
    if (mark !== undefined && mark !== null && mark !== '' && known?.kind !== 'run') return isError('"run" is the mark of a run that another tool gave, such as f7. Find runs first, or take "search".')
    const text = typeof search === 'string' ? startOf(search.trim(), 200) : ''
    if (!known && text === '') return isError('Say which run: "run" with its mark, or "search" with the beginning of its name.')
    return this.inArea(async (tx) => {
      const filter: FilterWords = known?.filter ?? { search: text, to: this.now.toISOString() }
      const all = known ? [String(known.value)] : await findRuns(tx, { ...this.finderOf(filter), limit: 2 })
      const [id] = all
      const [run] = id === undefined ? [] : await listRuns(tx, { ids: [id], limit: 1, forPerson: this.finderOf(filter).forPerson })
      if (!run) return { text: 'There is no such run that the person can see.', isError: false, filters: [filter], shown: [] }
      const own: FilterWords = { search: run.id }
      const more = (await factsOfRuns(tx, [run.id])).get(run.id)
      const { steps, all: every } = await stepsOfRun(tx, run.id, MOST_STEPS)
      const waits = await listWaitsFor(tx, [run.id])
      const lines = [
        `${all.length > 1 ? 'There are several. The newest one: ' : ''}${this.runLine(run, more?.workedMs ?? null, filter)}.`,
        ...waits.slice(0, 5).map(({ about, key, since, until }) => key === 'not_at_this_hour' && until !== null ? `Something in it is ready since ${this.when(since, own)}, and goes out on ${this.when(until, own)}, so that it wakes nobody.` : `It waits for ${WAITS[about]} since ${this.when(since, own)}${about === 'stop' && until !== null ? `. It ends by itself on ${this.when(until, own)}` : ''}.`),
        ...(more && more.uses.length > 0 ? [`What it used: ${more.uses.slice(0, 10).map((use) => `${this.nameOfUse({ ...use, package: run.package })} ${facts.mark({ kind: 'calls', value: use.times, filter: own })} times, ${facts.mark({ kind: 'ms', value: Math.round(use.tookMs), filter: own })} together${use.errors > 0 ? `, ${facts.mark({ kind: 'calls', value: use.errors, filter: own })} failed` : ''}`).join('; ')}.`] : []),
        ...(steps.length > 0 ? [`Its steps${every > steps.length ? `, those of ${every} that took the longest` : ''}, in their order: ${steps.map(({ step, kind, ms, result, problem }) => `${step}${kind ? ` (${kind})` : ''}${ms === null ? ' goes on' : ` ${facts.mark({ kind: 'ms', value: ms, filter: own })}`}${result === 'failed' ? `, failed${problem ? ` with ${problem}` : ''}` : result === 'skipped' ? ', skipped' : ''}`).join('; ')}. The time of a step has in it what the step waited for.`] : []),
      ]
      return { text: lines.join('\n'), isError: false, filters: [filter], shown: [idOf(facts.mark({ kind: 'run', value: run.id, filter }))] }
    }, 'open')
  }

  // --- Names ----------------------------------------------------------------------------------------------------------------------------------

  private when(at: Date, filter: FilterWords): string {
    return this.facts.mark({ kind: 'moment', value: at.toISOString(), filter })
  }
  /** A day or a moment, as it stands in a filter. */
  private whenWord(word: string, filter: FilterWords): string {
    return this.facts.mark(word.length === 10 ? { kind: 'day', value: word, filter } : { kind: 'moment', value: word, filter })
  }
  private releaseMark(id: string, { release: _, ...filter }: FilterWords): string {
    const of = this.known.choices.releases.find((one) => one.id === id)?.package
    return this.facts.mark({ kind: 'release', value: id, name: this.known.releaseForPeople(id), filter: withWords(filter, { ...(of !== undefined && { package: of }), release: id }) } as NewFact)
  }
  private nameOfWorkflow({ package: of, name }: InGroup): string {
    const agent = name.startsWith('chat:') ? name.slice(5) : null
    if (agent !== null) return `answers of ${quoted(this.known.titleOf.agent(of, agent) ?? agent)} in conversations`
    return quoted(this.known.titleOf.workflow(of, name) ?? name)
  }
  private nameOfUse({ package: of, kind, name }: Used): string {
    if (kind === 'model') return `The answers of the model ${name === '' ? 'that nobody named' : quoted(name.slice(name.indexOf('/') + 1))}`
    return name === '' ? 'A tool that does not exist' : `The tool ${quoted(this.known.titleOf.tool(of, name) ?? name)}`
  }
  private nameOfGroup(by: RunGroupBy, { package: of, name }: RunGroup, filter: FilterWords): string {
    switch (by) {
      case 'release': return `release ${this.releaseMark(name, filter)}`
      case 'workflow': return `workflow ${this.nameOfWorkflow({ package: of, name })} of ${of}`
      case 'agent': return `agent ${quoted(this.known.titleOf.agent(of, name) ?? name)} of ${of}`
      case 'error': return `error ${name} in ${of}`
      case 'state': return `state ${name} in ${of}`
      case 'start': return `begun by ${STARTED[name] ?? name} in ${of}`
    }
  }
  private filterOfGroup(filter: FilterWords, by: RunGroupBy, { package: of, name }: InGroup): FilterWords {
    return withWords(filter, { package: of, [by === 'start' ? 'startedBy' : by]: name })
  }
  private filterOfUse(filter: FilterWords, { package: of, kind, name }: Used): FilterWords {
    return withWords(filter, { package: of, ...(name !== '' && { [kind === 'model' ? 'model' : 'tool']: name }) })
  }
}

const STARTED: Record<string, string> = { person: 'a person', api: 'another program', schedule: 'a schedule', event: 'an event of another system', workflow: 'another run' }
const WAITS = { approval: 'the decision of a person', question: 'the answer of a person', event: 'an event of another system', time: 'a time', worker: 'an action worker', agent: 'an agent of another platform', connection: 'a connection that is not set up', stop: 'the end of a stop that somebody has set', file: 'the pages of a file that are read', model: 'its turn at a model whose account takes only so many questions in a minute' } as const
/** `{f4}=38` → `f4` */
const idOf = (mark: string): string => mark.slice(1, mark.indexOf('}'))
/** An amount without a long tail of digits. */
const usd = (value: number): string => (value === 0 ? '0' : value.toFixed(value < 0.01 ? 7 : 4).replace(/\.?0+$/, ''))
