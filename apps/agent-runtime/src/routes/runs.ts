/**
 * Runs, for people and for programs (CNS-3): the list with its search, one run, its events, the check of its record, and the export.
 *
 * Everybody with a role in the area reads what happened. The values of a case (what came in, what went out, what a person wrote) go only
 * to those of `VALUES_FOR` (`src/runs/may-see.ts`): for all others the server empties them before they leave, so no page has to hide anything.
 * Somebody whose roles only a package names reads the runs in their own name. Of every other one they hear that it is not there (`runsOf`).
 */
import { type BudgetStop as BudgetStopOfRun, isOwnOf, toldOf as toldOfBudget } from '@nexgile/agent-runtime/budgets'
import { personIn } from '@nexgile/agent-runtime/people'
import { exportRecords, type IsLeftOut, verifyRecord } from '@nexgile/agent-runtime/record'
import { budgetRestOf, budgetWaitOf, countLettersBackOfRuns, factsOfRuns, findRuns, findSeriesOf, getArea, getOthersOfRun, getRunFacts, heldStartOf, listDoorOfRuns, listRepeatsOf, listRuns, listWaitsFor, namesOfIds, pageOf, searchRuns, type AreaTx, type KnownOfRun, type RunSummary, type RunWaitsFor, startOfRun } from '@nexgile/agent-runtime/store'
import { whoAskedWhom } from '@nexgile/agent-runtime/teams'
import { z } from 'zod'
import type { ConnectionChoices } from '@nexgile/agent-runtime/connection-choices'
import { choicesNow } from '../area-settings/connection-choices.ts'
import { hasFeature } from '../features.ts'
import { type Caller, isProgramKey } from '../http/caller.ts'
import { downloadAhead, whoHears } from '../http/downloads.ts'
import { HttpError } from '../http/errors.ts'
import { wantsStream } from '../http/event-streams.ts'
import { BudgetStop, Cursor, cursorOf, Id, RunNames, runNames, Time } from '../http/fields.ts'
import { inForm } from '../http/newer-words.ts'
import { route } from '../http/routes.ts'
import { CameCount, cameFor } from '../runs/came-again.ts'
import { choicesOfRun, RunChoiceToSee } from '../runs/chosen.ts'
import type { Runtime } from '../runtime.ts'
import { asksMore, FINDER, finderOf, STARTS, STATES } from '../runs/finder.ts'
import { followRun, isOver } from '../runs/follow.ts'
import { goingOn } from '../runs/go-on.ts'
import { maySeeValues, readerOf, runsOf, seesAllRuns } from '../runs/may-see.ts'
import { othersDataOf, ownDataOf, talkOf } from '../runs/others-data.ts'
import { namesOfPackage, NO_NAMES, PackageNames } from '../runs/package-names.ts'
import { OthersOfRun, othersOfRun } from '../runs/others-of-run.ts'
import { KeptInBase, keptByRun } from '../runs/kept-in-bases.ts'
import { searchesFor } from '../runs/search-of-run.ts'
import { packageOf } from '../runs/packages.ts'
import { EVENTS_PAGE, Told, toldOf, WHOLE_EVENT } from '../runs/told.ts'
import { followsWork, nextOfRun, placeOfWork } from '../runs/work-of.ts'
import { packagesForTitles, titlesIn } from '../runs/workflow-titles.ts'
import { hasDecisionRecord } from './decision.ts'

const State = z.enum(STATES)

export const Run = z.object({
  id: Id,
  ...RunNames,
  package: z.string(),
  workflow: z.string(),
  state: State,
  startedBy: z.object({ kind: z.enum(STARTS), id: z.string(), name: z.string().nullable() }),
  isTest: z.boolean(),
  createdAt: Time,
  endedAt: Time.nullable(),
  deadlineAt: Time.nullable(),
  /** Of the models, in US dollars. */
  costUsd: z.string(),
  /**
   * Whom or what it waits for now. `role`: whoever has it, or one person as `person:` and their id or address; `people`: the names of who is
   * asked by name. `name` and `key`: of an `event`, its id and which one of them, such as the number of an invoice; of a `worker`, the connection and
   * the function that no action worker takes at the moment; of an `agent` of another platform, its name and the connection; of a `connection` whose
   * sign-in is refused, its name, and when the settings do not have it, the kind that it has to have; of a `file` whose pages are read for
   * the run, its name, null for whoever may not see the values of a case, and in `pages` how many are read of how many; of a `stop`, the id of what
   * it covers, null for the area and the whole Runtime, and in `key` what that is, such as `connection`; of a `time`, in `key` the code after which a call is made again then, such as `in_use`
   * or `too_many_calls`, `not_at_this_hour` for what is ready and would make a telephone ring now (docs/agents/night-rest.md), and null where the package names the time. A `model` has neither: its vendor takes only so many
   * questions in a minute, and the run waits for its turn. The key of an event is null for whoever may
   * not see the values of a case, and when the area hides it. Whoever may has to know it, as they have to know what an action was called with.
   * `until`: when nobody is asked or waited for any longer, of a `time` when the step goes on by itself, and of a `stop` when it ends by itself. Of many steps that wait at the same
   * time, the first ones stand here.
   */
  waitsFor: z.array(
    z.object({
      about: z.enum(['approval', 'question', 'event', 'time', 'worker', 'agent', 'connection', 'file', 'stop', 'model']), id: Id, role: z.string().nullable(), people: z.array(z.string()), name: z.string().nullable(), key: z.string().nullable(), since: Time,
      until: Time.nullable(), pages: z.object({ read: z.int(), of: z.int() }).nullable(),
    }),
  ),
  /**
   * The run of an agent of another kit, which works through the open door (docs/agents/open-door.md): it has no steps, only the calls of
   * the agent. `namedCase` false: the agent named no case, so the run is one call, and limits for a case do not hold for it.
   */
  door: z.object({ agent: Id, namedCase: z.boolean() }).nullable(),
  /** So many of its mails came back as undeliverable after they had gone out, and nobody has seen to them (docs/agents/came-back.md). Its state stays what it is. Left out: none. */
  cameBack: z.int().optional(),
  /** Which of several connections of the area it works with, as its start has chosen, or as the area says when it has not. It never changes. Left out: there was nothing to choose. */
  connections: z.array(RunChoiceToSee).optional(),
})

/** What a run did, by which it can be found (`src/routes/find-runs.ts`). */
const Facts = z.object({
  /** The version of its release. */
  version: z.string(),
  /** How long it has worked until now, in milliseconds, without the times at which it waited. Null: its record was deleted before it was counted. */
  tookMs: z.int().nullable(),
  /** It works now, so the time goes on. */
  isWorking: z.boolean(),
  /** Its reads and actions, the one that took the longest first. `title` as a release in use has it. */
  tools: z.array(z.object({ id: z.string(), title: z.string().nullable(), times: z.int(), errors: z.int(), tookMs: z.int() })),
  /** Empty for whoever has only a role that a package names. */
  tags: z.array(z.string()),
})

/** `workflowTitle`: as a release that is in use has it. Null: none of them has this workflow any more, or they cannot be read now. */
const ListedRun = Run.extend({
  workflowTitle: z.string().nullable(),
  /** When `with` asks for it. Null for a run from before an update that is not counted yet. */
  facts: Facts.nullable().optional(),
})

const shownFacts = ({ version, workedMs, isWorking, uses, tags }: KnownOfRun, { package: name }: Pick<RunSummary, 'package'>, titleOf: ReturnType<typeof titlesIn>, seesTags: boolean): z.input<typeof Facts> => ({
  version, tookMs: workedMs, isWorking,
  tools: uses.flatMap(({ kind, name: id, times, errors, tookMs }) => (kind === 'model' ? [] : [{ id, title: titleOf.tool(name, id), times, errors, tookMs }])),
  tags: seesTags ? tags : [],
})

/** Runs with the names of those who started them and of those they wait for. */
export async function described(tx: AreaTx, runs: readonly RunSummary[], seesValues: boolean, choices: ConnectionChoices): Promise<Array<z.input<typeof Run>>> {
  const waits = await listWaitsFor(tx, runs.map(({ id }) => id))
  const starters = (kind: string): string[] => runs.filter(({ startedBy }) => startedBy.kind === kind).map(({ startedBy }) => startedBy.id)
  const names = await namesOfIds(tx, { people: [...new Set([...starters('person'), ...waits.flatMap(({ people, role, standIn }) => [...people, ...[role, standIn].flatMap((one) => personIn(one) ?? [])])])], keys: [...new Set(starters('api'))] })
  const byRun = Map.groupBy(waits, ({ runId }) => runId)
  const back = await countLettersBackOfRuns(tx, runs.map(({ id }) => id))
  const doors = new Map((await listDoorOfRuns(tx, runs.map(({ id }) => id))).map(({ runId, agent, namedCase }) => [runId, { agent, namedCase }]))
  return runs.map((run) => {
    const { id, package: pack, workflow, state, startedBy, isTest, createdAt, endedAt, deadlineAt, costUsd } = run
    const name = startedBy.kind === 'person' ? names.people[startedBy.id] : startedBy.kind === 'api' ? names.keys[startedBy.id] : undefined
    return { id, ...runNames(run), package: pack, workflow, state, startedBy: { ...startedBy, name: name ?? null }, isTest, createdAt, endedAt, deadlineAt, costUsd, waitsFor: (byRun.get(id) ?? []).flatMap((wait) => whom(wait, names.people, seesValues)), door: doors.get(id) ?? null, ...(back.has(id) && { cameBack: back.get(id)! }), ...(run.connections && { connections: choicesOfRun(choices, run) }) }
  })
}

async function valuesFor(runtime: Runtime, area: string, runId: string, talker: string | null, caller: Caller): Promise<'shown' | 'conversation' | 'own' | 'own_conversation' | 'hidden'> {
  const { person } = readerOf(caller, area)
  if (isProgramKey(caller)) return 'own'
  if (maySeeValues(caller, area)) return talker === null || talker === person ? 'shown' : 'conversation'
  if (!(await ownDataOf(runtime, area, runId, person))) return 'hidden'
  return talker === person ? 'own_conversation' : 'own'
}

/** The stand-in is asked beside the role, not in its place. */
const whom = ({ about, id, role, standIn, people, name, key, since, until, pages }: RunWaitsFor, names: Record<string, string>, seesValues: boolean) => {
  const same = { about, id, name: about === 'file' && !seesValues ? null : name, key: about === 'event' && !seesValues ? null : key, since, until, pages }
  if (about !== 'approval' && about !== 'question') return [{ ...same, role: null, people: [] }]
  return [role, standIn].filter((one, index) => one !== null || (index === 0 && people.length > 0)).map((one) => {
    const person = personIn(one)
    return { ...same, role: one, people: (person === null ? people : [person]).map((id) => names[id] ?? id) }
  })
}

export const RunPath = z.object({ area: z.string(), run: Id })
export const noSuchRun = () => new HttpError('not_found', 'There is no such run in this area.')
export const isThere = async (tx: AreaTx, runId: string, caller: Caller, area: string): Promise<boolean> => (await listRuns(tx, { ids: [runId], limit: 1, ...runsOf(caller, area) })).length > 0

const RunEvents = z.object({
  ...Told.shape,
  /** The run of these events, when it is the new one that goes on with the work of the run that was asked for. */
  run: Id.optional(),
  /** The state of the run when it was asked: when it is over and there are no more events, nothing comes any more. */
  state: State,
  more: z.boolean(),
})
/** No run has more. */
const MOST_EVENTS = 2_147_483_647
/** What a browser or a program sends when it comes back after a cut. */
function lastNumber(request: Request): number | null {
  const sent = request.headers.get('last-event-id') ?? ''
  if (sent === '') return null
  if (!/^\d{1,10}$/.test(sent)) throw new HttpError('bad_request', 'The header Last-Event-ID is not the number of an event of a run.')
  return Math.min(Number(sent), MOST_EVENTS)
}

const Check = z.object({
  events: z.int(),
  /** Those that no signed list names yet: the newest. */
  notListed: z.int(),
  /** The record was deleted after its time: only the event of the area that says so was checked. */
  isDeleted: z.boolean(),
  /** The first thing that is wrong, or null. Without a number it is no event of the run: a signed list is not as it was, or the run is gone (`run_missing`). */
  problem: z.object({ code: z.string(), number: z.int().nullable(), message: z.string() }).nullable(),
  checkedAt: Time,
})

const AskedPlace = z.object({
  /** Names the place in this answer. */
  id: z.string(),
  /** The `id` of who asked. Null for the run itself. */
  askedBy: z.string().nullable(),
  /** `agent`: the agent of a step of the workflow. `helper`: an agent that it asked. `workflow`: the run itself, and the runs that its steps started. One of another package has its own `package`, also when an agent asked it. */
  kind: z.enum(['workflow', 'agent', 'helper']),
  package: z.string(),
  workflow: z.string(),
  /** The step of the workflow in which it works. Null for a workflow. */
  step: z.string().nullable(),
  /** Null for a workflow, and for the agent of a step that has not done anything yet. */
  agent: z.string().nullable(),
  /** How often it was asked, and how that ended. */
  times: z.int(),
  done: z.int(),
  failed: z.int(),
  /** Broken off, because the run was over before. */
  canceled: z.int(),
  open: z.int(),
  /** The calls of models that it made itself. */
  calls: z.int(),
  /** Those for whose model nobody had set a price. They are in none of the costs. */
  callsWithoutPrice: z.int(),
  /** Of its own calls, in US dollars. */
  costUsd: z.string(),
  /** The same with everybody that it asked. */
  totalUsd: z.string(),
})

async function checked({ recordCheck, clock }: Runtime, areaId: string, runId: string): Promise<z.input<typeof Check>> {
  const { events, notListed, isDeleted, problem } = await verifyRecord(recordCheck, { areaId, runId })
  return { events, notListed, isDeleted, problem: problem && { code: problem.code, number: problem.runId === null ? null : problem.number, message: problem.message }, checkedAt: clock.now() }
}

export const runRoutes = [
  route({
    id: 'runs.list',
    method: 'GET',
    path: '/api/v1/areas/:area/runs',
    who: { kind: 'any_role' },
    summary: 'The runs of the area, the newest first. Whoever has only a role that a package names gets the runs that work in their name. `search` finds the beginning of the key of a case, a whole number that another system shows for an action, or the id of a run, an action or a read. `own=cases` gives the cases of the caller alone.',
    query: z.object({
      ...FINDER,
      /** Only the cases in the name of the caller, also for whoever sees every run: no answers in conversations, and no runs that others have started. */
      own: z.literal('cases').optional(),
      /** `tried_again`: leaves out what nobody has to look at any more, because another run has repeated it, because it is tried again by itself later, or because a person has said that nothing is left to do there. */
      without: z.literal('tried_again').optional(),
      /** `next` of the page before. */
      before: Cursor.transform(({ at, id }) => ({ createdAt: at, id })).optional(),
      limit: z.coerce.number().int().min(1).max(200).default(50),
      /** `facts`: also what each run did. */
      with: z.literal('facts').optional(),
    }),
    answer: z.object({
      runs: z.array(ListedRun),
      next: z.string().nullable(),
      /** Of the area, when `with` asks for the facts: the days of the filter begin and end in it. */
      timeZone: z.string().optional(),
    }),
    async handle({ runtime, area, caller, query: { before, limit, with: more, own, without, ...query } }) {
      if ((asksMore(query) || more) && !hasFeature(runtime.settings, area, 'runs')) throw new HttpError('bad_request', 'In this area runs are found by "search", "state", "package", "workflow" and "endedWithinHours" alone. The part "runs" in its settings finds them by everything.', { reason: 'feature_off' })
      const packages = await packagesForTitles(runtime, area)
      const titleOf = titlesIn(packages)
      return runtime.store.inArea(area, async (tx) => {
        const { timeZone } = (await getArea(tx))!
        const now = runtime.clock.now()
        const { text, ...filter } = {
          ...finderOf(query, { caller, area, timeZone, now }), ...(own && { onlyCases: true, forPerson: caller.kind === 'person' ? caller.id : '' }), ...(without && { withoutTriedAgainAt: now }), before, limit: limit + 1,
        }
        // what could always be asked is found in the runs themselves, also when some of them are not counted yet
        const ids = asksMore(query) ? await findRuns(tx, { ...filter, text }) : text === undefined ? null : await searchRuns(tx, { ...filter, text })
        const { page: runs, last } = pageOf(await listRuns(tx, ids === null ? filter : { ids, limit: limit + 1 }), limit)
        const shown = await described(tx, runs, maySeeValues(caller, area), choicesNow(runtime.settings, runtime.areaSettings)(area))
        const facts = more === undefined ? null : await factsOfRuns(tx, runs.map(({ id }) => id))
        const factsOf = (run: RunSummary) => {
          const known = facts?.get(run.id)
          return known ? shownFacts(known, run, titleOf, seesAllRuns(caller, area)) : null
        }
        return { runs: shown.map((run, index) => ({ ...run, workflowTitle: titleOf.workflow(run.package, run.workflow), ...(facts && { facts: factsOf(runs[index]!) }) })), next: last ? cursorOf(last.createdAt, last.id) : null, ...(facts && { timeZone }) }
      }, 'runs.list')
    },
  }),
  route({
    id: 'runs.get',
    method: 'GET',
    path: '/api/v1/areas/:area/runs/:run',
    who: { kind: 'any_role', programKey: ['start'] },
    summary: 'One run: its state, its release, the names of what is in it, and how many events it has. Asked with an access key for a run whose work goes on as a new run, it is the one that does the work now (docs/agents/programs.md).',
    params: RunPath,
    answer: Run.extend({
      release: z.object({ version: z.string(), digest: z.string(), state: z.enum(['installed', 'retired', 'revoked']) }),
      parentRunId: Id.nullable(),
      /** `step`: the key of the step of this run that started it, or that of the call of an agent, as the events have it. Null for a run of long ago. */
      children: z.array(z.object({ id: Id, package: z.string(), workflow: z.string(), subject: RunNames.subject, state: State, step: z.string().nullable() })),
      /** So many more has it started that are not in `children`: it has the first 200, and of more those that are not done before the others. Left out: none. */
      moreChildren: z.int().optional(),
      /** The other packages that it uses, and the one that has started it. Left out: none. */
      others: OthersOfRun.optional(),
      /** The code and the step alone: the words can quote what came in, and stand in the events. */
      error: z.object({ code: z.string(), step: z.string().nullable() }).nullable(),
      /**
       * The step from which a run that failed can go on, when an operator lets it run again (`runs.retry_step`). Null: it cannot.
       * `after`: the run that this step has started and that has to be done before.
       */
      goesOnFrom: z.object({ step: z.string(), after: z.object({ id: Id, workflow: z.string(), state: State }).nullable() }).nullable(),
      /**
       * The run that this one repeats, and from which of its steps on: the key of the step in that run, and of those in the runs inside of it. `from` null: from the
       * beginning. A run that a step of a repeat has started names the one which that step had started before.
       */
      repeats: z.object({ run: Id, from: z.array(z.string()).nullable() }).nullable(),
      /** The runs that repeat this one, the newest first. Such a run does its work now, so `goesOnFrom` is null. */
      repeatedBy: z.array(z.object({ id: Id, state: State, createdAt: Time, by: z.string().nullable() })),
      /** Only in an area with the part `schedules`: it is one of the tries of a run that is tried again as a whole when it fails. `runs.tries` says which ones there are. */
      hasTries: z.boolean().optional(),
      /** The access key of the program that has started it in the name of a person (`startedBy`). Left out: nobody spoke for them. */
      throughKey: z.object({ id: Id, name: z.string().nullable() }).optional(),
      /** Something else came for its case since it began, such as a second letter about the same invoice: `runs.came_again` says what. Null: nothing did. */
      cameAgain: CameCount.nullable(),
      /**
       * The letter with which it began had come before, word for word and from the same person: when it was written then, and the run that began with it. `run` and `state` are null when
       * the caller does not see that run, or nobody knows it any more. Left out: it had not come before.
       */
      letterBefore: z.object({ at: Time, run: Id.nullable(), state: State.nullable() }).optional(),
      /** False for a moment after the run has failed, and after its step was let run again: ask again soon. */
      isSettled: z.boolean(),
      /** How many were written, also when the record is deleted. */
      events: z.int(),
      lastEventAt: Time.nullable(),
      /**
       * `conversation`: it belongs to the conversation of another person with an agent, who alone reads what was said. `own_conversation`: to one of
       * the caller, who reads the same as with `own`. `own`: the run works in the name of the caller, who reads what they have started it with, what was read with their own access, and how it ended.
       */
      values: z.enum(['shown', 'own', 'own_conversation', 'hidden', 'conversation', 'deleted']),
      /** The conversation of the caller with an agent to which it belongs. Null: to none, or to that of another person. */
      conversation: Id.nullable(),
      /** The time for which the area keeps its records is over: the events are gone. */
      recordDeleted: z.boolean(),
      /** It decided about a person, is over, and the caller may read its decision record. */
      hasDecisionRecord: z.boolean(),
      names: PackageNames,
      /** Only in an area with the part `knowledge`: the reads of its release that search a knowledge base in which the caller can test a search, with the id of the base, or with `#service` or `+shops+travel` for several that are searched as one. `knowledge_bases.search_of_run` says what one of them has asked. */
      searches: z.record(z.string(), z.string()).optional(),
      /** Only in an area with the part `knowledge`: the titles of the knowledge bases in `searches`, by their ids. */
      bases: z.record(z.string(), z.string()).optional(),
      /** Only in an area with the part `knowledge`: what its steps have put into knowledge bases and taken out of them, the first one first. */
      knowledge: z.array(KeptInBase).optional(),
      /** Only in an area with the part `runs`. Null for a run from before an update that is not counted yet. */
      facts: Facts.nullable().optional(),
      /** Only in an area with the part `budgets`, or with budgets from Studio: the budget for which the run waits, before it begins or, with `isCall`, before the next question to a model. Null: for none. */
      budget: BudgetStop.nullable().optional(),
      /** It waits at this start until somebody has looked at what its sender sends (`starts.sender_goes_on`). Left out: it does not. */
      heldAt: z.string().optional(),
    }),
    handle: async ({ runtime, area, caller, params }) => {
      const isFound = hasFeature(runtime.settings, area, 'runs')
      const packages = isFound ? await packagesForTitles(runtime, area) : []
      const choices = choicesNow(runtime.settings, runtime.areaSettings)(area)
      const found = await runtime.store.inArea(area, async (tx) => {
        const who = runsOf(caller, area)
        const place = followsWork(caller) ? await placeOfWork(tx, params.run, 'all', who) : null
        const run = place?.run ?? (await listRuns(tx, { ids: [params.run], limit: 1, ...who }))[0]
        const facts = run && (await getRunFacts(tx, run.id))
        if (!facts) return null
        const known = isFound ? (await factsOfRuns(tx, [run.id])).get(run.id) : undefined
        const waits = !runtime.budgets.isOn(area) || run.endedAt !== null ? null : run.state === 'queued' ? await budgetWaitOf(tx, run.id) : await budgetRestOf(tx, run.id)
        const repeatedBy = await described(tx, await listRuns(tx, { ids: await listRepeatsOf(tx, run.id), limit: 100, ...runsOf(caller, area) }), false, choices)
        const start = run.parentRunId === null ? await startOfRun(tx, run.id) : null
        const through = run.startedBy.kind === 'person' ? (start?.accessKey ?? null) : null
        const ofLetter = start?.letterBefore ? (await listRuns(tx, { ids: [start.letterBefore.runId], limit: 1, ...runsOf(caller, area) }))[0] : undefined
        const letterBefore = start?.letterBefore ? { at: start.letterBefore.at, run: ofLetter?.id ?? null, state: ofLetter?.state ?? null } : undefined
        const throughKey = through === null ? undefined : { id: through, name: (await namesOfIds(tx, { people: [], keys: [through] })).keys[through] ?? null }
        const hasTries = hasFeature(runtime.settings, area, 'schedules') ? (await findSeriesOf(tx, run.id)) !== null : undefined
        const heldAt = run.state === 'queued' ? await heldStartOf(tx, run.id) : null
        return { run, before: place?.before ?? 0, facts, repeatedBy, hasTries, throughKey, letterBefore, heldAt, others: await getOthersOfRun(tx, run.id), stand: await cameFor(tx, run.id, caller), stop: !waits || ('budget' in waits && waits.budget === null) ? null : (waits.said as unknown as BudgetStopOfRun), more: isFound ? { facts: known ? shownFacts(known, run, titlesIn(packages), seesAllRuns(caller, area)) : null } : {}, described: (await described(tx, [run], maySeeValues(caller, area), choices))[0]! }
      }, 'runs.get')
      if (!found) throw noSuchRun()
      const { run, facts, repeatedBy, hasTries, throughKey, letterBefore, heldAt, stop, stand } = found
      const pack = await packageOf(runtime, area, facts.release.digest)
      const { names: othersNames, ...others } = await othersOfRun(runtime, area, pack, found.others)
      const talk = await talkOf(runtime, area, run.id)
      const values = facts.valuesDeleted ? ('deleted' as const) : await valuesFor(runtime, area, run.id, talk?.personId ?? null, caller)
      return {
        ...found.described,
        // a key for one example hears that somebody is asked, and not who that is
        ...(isProgramKey(caller) && { waitsFor: found.described.waitsFor.map((one) => ({ ...one, role: null, people: [] })) }),
        ...found.more,
        release: facts.release,
        parentRunId: run.parentRunId,
        children: facts.children,
        ...(facts.moreChildren > 0 && { moreChildren: facts.moreChildren }),
        error: run.error && { code: run.error.code, step: run.error.step ?? null },
        ...(await goingOn(runtime, area, run)),
        repeats: run.repeats && { run: run.repeats.runId, from: run.repeats.from },
        repeatedBy: repeatedBy.map(({ id, state, createdAt, startedBy }) => ({ id, state, createdAt, by: startedBy.name })),
        cameAgain: stand ? { came: stand.came, read: stand.read, toRead: stand.toRead, run: stand.runId } : null,
        ...(hasTries !== undefined && { hasTries }),
        ...(throughKey && { throughKey }),
        ...(letterBefore && { letterBefore }),
        ...(heldAt !== null && { heldAt }),
        events: found.before + facts.events,
        lastEventAt: facts.lastEventAt,
        values,
        conversation: talk !== null && talk.personId === readerOf(caller, area).person ? talk.id : null,
        recordDeleted: facts.recordDeleted,
        hasDecisionRecord: await hasDecisionRecord(runtime, pack, run, facts, caller, area),
        ...(runtime.budgets.isOn(area) && { budget: stop && toldOfBudget(stop, { timeZone: (await runtime.budgets.ready(area))!.timeZone, does: 'waits', isTheirs: isOwnOf(stop, caller.kind === 'person' ? { personId: caller.id } : null) }) }),
        ...others,
        names: { ...(pack ? namesOfPackage(pack, run.workflow) : NO_NAMES), ...othersNames },
        ...(hasFeature(runtime.settings, area, 'knowledge') && { ...(await searchesFor(runtime, area, caller, pack)), knowledge: await keptByRun(runtime, area, caller, run.id, values === 'shown') }),
      }
    },
  }),
  route({
    id: 'runs.events',
    method: 'GET',
    path: '/api/v1/areas/:area/runs/:run/events',
    who: { kind: 'any_role', programKey: ['start'] },
    summary: 'What happened in a run, in its order, after the event with the number `after`. With "Accept: text/event-stream" the answer stays open and says what happens from then on, until the run is over. Asked with an access key, the events go on with those of the new run when the work goes on as one, and so do their numbers.',
    params: RunPath,
    /** `after`: for an answer that stays open, the header Last-Event-ID counts before it. */
    query: z.object({ after: z.coerce.number().int().min(0).max(MOST_EVENTS).default(0), limit: z.coerce.number().int().min(1).max(500).default(500) }),
    answer: {
      own:
        'As JSON, a page of events: ask again with the last number to follow a run. In an area with the part "programs", with "Accept: text/event-stream", a text/event-stream (docs/agents/programs.md): each event has its number as its `id`, such as `run.done`, `run.waits` or `step.done` as its name, and in its data what the page says of it, with the few fields that matter most in front. An event `alive` comes at once and every 15 seconds. The answer ends when the run is over, and after some minutes in any case: come again with the last number in the header Last-Event-ID. 204: the run is over, and nothing comes after this number.',
      type: 'text/event-stream',
      json: { 200: RunEvents },
      or: { 204: 'The run is over, and nothing comes after this number' },
    },
    errors: ['too_many'],
    async handle({ runtime, request, requestId, area, caller, params: { run: id }, query: { after, limit } }) {
      if (wantsStream(request) && caller.kind !== 'nobody' && hasFeature(runtime.settings, area, 'programs')) {
        const from = lastNumber(request) ?? after
        const next = await nextOfRun(runtime, { area, run: id, after: from, limit: 1, size: EVENTS_PAGE }, caller)
        if (!next) throw noSuchRun()
        if (isOver(next.run.state) && next.events.length === 0 && !next.isCut) return new Response(null, { status: 204 })
        const stream = await runtime.streams.answer(request, caller, (out) => followRun(runtime, { area, run: id, after: from }, caller, out), { isOn: () => hasFeature(runtime.settings, area, 'programs') })
        if (!stream) throw noSuchRun()
        return stream
      }
      const page = await nextOfRun(runtime, { area, run: id, after, limit, size: limit === 1 ? WHOLE_EVENT : EVENTS_PAGE }, caller)
      if (!page) throw noSuchRun()
      const { run, before, isCut } = page
      const { events, ...names } = await toldOf(runtime, { area, runId: run.id }, page.events, caller)
      return Response.json(await inForm(RunEvents, { events: events.map((event) => ({ ...event, number: before + event.number })), ...names, ...(run.id !== id && { run: run.id }), state: run.state, more: isCut }, runtime, { route: 'runs.events', request: requestId }))
    },
  }),
  route({
    id: 'runs.agents',
    method: 'GET',
    path: '/api/v1/areas/:area/runs/:run/agents',
    who: { kind: 'any_role' },
    summary: 'Who asked whom in a run, as a tree with the cost of each agent: each place stands behind the one that asked. An agent that was asked several times at one place stands there once.',
    params: RunPath,
    answer: z.object({ asked: z.array(AskedPlace) }),
    handle: async ({ runtime, area, caller, params }) => {
      const asked = await runtime.store.inArea(area, async (tx) => ((await isThere(tx, params.run, caller, area)) ? whoAskedWhom(tx, params.run) : []), 'runs.agents')
      if (asked.length === 0) throw noSuchRun()
      return { asked }
    },
  }),
  route({
    id: 'runs.check',
    method: 'GET',
    path: '/api/v1/areas/:area/runs/:run/check',
    who: { kind: 'any_role' },
    summary: 'Reads every event of the run and checks that nobody has changed, added or taken away one since it was written.',
    params: RunPath,
    answer: Check,
    handle: async ({ runtime, area, caller, params }) => {
      const isRunThere = await runtime.store.inArea(area, (tx) => isThere(tx, params.run, caller, area), 'runs.check')
      if (!isRunThere && !seesAllRuns(caller, area)) throw noSuchRun()
      const check = await checked(runtime, area, params.run)
      if (!isRunThere && check.problem?.code === 'run_missing' && check.events === 0) throw noSuchRun()
      return check
    },
  }),
  route({
    id: 'runs.export',
    method: 'GET',
    path: '/api/v1/areas/:area/runs/:run/export',
    who: { kind: 'any_role' },
    summary: 'The whole record of a run as one JSON file: the result of its check, and every event with its digest.',
    params: RunPath,
    answer: { own: 'A file: `{ "format": "nexgile.run-record/v1", "run", "check", "record": [...] }`. `record` has the lines of the export of the whole area. For who may not see the values of the case, or some of them, these are left out, and the line says so', type: 'application/json' },
    async handle(asked) {
      const runId = asked.params.run
      const record = await recordOf(asked, runId, 'runs.export')
      if (!record) throw noSuchRun()
      return new Response(await downloadAhead(record.file()), { headers: { 'content-type': 'application/json', 'content-disposition': `attachment; filename="${fileOfRun(runId)}"` } })
    },
  }),
]

/** What the record of a run is called when somebody saves it. */
export const fileOfRun = (runId: string): string => `run-${runId.replace(/[^\w.-]/g, '_')}.json`

/** The whole record of a run as one file, with the result of its check. Null: there is no such run for the caller. */
export async function recordOf({ runtime, requestId, area, caller }: { runtime: Runtime; requestId: string; area: string; caller: Caller }, runId: string, asking: string): Promise<{ caseKey: string; check: z.output<typeof Check>; file(): ReadableStream<Uint8Array> } | null> {
  const about = { route: asking, request: requestId }
  const [run] = await runtime.store.inArea(area, async (tx) => described(tx, await listRuns(tx, { ids: [runId], limit: 1, ...runsOf(caller, area) }), maySeeValues(caller, area), choicesNow(runtime.settings, runtime.areaSettings)(area)), asking)
  if (!run) return null
  const check = await inForm(Check, await checked(runtime, area, runId), runtime, about)
  const { store, settings } = runtime
  const reader = readerOf(caller, area)
  const leftOut = async (): Promise<IsLeftOut> => {
    if (maySeeValues(caller, area)) return (await othersDataOf(runtime, area, runId, reader)).isIn
    const own = await ownDataOf(runtime, area, runId, reader.person)
    return (event, number) => !own?.isIn(event, number)
  }
  const head = JSON.stringify({ format: 'nexgile.run-record/v1', run: await inForm(Run, run, runtime, about), check })
  return {
    caseKey: run.caseKey, check,
    file: () => jsonStream(`${head.slice(0, -1)},"record":[`, ']}\n', (write) => exportRecords({ store, keys: settings.encryptionKeys, leftOut }, { areaId: area, runId }, write)),
  }
}

/** `start`, the lines that `make` writes with commas between them, and `end`. It waits for the reader, so a long record needs no memory. */
function jsonStream(start: string, end: string, make: (write: (line: string) => Promise<void>) => Promise<unknown>): ReadableStream<Uint8Array> {
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>()
  const told = whoHears()
  const writer = writable.getWriter()
  const encoder = new TextEncoder()
  const write = (text: string): Promise<void> => writer.write(encoder.encode(text))
  void (async () => {
    await write(start)
    let isFirst = true
    await make(async (line) => {
      await write(`${isFirst ? '' : ','}\n${line.trimEnd()}`)
      isFirst = false
    })
    await write(end)
    await writer.close()
  })().catch((err: unknown) => (told(err), writer.abort(err).catch(() => {})))
  return readable
}
