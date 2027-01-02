/**
 * Programs with a model of their own that ask before and after (GRD-6, #2184): the named policies of the areas in all their versions, the limits of a key, the
 * money for questions to a model, and what is deleted when its time is over. docs/agents/checks-for-programs.md is the page.
 */
import { pause } from '@nexgile/agent-runtime/clock'
import type { ContentPolicy, MeaningFinder, OutsideCheck, TopicsInSearch } from '@nexgile/agent-runtime/content-checks'
import type { Clock, ModelClient } from '@nexgile/agent-runtime/contracts'
import { type GuardAsker, GuardDesk, type GuardSpending, GUARDS, type NamedPolicy, PolicyVersions, USD_PER_DAY } from '@nexgile/agent-runtime/guard'
import { dayAfter, dayOf } from '@nexgile/agent-runtime/ledger'
import { compare, sum } from '@nexgile/agent-runtime/models'
import type { StoredStops } from '@nexgile/agent-runtime/stops'
import { endGuardCalls, endGuardDays, endGuardMaps, listAreas, type Store, sumGuardCosts } from '@nexgile/agent-runtime/store'
import { JUDGE_ROLE } from '@nexgile/agent-spec/judges'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { DoorLimit } from './door-limit.ts'
import { hasFeature } from './features.ts'
import { HttpError } from './http/errors.ts'
import { errorWords, type Log } from './log.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'
import { topicsThere } from './studio-topics.ts'

const LOOK_EVERY_MS = 60_000
/** A row of a call goes after this time. The sums of its day stay for longer, for the page that compares months. */
export const GUARD_CALL_DAYS = 30
export const GUARD_SUM_DAYS = 400
/** The most for a key in a minute, when neither the key nor a policy says less: a hundred in a second. */
export const GUARD_REQUESTS_PER_MINUTE = 6_000

export interface GuardBase {
  settings: Pick<Settings, 'areas' | 'encryptionKeys'>
  areaSettings: AreaSettingsNow
  store: Store
  clock: Clock
  stops: Pick<StoredStops, 'covering'>
  models: Pick<ModelClient, 'call'>
  /** The check for subjects with this client of models, and the servers of the company. */
  outsideWith(models: Pick<ModelClient, 'call'>): readonly OutsideCheck[]
  meanings: MeaningFinder
  byMeaning: Pick<TopicsInSearch, 'has' | 'judge'>
  labelsOf(areaId: string): Promise<readonly string[]>
  log: Log
}

export interface GuardInProgram {
  desk: GuardDesk
  /** All versions of the policies of an area. */
  policies(areaId: string): Promise<PolicyVersions>
  /** Counts one call of this program or person, and throws the answer 429 when there were too many in this minute. */
  count(asker: GuardAsker, perMinute: number | null): void
  /** The same for each policy that has a limit of its own. */
  countWith(asker: GuardAsker, policies: readonly NamedPolicy[]): void
}

export function createGuard({ settings, areaSettings, store, clock, stops, models, outsideWith, meanings, byMeaning, labelsOf, log }: GuardBase, { lookEveryMs = LOOK_EVERY_MS }: { lookEveryMs?: number } = {}): { guard: GuardInProgram; part: Part } {
  const zones = new Map(settings.areas.map(({ id, timeZone }) => [id, timeZone]))
  const timeZoneOf = (area: string): string => zones.get(area) ?? 'UTC'
  const isOn = (area: string): boolean => hasFeature(settings, area, 'organization_rules')

  const known = new Map<string, { versions: PolicyVersions; reading: Promise<void> }>()
  const policies = async (area: string): Promise<PolicyVersions> => {
    const one = known.get(area) ?? { versions: new PolicyVersions(), reading: Promise.resolve() }
    known.set(area, one)
    if (one.versions.last < newestOf(areaSettings, area)) {
      // one after the other: two that read at once would count a change twice
      one.reading = one.reading.catch(() => {}).then(async () => {
        while (one.versions.last < newestOf(areaSettings, area)) {
          const { rows, last } = await areaSettings.changesAfter(area, `${GUARDS}.`, one.versions.last)
          if (last === null) break
          one.versions.add(rows)
          one.versions.last = last
        }
      })
      await one.reading
    }
    return one.versions
  }

  /** The models of the area, for one call of a program: what they cost is added up, and with the money of the day spent nobody asks them. */
  const paid = (spending: GuardSpending): Pick<ModelClient, 'call'> => ({
    async call(request, signal) {
      const day = dayOf(clock.now(), timeZoneOf(spending.areaId))
      for (const { name, policy } of spending.policies) {
        const before = await store.inArea(spending.areaId, (tx) => sumGuardCosts(tx, { day, policy: name }), 'guard.costs')
        if (compare(sum([before, ...spending.costs]), policy.usdPerDay ?? USD_PER_DAY) < 0) continue
        spending.isOver = true
        throw new Error(`The money of this day for questions to a model with the policy "${name}" is spent.`)
      }
      const answer = await models.call(request, signal)
      if (answer.costUsd) spending.costs.push(answer.costUsd)
      return answer
    },
  })

  const desk = new GuardDesk({
    store, keys: settings.encryptionKeys, clock, timeZoneOf, meanings,
    policyOf: (area) => areaSettings.of(area, 'content'),
    outsideOf: (spending) => outsideWith(paid(spending)),
    topicsOf: (spending, policy: ContentPolicy, outside) =>
      topicsThere({ areaId: spending.areaId, policy, content: { meanings, outside }, hasJudge: Object.hasOwn(areaSettings.of(spending.areaId, 'models'), JUDGE_ROLE), byMeaning, labels: () => labelsOf(spending.areaId), models: paid(spending), onCost: () => {} }),
    isStopped: async (areaId) => (await stops.covering({ areaId })) !== null,
    sumOf: sum,
  })

  const limit = new DoorLimit(clock)
  const take = ({ areaId, by }: GuardAsker, policy: string, most: number): void => {
    const full = limit.take(JSON.stringify([areaId, by.kind, by.id, policy]), most)
    if (!full) return
    if (full.first) log.warn('guard_too_many_requests', { area: areaId, by: by.kind, id: by.id, ...(policy !== '' && { policy }), mostInAMinute: most })
    const words = policy === '' ? '' : ` with the policy "${policy}"`
    throw new HttpError('too_many', `You have asked ${most} times in this minute${words}, and that is the most${words === '' ? ' for you' : ''}. Ask again in ${full.seconds} ${full.seconds === 1 ? 'second' : 'seconds'}.`, { headers: { 'retry-after': String(full.seconds) }, reason: 'limit' })
  }
  const count: GuardInProgram['count'] = (asker, perMinute) => take(asker, '', Math.min(perMinute ?? GUARD_REQUESTS_PER_MINUTE, GUARD_REQUESTS_PER_MINUTE))
  const countWith: GuardInProgram['countWith'] = (asker, named) => {
    for (const { name, policy } of named) if (policy.perMinute !== undefined) take(asker, name, policy.perMinute)
  }

  const stopped = new AbortController()
  let loop = Promise.resolve()
  const clean = async (area: string, timeZone: string): Promise<void> => {
    const at = clock.now()
    const untilNone = async (what: string, some: () => Promise<number>, most: number): Promise<void> => {
      let gone = 0
      for (let now = most; now === most && !stopped.signal.aborted; gone += now) now = await some()
      if (gone > 0) log.info('guard_cleaned', { area, what, gone })
    }
    await untilNone('maps', () => store.inArea(area, (tx) => endGuardMaps(tx, at, 1_000), 'guard.maps_end'), 1_000)
    const before = new Date(at.getTime() - GUARD_CALL_DAYS * 86_400_000)
    await untilNone('calls', () => store.inArea(area, (tx) => endGuardCalls(tx, before, 5_000), 'guard.calls_end'), 5_000)
    await store.inArea(area, (tx) => endGuardDays(tx, dayAfter(dayOf(at, timeZone), -GUARD_SUM_DAYS)), 'guard.days_end')
  }
  const run = async (): Promise<void> => {
    while (!stopped.signal.aborted) {
      // also in an area that had the part once, and in a closed one: what stays there has an end too
      const areas = await store.asAdministrator((tx) => listAreas(tx), 'guard.areas').catch((err: unknown) => {
        if (!stopped.signal.aborted) log.warn('guard_not_cleaned', errorWords(err))
        return []
      })
      for (const { id, timeZone } of areas) if (!stopped.signal.aborted) await clean(id, timeZone).catch((err: unknown) => void (stopped.signal.aborted || log.warn('guard_not_cleaned', { area: id, ...errorWords(err) })))
      await pause(clock, lookEveryMs, stopped.signal).catch(() => {})
    }
  }
  return {
    guard: { desk, policies, count, countWith },
    part: {
      name: 'guard',
      async start() {
        for (const { id } of settings.areas) if (isOn(id)) await policies(id).catch((err: unknown) => log.warn('guard_policies_not_read', { area: id, ...errorWords(err) }))
        loop = run()
      },
      async stop() {
        stopped.abort()
        await loop
      },
    },
  }
}

/** The number of the newest change of a policy that this copy of the program has seen. */
const newestOf = (areaSettings: AreaSettingsNow, area: string): number => {
  let newest = 0
  for (const [name, { row }] of areaSettings.stored(area)) if (name.startsWith(`${GUARDS}.`)) newest = Math.max(newest, row.number)
  return newest
}
