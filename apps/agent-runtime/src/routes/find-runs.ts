/**
 * Runs are found by everything (OBS-1, #2047): the numbers above the list, those of each tool and each model, what there is to choose from in
 * the filter, the views that people keep, and the words that they put on a run. The list itself is `runs.list`, with the same filter.
 *
 * Every count is one of runs that the caller may see (`runsOf`), so nobody learns from a filter how many runs others have.
 */
import {
  addRunView, type AreaTx, changeRunTags, changeRunView, countedSince, deleteRunView, getArea, getRunView, listRunChoices, listRunTags, listRunViews, MOST_TAGS, MOST_VIEWS, namesOfIds, numbersOfRuns, oldestRunAt, ROLES, type RunNumbers, type RunView, sumRunUses,
} from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import type { Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Id, Name, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import type { Runtime } from '../runtime.ts'
import { barsFor, FINDER, finderOf, KeptFilter, type FinderQuery, NO_CENTRE, PERIODS, STARTS, Tag } from '../runs/finder.ts'
import { rolesOf, seesAllRuns } from '../runs/may-see.ts'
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
  /** Half of the runs that are over worked no longer than this, and 95 and 99 of 100 no longer than the next two. */
  half: Took,
  p95: Took,
  p99: Took,
})
const shownNumbers = ({ runs, errors, costUsd, half, p95, p99 }: RunNumbers): z.input<typeof Numbers> => ({ runs, errors, costUsd, half, p95, p99 })

/** Runs that are older than these numbers are counted beside the other work, the newest first. */
const Counted = {
  /** False: some runs from before an update of the Runtime are not counted yet, so numbers and lists with a filter miss them. */
  isComplete: z.boolean(),
  /** Then: all runs that were made since are counted. Null: only those since the update. */
  completeFrom: Time.nullable(),
}
const counted = async (tx: AreaTx, from: Date): Promise<{ isComplete: boolean; completeFrom: Date | null }> => {
  const left = await countedSince(tx)
  return left === null || (left.at !== null && left.at <= from) ? { isComplete: true, completeFrom: null } : { isComplete: false, completeFrom: left.at }
}

const asking = async (tx: AreaTx, { runtime, caller, area, query }: { runtime: Runtime; caller: Caller; area: string; query: FinderQuery }) => {
  const { timeZone } = (await getArea(tx))!
  const now = runtime.clock.now()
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
  /** Goes up with each change. */
  version: z.int(),
  changedAt: Time,
  /** The caller may change and delete it. */
  mayChange: z.boolean(),
})
const viewFor = (caller: Caller, area: string) => {
  const { id: me } = personOf(caller)
  const isAdministrator = rolesOf(caller, area).has('administrator')
  return ({ id, name, isShared, personId, personName, query, version, changedAt }: RunView): z.input<typeof View> => ({ id, name, isShared, owner: { id: personId, name: personName, isMe: personId === me }, filter: query, version, changedAt, mayChange: personId === me || isAdministrator })
}
const ViewPath = z.object({ area: z.string(), view: Id })
const ViewName = Name.max(100)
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
    summary: 'The numbers of the runs that a filter finds: how many, how long they worked, how many had an error and what they cost, of all together and of each hour, day, week or month. The filter is that of `runs.list`, and only runs that the caller may see count.',
    query: Filter.extend({
      /** How long a bar is. Without it, one that fits the time. */
      per: z.enum(PERIODS).optional(),
    }),
    answer: Numbers.extend({
      timeZone: z.string(),
      /** The time that these numbers are about, `to` not with it. */
      from: Time,
      to: Time,
      per: z.enum(PERIODS),
      /** All runs of this time that the caller may see, whatever else the filter asks. */
      of: z.int(),
      /** False: the caller may see no run at all in this area, whatever the time. */
      hasRuns: z.boolean(),
      /** Each from its beginning until that of the next one, also those without a run. The first and the last one can be shorter than the others. */
      bars: z.array(Numbers.extend({ from: Time, to: Time })),
      ...Counted,
      /** When they were read. */
      at: Time,
    }),
    handle: ({ runtime, area, caller, query: { per: asked, ...query } }) =>
      runtime.store.inArea(area, async (tx) => {
        const { timeZone, now, finder } = await asking(tx, { runtime, caller, area, query })
        const { edges, per } = await barsFor(tx, finder, asked, timeZone, now)
        const { from: _from, to: _to, ...rest } = finder
        const { all, total, parts } = await numbersOfRuns(tx, rest, edges)
        const known = await counted(tx, edges[0]!)
        return {
          timeZone, from: edges[0]!, to: edges.at(-1)!, per, of: all, ...shownNumbers(total), at: now, ...known,
          hasRuns: all > 0 || !known.isComplete || (await oldestRunAt(tx, { forPerson: finder.forPerson })) !== null,
          bars: parts.map((part, index) => ({ from: edges[index]!, to: edges[index + 1]!, ...shownNumbers(part) })),
        }
      }, 'runs.numbers'),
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
    summary: 'What there is to choose from in the filter of the runs: the workflows, agents, releases, people, access keys, tools, models, errors, cost centres and tags of the runs of a time that the caller may see.',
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
      /** Empty when no run counts for one. `-`: runs without one. A title is null when the settings of the area have none for it. */
      costCentres: z.array(z.object({ id: z.string(), title: z.string().nullable() })),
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
          models: found.models.toSorted(), errors: found.errors.toSorted(),
          costCentres: centres.length === 0 ? [] : [...byName(centres.map((id) => ({ id, title: titles.get(id) ?? null }))), ...(found.costCentres.includes(null) ? [{ id: NO_CENTRE, title: null }] : [])],
          tags: seesAllRuns(caller, area) ? found.tags : [],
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
    body: z.strictObject({ name: ViewName, isShared: z.boolean().default(false), filter: KeptFilter }),
    answer: View,
    status: 201,
    errors: ['conflict'],
    handle: ({ runtime, area, caller, body: { name, isShared, filter } }) =>
      runtime.store.inArea(area, async (tx) => {
        const [id, personId] = [Bun.randomUUIDv7(), personOf(caller).id]
        const done = await addRunView(tx, { id, personId, name, isShared, query: filter, at: runtime.clock.now() })
        if (done === 'too_many') throw new HttpError('conflict', `You keep ${MOST_VIEWS} views already. Delete one that you do not need any more.`, { reason: 'too_many_views' })
        if (done === 'name_taken') throw nameTaken()
        return viewFor(caller, area)((await getRunView(tx, id, personId))!)
      }, 'run_views.add'),
  }),
  route({
    id: 'run_views.change',
    feature: 'runs',
    method: 'PUT',
    path: '/api/v1/areas/:area/run-views/:view',
    who: { kind: 'any_role', people: true },
    summary: 'Gives a view another name or another filter, shares it, or shares it no longer. Only its owner and an administrator may.',
    params: ViewPath,
    body: z.strictObject({ /** The one that the caller has seen. */ version: z.int().min(1), name: ViewName, isShared: z.boolean(), filter: KeptFilter }),
    answer: View,
    errors: ['conflict'],
    handle: ({ runtime, area, caller, params: { view }, body: { version, name, isShared, filter } }) =>
      runtime.store.inArea(area, async (tx) => {
        const before = await toChange(tx, caller, area, view)
        const done = await changeRunView(tx, view, { version, name, isShared, query: filter, at: runtime.clock.now() })
        if (done === 'name_taken') throw before.personId === personOf(caller).id ? nameTaken() : new HttpError('conflict', `${before.personName} has another view with this name. Take another one.`, { reason: 'name_taken' })
        if (done === 'changed') throw changedMeanwhile()
        // an administrator who ends the sharing of a view does not see it any more
        return viewFor(caller, area)((await getRunView(tx, view, before.personId))!)
      }, 'run_views.change'),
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
]
