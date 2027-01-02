/**
 * Runs are found by everything (OBS-1, #2047): the numbers above the list, those of each tool and each model, what there is to choose from in
 * the filter, the views that people keep, and the words that they put on a run. The list itself is `runs.list`, with the same filter.
 *
 * Every count is one of runs that the caller may see (`runsOf`), so nobody learns from a filter how many runs others have.
 */
import {
  addRunView, type AreaTx, cardsOf, changeRunTags, changeRunView, chooseCards, chooseRunColumns, countedSince, deleteRunView, getArea, getRunView,
  listRunChoices, listRunTags, listRunViews, MORE_NUMBERS, type MoreNumbers, moreNumbersOfRuns, MOST_CARDS, MOST_TAGS, MOST_VIEWS, namesOfIds, numbersOfRuns,
  oldestRunAt, ROLES, ROWS_BY, type RowsBy, RUN_CARDS, RUN_SUMS, runColumnsOf, type RunFinder, type RunNumbers, type RunView, summedSince, sumRunUses,
  USUAL_CARDS,
} from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { choicesNow, titlesOfChoice } from '../area-settings/connection-choices.ts'
import type { Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Id, Name, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import type { Runtime } from '../runtime.ts'
import { checkColumns, checkLook, COLUMN_IDS, Columns, columnsFor, KeptLook, ShownLook, shownColumns, shownLook, USUAL_COLUMNS } from '../runs/columns.ts'
import { barsFor, FINDER, finderOf, KeptFilter, type FinderQuery, NO_CENTRE, PERIODS, STARTS, Tag } from '../runs/finder.ts'
import { rolesOf, seesAllRuns } from '../runs/may-see.ts'
import { checkNotOfOne } from '../runs/of-one-person.ts'
import { AGAINST, edgesBefore, stepBack, stepBackOf } from '../runs/time-before.ts'
import { packagesForTitles, titlesIn } from '../runs/workflow-titles.ts'
import { personOf } from './people.ts'
import { isThere, noSuchRun, RunPath } from './runs.ts'

const Filter = z.object(FINDER)
/** In milliseconds, to a hundredth, without the times at which a run waited. Null: none of these runs is over. */
const Took = z.int().nullable()
const Numbers = z.object({
  runs: z.int(),
  /** Failed, or not ready in time. */
  errors: z.int(),
  /** Of the models, in US dollars. */
  costUsd: z.string(),
  /** So many have a cost. */
  priced: z.int(),
  /** So many are over, and it is known how long they worked: the next three are theirs. */
  timed: z.int(),
  /** Half of the runs that are over worked no longer than this, and 95 and 99 of 100 no longer than the next two. */
  half: Took,
  p95: Took,
  p99: Took,
})
const shownNumbers = ({ runs, errors, costUsd, priced, timed, half, p95, p99 }: RunNumbers): z.input<typeof Numbers> => ({ runs, errors, costUsd, priced, timed, half, p95, p99 })

/** `runs`: so many the number is counted from, which `has` of the filter finds. The others have nothing to say to it, or nobody knows. */
const times = { /** So many the number is counted from. */ runs: z.int(), half: Took, p95: Took }
/** Only what `with` asks for. */
const More = z.object({
  /** Until a person could read the first word of a model, in milliseconds. */
  firstWord: z.object(times).optional(),
  /** Of the models. `input` with what came from a cache, `output` with what they thought. */
  tokens: z.object({ runs: z.int(), input: z.int(), output: z.int() }).optional(),
  /** Conversations with an agent: a run is one answer in one of them. */
  talks: z.object({ runs: z.int(), talks: z.int() }).optional(),
  /** Those who have started a run, or in whose name it works. */
  people: z.object({ runs: z.int(), people: z.int() }).optional(),
  /** The mean of what judges gave the runs that the lot has chosen, from 1 to 5. Of whoever has only a role that a package names, no run has a score. */
  scores: z.object({ runs: z.int(), judged: z.int(), mean: z.number().nullable() }).optional(),
  /** How long people let a run wait that has asked them, in milliseconds. */
  waited: z.object(times).optional(),
  /** Reads and actions that have ended. */
  toolCalls: z.object({ runs: z.int(), calls: z.int() }).optional(),
  /** What the caches of the vendors saved, in US dollars. Below 0: writing into them has cost more than reading from them saved. */
  saved: z.object({ runs: z.int(), usd: z.string() }).optional(),
})
const NumbersAndMore = Numbers.extend({ more: More.optional() })
const NAMES_OF_MORE = [...RUN_SUMS, ...MORE_NUMBERS] as const

/** Runs that are older than these numbers are counted beside the other work, the newest first. */
export const Counted = {
  /** False: some runs from before an update of the Runtime are not counted yet, so numbers and lists with a filter miss them. */
  isComplete: z.boolean(),
  /** Then: all runs that were made since are counted. Null: only those since the update. */
  completeFrom: Time.nullable(),
}
export const counted = async (tx: AreaTx, from: Date, hasMore = false): Promise<{ isComplete: boolean; completeFrom: Date | null }> => {
  const left = [await countedSince(tx), hasMore ? await summedSince(tx) : null].filter((one) => one !== null && (one.at === null || one.at > from))
  if (left.length === 0) return { isComplete: true, completeFrom: null }
  const [first] = left.map((one) => one!.at).sort((a, b) => (a === null ? -1 : b === null ? 1 : b.getTime() - a.getTime()))
  return { isComplete: false, completeFrom: first! }
}

/** `now`: the moment until when the last days go. */
export const asking = async (tx: AreaTx, { runtime, caller, area, query, now = runtime.clock.now() }: { runtime: Runtime; caller: Caller; area: string; query: FinderQuery; now?: Date }) => {
  const { timeZone } = (await getArea(tx))!
  return { timeZone, now, finder: finderOf(query, { caller, area, timeZone, now }) }
}

const View = z.object({
  id: Id,
  name: z.string(),
  /** Everybody of the area sees it, and finds their own runs with it. */
  isShared: z.boolean(),
  owner: z.object({ id: Id, name: z.string(), isMe: z.boolean() }),
  /** The filter, as `runs.list` takes it. */
  filter: z.record(z.string(), z.string()),
  /** How it arranges the table, as far as the caller may see it. Null: it says nothing of that. */
  look: ShownLook.nullable(),
  /** Goes up with each change. */
  version: z.int(),
  changedAt: Time,
  /** The caller may change and delete it. */
  mayChange: z.boolean(),
})
const viewFor = (caller: Caller, area: string) => {
  const { id: me } = personOf(caller)
  const isAdministrator = rolesOf(caller, area).has('administrator')
  return ({ id, name, isShared, personId, personName, query, look, version, changedAt }: RunView): z.input<typeof View> => ({ id, name, isShared, owner: { id: personId, name: personName, isMe: personId === me }, filter: query, look: look && shownLook(caller, area, look), version, changedAt, mayChange: personId === me || isAdministrator })
}
const Cards = z.array(z.enum(RUN_CARDS)).min(1).max(MOST_CARDS).refine((cards) => new Set(cards).size === cards.length, 'names one of them twice')
const Look = z.object({
  /** How many runs, those that failed, how long half of them worked, the time to the first word, tokens, cost, conversations, people, scores, the wait for a person, calls of tools, and what the caches saved. */
  cards: Cards,
  /** The columns of each kind of row, from the left to the right. */
  columns: z.object({ run: Columns, conversation: Columns, case: Columns }),
  /** Which of them the person has chosen. The others show the usual columns. */
  chosen: z.array(z.enum(ROWS_BY)),
  /** What there is to choose from, as far as the caller may see it. */
  offered: z.object({ run: z.array(z.enum(COLUMN_IDS)), conversation: z.array(z.enum(COLUMN_IDS)), case: z.array(z.enum(COLUMN_IDS)) }),
})
async function lookOf(tx: AreaTx, caller: Caller, area: string): Promise<z.input<typeof Look>> {
  const { id } = personOf(caller)
  const [cards, kept] = [await cardsOf(tx, id), await runColumnsOf(tx, id)]
  const each = <T>(of: (by: RowsBy) => T): Record<RowsBy, T> => ({ run: of('run'), conversation: of('conversation'), case: of('case') })
  const chosen = each((by) => shownColumns(caller, area, by, kept[by] ?? []))
  const usual = (by: RowsBy) => shownColumns(caller, area, by, USUAL_COLUMNS[by].map((id) => ({ id, width: null })))
  return { cards: [...(cards ?? USUAL_CARDS)], columns: each((by) => (chosen[by].length > 0 ? chosen[by] : usual(by))), chosen: ROWS_BY.filter((by) => chosen[by].length > 0), offered: each((by) => columnsFor(caller, area, by)) }
}
const ViewPath = z.object({ area: z.string(), view: Id })
/** Two with the same letters are one name, also when a PDF or a Mac writes "ü" in two signs. */
const ViewName = Name.max(100).normalize('NFC')
const nameTaken = () => new HttpError('conflict', 'You have a view with this name already. Take another name, or change that view.', { reason: 'name_taken', fields: [{ field: 'name', message: 'is the name of another view' }] })

/** The view that a person wants to change, if they may. */
async function toChange(tx: AreaTx, caller: Caller, area: string, id: string): Promise<RunView> {
  const found = await getRunView(tx, id, personOf(caller).id)
  if (!found) throw new HttpError('not_found', 'There is no such view in this area, or nobody shares it with you any more.')
  if (!viewFor(caller, area)(found).mayChange) throw new HttpError('forbidden', `This view belongs to ${found.personName}. Only they and an administrator change it. Keep one of your own instead.`)
  return found
}
const changedMeanwhile = () => new HttpError('conflict', 'Somebody has changed this view since you opened it. Load it again to see how it is now.', { reason: 'changed' })

export const findRunRoutes = [
  route({
    id: 'runs.numbers',
    feature: 'runs',
    method: 'GET',
    path: '/api/v1/areas/:area/runs/numbers',
    who: { kind: 'any_role' },
    summary: 'The numbers of the runs that a filter finds: how many, how long they worked, how many had an error and what they cost, of all together and of each hour, day, week or month, and with `with` more of them. The filter is that of `runs.list`, and only runs that the caller may see count. With `against`, the same numbers of the time before, to compare them.',
    query: Filter.extend({
      /** How long a bar is. Without it, one that fits the time. */
      per: z.enum(PERIODS).optional(),
      /** What else to count, with commas between them. Each needs a moment more. */
      with: z.string().transform((text) => text.split(',')).pipe(z.array(z.enum(NAMES_OF_MORE))).optional(),
      /**
       * The numbers of the time before in place of those of this one. `before`: of the time right before it, of the same length and until the same time
       * of the clock: of yesterday until 10:14, of the seven days before the last seven, of the month before this one. `year_ago`: of the same days a
       * year ago. A time without a beginning, and one that is still to come, have none before.
       */
      against: z.enum(AGAINST).optional(),
    }),
    answer: NumbersAndMore.extend({
      timeZone: z.string(),
      /** The time that these numbers are about, `to` not with it. */
      from: Time,
      to: Time,
      per: z.enum(PERIODS),
      /** Only with `against`: how far back this time lies, in days or months of the calendar, or in milliseconds. */
      back: z.object({ days: z.int().optional(), months: z.int().optional(), ms: z.int().optional() }).optional(),
      /** All runs of this time that the caller may see, whatever else the filter asks. */
      of: z.int(),
      /** False: the caller may see no run at all in this area, whatever the time. */
      hasRuns: z.boolean(),
      /** Each from its beginning until that of the next one, also those without a run. The first and the last one can be shorter than the others. With `against`, the first one lies before the first one of this time, and so on. */
      bars: z.array(NumbersAndMore.extend({ from: Time, to: Time })),
      ...Counted,
      /** When they were read. */
      at: Time,
    }),
    async handle({ runtime, area, caller, query: { per: asked, with: names = [], against, ...query } }) {
      checkNotOfOne(runtime, area, caller, query, 'numbers')
      const { timeZone, now, edges, per, back, seen } = await runtime.store.inArea(area, async (tx) => {
        const { timeZone: zone, now: at, finder } = await asking(tx, { runtime, caller, area, query })
        const { edges: own, per: each } = await barsFor(tx, finder, asked, zone, at)
        const { from: _from, to: _to, ...rest } = finder
        const step = against && stepBackOf(against, query, { start: own[0]!, end: own.at(-1)! }, zone, at)
        if (step === null) throw new HttpError('bad_request', 'There is no time before this one: the filter names no beginning, or it asks for what is still to come.', { fields: [{ field: 'against', message: 'needs a time with a beginning that has begun' }] })
        const ended = step && rest.endedAfter && { endedAfter: stepBack(step, rest.endedAfter, zone), endedBefore: stepBack(step, at, zone) }
        return { timeZone: zone, now: at, edges: step ? edgesBefore(step, own, each, zone, at) : own, per: each, back: step, seen: { ...rest, ...ended } satisfies Omit<RunFinder, 'from' | 'to'> }
      }, 'runs.numbers')
      // a score is for those who see all runs. What needs a walk over the runs of its own is counted beside the first numbers, not after them
      const own = MORE_NUMBERS.filter((name) => names.includes(name) && (name !== 'scores' || seesAllRuns(caller, area)))
      const [first, others] = await Promise.all([
        runtime.store.inArea(area, async (tx) => {
          const numbers = await numbersOfRuns(tx, seen, edges, RUN_SUMS.filter((name) => names.includes(name)))
          const known = await counted(tx, edges[0]!, names.length > 0)
          return { ...numbers, known, hasRuns: numbers.all > 0 || !known.isComplete || (await oldestRunAt(tx, { forPerson: seen.forPerson })) !== null }
        }, 'runs.numbers'),
        own.length === 0 ? null : runtime.store.inArea(area, (tx) => moreNumbersOfRuns(tx, seen, edges, own), 'runs.numbers'),
      ])
      const shown = ({ tokens, toolCalls, saved, ...numbers }: (typeof first)['total'], more: MoreNumbers | undefined): z.input<typeof NumbersAndMore> => ({ ...shownNumbers(numbers), ...(names.length > 0 && { more: { tokens, toolCalls, saved, ...more } }) })
      return {
        timeZone, from: edges[0]!, to: edges.at(-1)!, per, of: first.all, ...shown(first.total, others?.total), at: now, ...first.known, ...(back && { back }), hasRuns: first.hasRuns,
        bars: first.parts.map((part, index) => ({ from: edges[index]!, to: edges[index + 1]!, ...shown(part, others?.parts[index]) })),
      }
    },
  }),
  route({
    id: 'runs.uses',
    feature: 'runs',
    method: 'GET',
    path: '/api/v1/areas/:area/runs/uses',
    who: { kind: 'any_role' },
    summary: 'What the runs that a filter finds have used: each tool and each model, how often, how long, with how many errors and at what cost. The one that took the longest comes first.',
    query: Filter,
    answer: z.object({
      uses: z.array(
        z.object({
          kind: z.enum(['read', 'action', 'model']),
          package: z.string(),
          /** Of a tool its id; of a model its connection, `/` and its name. Empty: an agent asked for a tool that does not exist, or the call named no model. */
          name: z.string(),
          /** Of a tool, as a release in use has it. */
          title: z.string().nullable(),
          runs: z.int(),
          /** Calls that have ended. */
          times: z.int(),
          /** Those that failed, or of which nobody knows what became of them. */
          errors: z.int(),
          /** Those that a rule, a limit, a person or the system said no to. */
          refused: z.int(),
          /** All calls together, in milliseconds, without the wait for a person. */
          tookMs: z.int(),
          costUsd: z.string(),
        }),
      ),
      ...Counted,
    }),
    async handle({ runtime, area, caller, query }) {
      checkNotOfOne(runtime, area, caller, query, 'numbers')
      const titleOf = titlesIn(await packagesForTitles(runtime, area))
      return runtime.store.inArea(area, async (tx) => {
        const { finder } = await asking(tx, { runtime, caller, area, query })
        const uses = await sumRunUses(tx, finder)
        return { uses: uses.map(({ kind, package: name, name: use, runs, times, errors, refused, tookMs, costUsd }) => ({ kind, package: name, name: use, title: kind === 'model' ? null : titleOf.tool(name, use), runs, times, errors, refused, tookMs, costUsd })), ...(await counted(tx, finder.from ?? new Date(0))) }
      }, 'runs.uses')
    },
  }),
  route({
    id: 'runs.choices',
    feature: 'runs',
    method: 'GET',
    path: '/api/v1/areas/:area/runs/choices',
    who: { kind: 'any_role' },
    summary: 'What there is to choose from in the filter of the runs: the workflows, agents, releases, people, access keys, tools, models, errors, cost centres, chat programs, languages, rules for texts and tags of the runs of a time that the caller may see.',
    query: z.object({ last: FINDER.last, from: FINDER.from, to: FINDER.to }),
    answer: z.object({
      packages: z.array(
        z.object({
          id: z.string(),
          title: z.string().nullable(),
          workflows: z.array(z.object({ id: z.string(), title: z.string().nullable() })),
          agents: z.array(z.object({ id: z.string(), title: z.string().nullable() })),
          tools: z.array(z.object({ id: z.string(), title: z.string().nullable() })),
          releases: z.array(z.object({ id: Id, version: z.string() })),
        }),
      ),
      /** Who has started runs, or in whose name they work, as `who` of the filter takes them. A name is null when nobody knows it any more. */
      who: z.array(z.object({ id: z.string(), kind: z.enum(['person', 'api']), name: z.string().nullable() })),
      startedBy: z.array(z.enum(STARTS)),
      models: z.array(z.string()),
      errors: z.array(z.string()),
      /** The connections that starts have chosen, as `choice` of the filter takes them with their package. `name`: as the package calls it. A title is null when the area has none for it any more. */
      choices: z.array(z.object({ package: z.string(), name: z.string(), nameTitle: z.string().nullable(), key: z.string(), title: z.string().nullable() })),
      /** Empty when no run counts for one. `-`: runs without one. A title is null when the settings of the area have none for it. */
      costCentres: z.array(z.object({ id: z.string(), title: z.string().nullable() })),
      /** The chat programs over which people have written to agents, such as `slack`, and the languages in which they wrote, such as `de`. */
      channels: z.array(z.string()),
      languages: z.array(z.string()),
      /** The rules for texts that found something in these runs, as `rule` of the filter takes them: `value/iban`, `rule/promises-return`. Empty for whoever has only a role that a package names. */
      rules: z.array(z.string()),
      /** Of all runs of the area, whatever the time is. Empty for whoever has only a role that a package names. */
      tags: z.array(z.string()),
    }),
    async handle({ runtime, area, caller, query }) {
      // another copy of the Runtime may have changed the names of the cost centres a moment ago
      await runtime.areaSettings.look()
      const titleOf = titlesIn(await packagesForTitles(runtime, area))
      return runtime.store.inArea(area, async (tx) => {
        const { finder } = await asking(tx, { runtime, caller, area, query })
        const found = await listRunChoices(tx, finder)
        const people = [...new Set([...found.startedBy.flatMap(({ kind, id }) => (kind === 'person' ? [id] : [])), ...found.forPeople])]
        const centres = found.costCentres.filter((id) => id !== null)
        const titles = new Map(runtime.areaSettings.of(area, 'usage').costCentres.map(({ id, title }) => [id, title ?? null]))
        const choices = choicesNow(runtime.settings, runtime.areaSettings)(area)
        const keys = found.startedBy.flatMap(({ kind, id }) => (kind === 'api' ? [id] : []))
        const names = await namesOfIds(tx, { people, keys })
        const byName = <T extends { id: string; title?: string | null; name?: string | null }>(list: T[]): T[] => list.sort((a, b) => (a.title ?? a.name ?? a.id).localeCompare(b.title ?? b.name ?? b.id, 'en') || (a.id < b.id ? -1 : 1))
        return {
          packages: byName([...new Set(found.workflows.map((one) => one.package))].map((id) => {
            const ofThis = <T extends { package: string }>(list: T[]): T[] => list.filter((one) => one.package === id)
            return {
              id, title: titleOf.package(id),
              workflows: byName(ofThis(found.workflows).map(({ workflow }) => ({ id: workflow, title: titleOf.workflow(id, workflow) }))),
              agents: byName(ofThis(found.agents).map(({ name }) => ({ id: name, title: titleOf.agent(id, name) }))),
              tools: byName(ofThis(found.tools).map(({ name }) => ({ id: name, title: titleOf.tool(id, name) }))),
              releases: ofThis(found.releases).map(({ id: release, version }) => ({ id: release, version })).sort((a, b) => b.version.localeCompare(a.version, 'en', { numeric: true })),
            }
          })),
          who: byName([...people.map((id) => ({ id: `person:${id}`, kind: 'person' as const, name: names.people[id] ?? null })), ...keys.map((id) => ({ id: `api:${id}`, kind: 'api' as const, name: names.keys[id] ?? null }))]),
          startedBy: STARTS.filter((kind) => found.startedBy.some((one) => one.kind === kind) || (kind === 'workflow' && found.hasInner)),
          models: found.models.toSorted(), errors: found.errors.toSorted(), channels: found.channels, languages: found.languages,
          choices: found.choices.map(({ package: name, connection, key }) => ({ package: name, name: connection, key, ...titlesOfChoice(choices, { package: name, connection, key }) })),
          costCentres: centres.length === 0 ? [] : [...byName(centres.map((id) => ({ id, title: titles.get(id) ?? null }))), ...(found.costCentres.includes(null) ? [{ id: NO_CENTRE, title: null }] : [])],
          rules: seesAllRuns(caller, area) ? found.rules : [], tags: seesAllRuns(caller, area) ? found.tags : [],
        }
      }, 'runs.choices')
    },
  }),
  route({
    id: 'runs.tag',
    feature: 'runs',
    method: 'POST',
    path: '/api/v1/areas/:area/runs/:run/tags',
    who: { kind: 'roles', roles: ROLES, people: true },
    summary: `Puts words on a run by which people find it again, or takes them off, ${MOST_TAGS} at most. Everybody with a role of the Runtime in the area sees them. They are deleted with the personal data of the case.`,
    params: RunPath,
    body: z.strictObject({ add: z.array(Tag).max(MOST_TAGS).default([]), remove: z.array(Tag).max(MOST_TAGS).default([]) }).refine(({ add, remove }) => add.length + remove.length > 0, { path: ['add'], error: 'names no tag, and "remove" does not either' }),
    answer: z.object({ tags: z.array(z.string()) }),
    errors: ['conflict'],
    handle: ({ runtime, area, caller, params: { run }, body: { add, remove } }) =>
      runtime.store.inArea(area, async (tx) => {
        if (!(await isThere(tx, run, caller, area))) throw noSuchRun()
        const isDone = await changeRunTags(tx, run, { add, remove: remove.filter((one) => !add.includes(one)), by: personOf(caller).id, at: runtime.clock.now() })
        if (!isDone) throw new HttpError('conflict', `A run has ${MOST_TAGS} tags at most. Take one off before you add another.`, { reason: 'too_many_tags', fields: [{ field: 'add', message: `would give the run more than ${MOST_TAGS} tags` }] })
        return { tags: (await listRunTags(tx, run)).map(({ tag }) => tag) }
      }, 'runs.tag'),
  }),
  route({
    id: 'run_views.list',
    feature: 'runs',
    method: 'GET',
    path: '/api/v1/areas/:area/run-views',
    who: { kind: 'any_role', people: true },
    summary: 'The filters of runs that the caller keeps, and those that others share with the area, by name.',
    answer: z.object({ views: z.array(View) }),
    handle: ({ runtime, area, caller }) => runtime.store.inArea(area, async (tx) => ({ views: (await listRunViews(tx, personOf(caller).id)).map(viewFor(caller, area)) }), 'run_views.list'),
  }),
  route({
    id: 'run_views.add',
    feature: 'runs',
    method: 'POST',
    path: '/api/v1/areas/:area/run-views',
    who: { kind: 'any_role', people: true },
    summary: `Keeps a filter of runs under a name, for the caller or for everybody of the area. ${MOST_VIEWS} for each person at most.`,
    body: z.strictObject({ name: ViewName, isShared: z.boolean().default(false), filter: KeptFilter, /** How the table is arranged with it. */ look: KeptLook.nullable().default(null) }),
    answer: View,
    status: 201,
    errors: ['conflict'],
    async handle({ runtime, area, caller, body: { name, isShared, filter, look } }) {
      if (look) checkLook(caller, area, look)
      return runtime.store.inArea(area, async (tx) => {
        const [id, personId] = [Bun.randomUUIDv7(), personOf(caller).id]
        const done = await addRunView(tx, { id, personId, name, isShared, query: filter, look, at: runtime.clock.now() })
        if (done === 'too_many') throw new HttpError('conflict', `You keep ${MOST_VIEWS} views already. Delete one that you do not need any more.`, { reason: 'too_many_views' })
        if (done === 'name_taken') throw nameTaken()
        return viewFor(caller, area)((await getRunView(tx, id, personId))!)
      }, 'run_views.add')
    },
  }),
  route({
    id: 'run_views.change',
    feature: 'runs',
    method: 'PUT',
    path: '/api/v1/areas/:area/run-views/:view',
    who: { kind: 'any_role', people: true },
    summary: 'Gives a view another name or another filter, shares it, or shares it no longer. Only its owner and an administrator may.',
    params: ViewPath,
    body: z.strictObject({ /** The one that the caller has seen. */ version: z.int().min(1), name: ViewName, isShared: z.boolean(), filter: KeptFilter, /** Null: the view says nothing of it any more. Left out: it stays as it is. */ look: KeptLook.nullable().optional() }),
    answer: View,
    errors: ['conflict'],
    async handle({ runtime, area, caller, params: { view }, body: { version, name, isShared, filter, look } }) {
      if (look) checkLook(caller, area, look)
      return runtime.store.inArea(area, async (tx) => {
        const before = await toChange(tx, caller, area, view)
        const done = await changeRunView(tx, view, { version, name, isShared, query: filter, look, at: runtime.clock.now() })
        if (done === 'name_taken') throw before.personId === personOf(caller).id ? nameTaken() : new HttpError('conflict', `${before.personName} has another view with this name. Take another one.`, { reason: 'name_taken' })
        if (done === 'changed') throw changedMeanwhile()
        // an administrator who ends the sharing of a view does not see it any more
        return viewFor(caller, area)((await getRunView(tx, view, before.personId))!)
      }, 'run_views.change')
    },
  }),
  route({
    id: 'run_views.delete',
    feature: 'runs',
    method: 'DELETE',
    path: '/api/v1/areas/:area/run-views/:view',
    who: { kind: 'any_role', people: true },
    summary: 'Deletes a view. Its runs stay as they are. Only its owner and an administrator may.',
    params: ViewPath,
    query: z.object({ /** The one that the caller has seen. */ version: z.coerce.number().int().min(1) }),
    answer: null,
    errors: ['conflict'],
    async handle({ runtime, area, caller, params: { view }, query: { version } }) {
      await runtime.store.inArea(area, async (tx) => {
        await toChange(tx, caller, area, view)
        if (!(await deleteRunView(tx, view, version))) throw changedMeanwhile()
      }, 'run_views.delete')
    },
  }),
  route({
    id: 'run_look.get',
    feature: 'runs',
    method: 'GET',
    path: '/api/v1/areas/:area/run-look',
    who: { kind: 'any_role', people: true },
    summary: 'What the caller wants to see of the runs of this area: the numbers that stand above them on cards, and the columns of their table, each in its order.',
    answer: Look,
    handle: ({ runtime, area, caller }) => runtime.store.inArea(area, (tx) => lookOf(tx, caller, area), 'run_look.get'),
  }),
  route({
    id: 'run_look.choose',
    feature: 'runs',
    method: 'PUT',
    path: '/api/v1/areas/:area/run-look',
    who: { kind: 'any_role', people: true },
    summary: `Chooses the numbers that stand above the runs for the caller, ${MOST_CARDS} at most, or the columns of the table. What is left out stays as it is. It is kept with the person, so every browser shows the same, and it changes nothing for others.`,
    body: z.strictObject({
      cards: Cards.optional(),
      /** For one kind of row or more. Null: the usual columns again. */
      columns: z.strictObject({ run: Columns.nullable().optional(), conversation: Columns.nullable().optional(), case: Columns.nullable().optional() }).optional(),
    }).refine(({ cards, columns }) => cards !== undefined || Object.values(columns ?? {}).some((one) => one !== undefined), 'names nothing to change'),
    answer: Look,
    async handle({ runtime, area, caller, body: { cards, columns } }) {
      const chosen = ROWS_BY.flatMap((by) => (columns?.[by] === undefined ? [] : [[by, columns[by]] as const]))
      for (const [by, list] of chosen) checkColumns(caller, area, by, list ?? [], `columns.${by}`)
      return runtime.store.inArea(area, async (tx) => {
        const [personId, at] = [personOf(caller).id, runtime.clock.now()]
        if (cards) await chooseCards(tx, { personId, cards, at })
        if (chosen.length > 0) await chooseRunColumns(tx, { personId, columns: Object.fromEntries(chosen), at })
        return lookOf(tx, caller, area)
      }, 'run_look.choose')
    },
  }),
]
