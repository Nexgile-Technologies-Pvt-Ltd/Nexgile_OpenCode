/**
 * Deletes once a day what has no use any more. The records of runs are not here: how long those stay is the settings' to say (RTM-8).
 * Several programs may do it at the same time; what one has deleted, another does not find.
 */
import { KEEP_CALLS_DAYS } from '@nexgile/agent-runtime/agent-memory'
import { pause } from '@nexgile/agent-runtime/clock'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { deleteOldObservations } from '@nexgile/agent-runtime/observations'
import { MOST_KEEP_DAYS } from '@nexgile/agent-runtime/event-addresses'
import { deleteEndedEventSecrets, deleteOldAgentDays, deleteOldDangerReports, deleteOldEventArrivals, deleteOldEventMessages, deleteOldHeardEvents, deleteOldKept, deleteOldLetters, deleteOldMemory, deleteOldMemoryCalls, deleteOldMemoryDeletions, deleteOldModelCalls, deleteOldPersonAsks, deleteOldPersonRequests, deleteOldSaidNo, deleteOldPromises, deleteOldProofDays, deleteOldRefusals, deleteOldRuleFinds, deleteOldRuleMeasures, deleteOldRounds, deleteOldRunFiles, deleteOldScheduleCalls, deleteOldScheduleStarts, deleteOldSeries, deleteOldSignIns, deleteOldStudioDays, deleteOldTriggerEvents, deleteOldTroubles, endCircles, endManyFromOne, endKeysOfClosed, listAreas, MODEL_CALLS_DAYS, type Store } from '@nexgile/agent-runtime/store'
import type { StoredWorkbenches } from '@nexgile/agent-runtime/workbenches'
import { hasFeature } from './features.ts'
import { errorWords, type Log } from './log.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'
import { endOldSettingsRoles } from './sign-in/roles.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR
/** After a failure, such as a database that is away. */
const AGAIN_MS = HOUR

/** Sessions stay for this long after their end, to say who was here. */
const KEEP_SESSIONS_MS = 30 * DAY
/** Roles of the settings end for people who were not here for this long. They come back with the next sign-in. */
export const KEEP_GROUP_ROLES_DAYS = 90
/** Problems that an operator has taken note of. */
const KEEP_TROUBLES_MS = 90 * DAY
/** The names that senders gave to their events and requests. When one comes again later than this, the key of its case still holds it back for as long as the workflow says. */
const KEEP_EVENT_NAMES_MS = 30 * DAY
/** The numbers of a day for Studio, which shows no older ones. */
const KEEP_STUDIO_DAYS_MS = 400 * DAY
/** What the record held on each day, for the rules of a standard: an audit looks at a year, and comes months after its end. */
const KEEP_PROOF_DAYS_MS = 800 * DAY

/** What people asked about their data, after it was over: California wants to see two years of it (section 7101), and an audit comes months after its end. No name stands in it. */
const KEEP_REQUESTS_MS = 1_100 * DAY
/** A sentence in a letter on which somebody has decided. No letter that is older than 92 days is looked at, so the same one does not come again. */
const KEEP_ASKS_MS = 100 * DAY
/** What was promised: after somebody has said that it is kept, or its day is over and something was done. What nobody has done is looked for longer. */
const dayIn = (at: Date): string => at.toISOString().slice(0, 10)
/** Who writes to an address once more has to know for so long that a mail to it came back. */
const KEEP_CAME_BACK_MS = 180 * DAY
const KEEP_PROMISES_MS = { decided: 100 * DAY, done: 30 * DAY, due: 400 * DAY }
/** What was refused to agents of other platforms: whoever comes again after this is counted anew. */
const KEEP_REFUSALS_MS = 30 * DAY
/** What became of each time of a schedule: one that comes once a year shows the last one. */
const KEEP_SCHEDULE_STARTS_MS = 400 * DAY
/** What the rules found, for the report, and how often a model was right about them: a year of it. */
const KEEP_RULE_FINDS_MS = 400 * DAY
/** What came to the addresses for events. The messages go sooner: after the days that the area says. */
const KEEP_EVENT_ARRIVALS_MS = 30 * DAY
/** Until then, whoever has taken an area out of the settings by mistake puts it back and finds everything as it was. */
export const KEEP_KEYS_OF_CLOSED_DAYS = 30
/** What workflows have kept, after its end. */
const KEEP_KEPT_MS = DAY

/**
 * What a part deletes by itself again and again where it is on. Where it is off, and in an area that the settings do not name any more, it is done here once a day: what was written there
 * goes after its days as well.
 */
export type Cleans = Readonly<Record<string, (area: string) => Promise<unknown>>>

export function cleaning({ settings, store, workbenches, cleans, clock, log }: { settings: Settings; store: Store; workbenches: Pick<StoredWorkbenches, 'cleanUp'>; cleans: Cleans; clock: Clock; log: Log }): Part {
  const stopped = new AbortController()
  let loop = Promise.resolve()

  const clean = async (): Promise<Record<string, number>> => {
    const before = (ms: number) => new Date(clock.now().getTime() - ms)
    const done = await store.asAdministrator(async (tx) => ({ sessions: await deleteOldSignIns(tx, before(KEEP_SESSIONS_MS)), roles: await endOldSettingsRoles(tx, clock, before(KEEP_GROUP_ROLES_DAYS * DAY)), studioDays: await deleteOldStudioDays(tx, before(KEEP_STUDIO_DAYS_MS).toISOString().slice(0, 10)), agentDays: await deleteOldAgentDays(tx, before(KEEP_STUDIO_DAYS_MS).toISOString().slice(0, 10)), proofDays: await deleteOldProofDays(tx, before(KEEP_PROOF_DAYS_MS).toISOString().slice(0, 10)) }), 'cleaning')
    const ended = await store.asAdministrator((tx) => endKeysOfClosed(tx, { before: before(KEEP_KEYS_OF_CLOSED_DAYS * DAY), at: clock.now() }), 'cleaning')
    for (const [area, keys] of ended) log.info('keys_of_closed_area_deleted', { area, keys })
    let troubles = 0
    let eventNames = 0
    let memories = 0
    let kept = 0
    let refusals = 0
    let requests = 0
    let observations = 0
    let folders = 0
    let runFiles = 0
    let modelCalls = 0
    // also of the closed areas: what they keep has an end too, and nobody else looks there any more
    for (const { id } of await store.asAdministrator((tx) => listAreas(tx), 'cleaning')) {
      // the program ends: with hundreds of areas it would wait for the last of them, and the next start cleans all of them again
      if (stopped.signal.aborted) break
      troubles += await store.inArea(id, (tx) => deleteOldTroubles(tx, before(KEEP_TROUBLES_MS)), 'cleaning')
      memories += await store.inArea(id, (tx) => deleteOldMemory(tx, clock.now(), { isNoted: hasFeature(settings, id, 'memory') }), 'cleaning')
      await store.inArea(id, (tx) => deleteOldMemoryDeletions(tx, before(KEEP_TROUBLES_MS)), 'cleaning')
      await store.inArea(id, (tx) => deleteOldMemoryCalls(tx, before(KEEP_CALLS_DAYS * DAY)), 'cleaning')
      // a run that is still going on holds on to what it found when it began
      kept += await store.inArea(id, (tx) => deleteOldKept(tx, before(KEEP_KEPT_MS)), 'cleaning')
      refusals += await store.inArea(id, (tx) => deleteOldRefusals(tx, before(KEEP_REFUSALS_MS)), 'cleaning')
      await store.inArea(id, async (tx) => [await deleteOldScheduleStarts(tx, before(KEEP_SCHEDULE_STARTS_MS)), await deleteOldScheduleCalls(tx, before(KEEP_SCHEDULE_STARTS_MS)), await deleteOldSeries(tx, before(KEEP_SCHEDULE_STARTS_MS))], 'cleaning')
      while ((await store.inArea(id, (tx) => deleteOldEventMessages(tx, { now: clock.now(), most: MOST_KEEP_DAYS }), 'cleaning')) > 0) if (stopped.signal.aborted) break
      await store.inArea(id, (tx) => deleteEndedEventSecrets(tx, clock.now()), 'cleaning')
      await store.inArea(id, (tx) => deleteOldEventArrivals(tx, before(KEEP_EVENT_ARRIVALS_MS)), 'cleaning')
      // a row of runs ends after some minutes without one
      await store.inArea(id, async (tx) => [await deleteOldRounds(tx, before(DAY)), await endCircles(tx), await endManyFromOne(tx)], 'cleaning')
      await store.inArea(id, async (tx) => [await deleteOldRuleFinds(tx, before(KEEP_RULE_FINDS_MS)), await deleteOldRuleMeasures(tx, before(KEEP_RULE_FINDS_MS))], 'cleaning')
      requests += await store.inArea(id, (tx) => deleteOldPersonRequests(tx, before(KEEP_REQUESTS_MS)), 'cleaning')
      requests += await store.inArea(id, (tx) => deleteOldPersonAsks(tx, { decided: before(KEEP_ASKS_MS), gone: before(KEEP_REQUESTS_MS) }), 'cleaning')
      requests += await store.inArea(id, (tx) => deleteOldLetters(tx, { before: before(KEEP_CAME_BACK_MS) }), 'cleaning')
      requests += await store.inArea(id, (tx) => deleteOldPromises(tx, { decided: before(KEEP_PROMISES_MS.decided), done: dayIn(before(KEEP_PROMISES_MS.done)), due: dayIn(before(KEEP_PROMISES_MS.due)) }), 'cleaning')
      requests += await store.inArea(id, (tx) => deleteOldDangerReports(tx, { decided: before(KEEP_ASKS_MS), gone: before(KEEP_REQUESTS_MS) }), 'cleaning')
      requests += await store.inArea(id, (tx) => deleteOldSaidNo(tx, before(KEEP_REQUESTS_MS)), 'cleaning')
      eventNames += await store.inArea(id, async (tx) => (await deleteOldTriggerEvents(tx, before(KEEP_EVENT_NAMES_MS))) + (await deleteOldHeardEvents(tx, before(KEEP_EVENT_NAMES_MS))), 'cleaning')
      for (const [part, clean] of Object.entries(cleans)) await clean(id).catch((err: unknown) => void (stopped.signal.aborted || log.warn('part_not_cleaned', { area: id, part, ...errorWords(err) })))
      observations += await deleteOldObservations({ store, clock }, id)
      folders += await workbenches.cleanUp(id)
      // in an area with the part `runs` this is done every few minutes (run-files-part.ts). Here for those that have switched it off
      runFiles += await store.inArea(id, (tx) => deleteOldRunFiles(tx, clock.now()), 'cleaning')
      // a page at a time: after an update there can be the calls of years
      for (let gone = -1; gone !== 0 && !stopped.signal.aborted; modelCalls += gone) gone = await store.inArea(id, (tx) => deleteOldModelCalls(tx, before(MODEL_CALLS_DAYS * DAY)), 'cleaning')
    }
    return { ...done, troubles, eventNames, memories, kept, refusals, requests, observations, folders, runFiles, modelCalls }
  }

  const run = async (): Promise<void> => {
    const { signal } = stopped
    while (!signal.aborted) {
      let wait = DAY
      try {
        log.info('cleaned', await clean())
      } catch (err) {
        wait = AGAIN_MS
        log.error('cleaning_failed', errorWords(err))
      }
      await pause(clock, wait, signal).catch(() => {})
    }
  }

  return {
    name: 'cleaning',
    start: async () => {
      loop = run()
    },
    stop: async () => {
      stopped.abort()
      await loop
    },
  }
}
