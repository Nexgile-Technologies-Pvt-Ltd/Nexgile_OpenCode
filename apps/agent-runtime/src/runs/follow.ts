/**
 * Tells whoever follows a run, or the runs of an area, what happens there (OPN-2): each event of the record once, in its order, as `told.ts` shows
 * it to them. Nothing is kept for anybody: there is only the number of the last event, and what comes after it is read when they are ready for it.
 */
import { pause } from '@nexgile/agent-runtime/clock'
import type { PageEvent } from '@nexgile/agent-runtime/record'
import { saidBy } from '@nexgile/agent-runtime/programs'
import { FINAL_RUN_STATES, getNewsState, isDown, listRunNews, type News, type NewsFilter, type NewsState, openAccessKeys, rolesInAreas, type RunState } from '@nexgile/agent-runtime/store'
import type { z } from 'zod'
import type { Caller, KeyCaller, PersonCaller } from '../http/caller.ts'
import type { StreamEvent, StreamOut } from '../http/event-streams.ts'
import { errorWords } from '../log.ts'
import type { Runtime } from '../runtime.ts'
import { rolesOf, runsOf } from './may-see.ts'
import { EVENTS_PAGE, type Told, toldOf } from './told.ts'
import { nextOfRun } from './work-of.ts'

/** What is read at once for somebody who follows. */
const PAGE = { limit: 200, size: { ofOne: EVENTS_PAGE.ofOne, ofAll: 1_000_000 } }
const NEWS_PAGE = 200
/** After this time it is asked again whether the caller still has their role. */
const TRUSTED_MS = 15_000
const AGAIN_MS = 2_000

export const isOver = (state: RunState): boolean => (FINAL_RUN_STATES as readonly RunState[]).includes(state)

type Follower = PersonCaller | KeyCaller
/** `more`: there may be more at once. `wait`: until there is something new. */
type Step = 'more' | 'wait' | 'end'

/** Calls `step` until there is nothing more, and again when there may be something new. `of`: in this run, from now on. */
function follow(runtime: Runtime, { area, run }: { area: string; run: string | null }, out: StreamOut, step: (of: (run: string) => void) => Promise<Step>): { close(): void } {
  const { programs: { news, closing }, clock, log } = runtime
  const closed = new AbortController()
  let isAtIt = false
  let isMore = false
  let isAway = false
  const goOn = async (): Promise<void> => {
    isMore = true
    if (isAtIt) return
    isAtIt = true
    while (isMore && !closed.signal.aborted) {
      isMore = false
      try {
        const next = await step(follower.of)
        isAway = false
        if (next === 'end') out.end()
        isMore ||= next === 'more'
      } catch (error) {
        // whoever is told nothing for ever would think that nothing happens: they come again, and somebody finds this line
        if (!isDown(error)) {
          log.error('stream_failed', { area, run: run ?? undefined, ...errorWords(error) })
          return out.end()
        }
        // the database is away: whoever follows stays, and hears everything afterwards
        if (!isAway) log.warn('stream_waits', errorWords(error))
        isAway = true
        await pause(clock, AGAIN_MS, closed.signal).catch(() => {})
        isMore = true
      }
    }
    isAtIt = false
  }
  const follower = news.follow(area, run, () => void goOn())
  const end = (): void => out.end()
  closing.addEventListener('abort', end)
  if (closing.aborted) end()
  void goOn()
  return {
    close() {
      closed.abort()
      follower.close()
      closing.removeEventListener('abort', end)
    },
  }
}

/** The caller as they are now: a role that ends does not outlive the answer. Null: they may see nothing here any more. */
function callerNow({ store, clock, programs: { reads } }: Runtime, area: string, caller: Follower): () => Promise<Follower | null> {
  let known: { caller: Follower | null; at: number } = { caller, at: clock.now().getTime() }
  return async () => {
    const now = clock.now()
    if (now.getTime() - known.at < TRUSTED_MS) return known.caller
    known = {
      at: now.getTime(),
      caller: await reads.read(JSON.stringify(['roles', caller.kind, caller.id]), 'new', () => store.asAdministrator(async (tx): Promise<Follower | null> => {
        if (caller.kind === 'access_key') return (await openAccessKeys(tx, [caller.id], now)).length > 0 ? caller : null
        const areas = new Map<string, Set<string>>()
        for (const { area: one, role } of await rolesInAreas(tx, caller.id, now)) areas.set(one, (areas.get(one) ?? new Set()).add(role))
        return { ...caller, areas }
      }, 'streams.roles')),
    }
    return known.caller && rolesOf(known.caller, area).size > 0 ? known.caller : null
  }
}

/** On what it depends what a caller sees of an area. */
const eyesOf = (caller: Caller, area: string): unknown[] => [caller.kind, 'id' in caller ? caller.id : null, [...rolesOf(caller, area)].sort()]

type EventData = { at: string } & Record<string, unknown>
type ToldEvent = z.input<typeof Told>['events'][number]
/** What a program looks at first stands in front: `{"for":"approval","role":"finance-lead","run":…}`. Behind it stands the event as a page of events has it. */
async function told(runtime: Runtime, { area, run, firstRun, goesOn }: { area: string; run: string } & Pick<News, 'firstRun' | 'goesOn'>, kept: readonly PageEvent[], caller: Caller): Promise<Array<{ number: number; type: string; data: EventData }>> {
  const { events, people, keys } = await toldOf(runtime, { area, runId: run }, kept, caller)
  return kept.map(({ number, event }, index) => {
    const { name, says } = saidBy(event, { goesOn })
    const own: ToldEvent = events[index]!
    return { number, type: name, data: { ...says, run, ...(firstRun !== null && { firstRun }), ...own, people: namedIn(own, people), keys: namedIn(own, keys) } }
  })
}
/** Of the names on a page of events, those of this one. */
function namedIn(event: ToldEvent, names: Record<string, string>): Record<string, string> {
  const all = Object.entries(names)
  if (all.length === 0) return names
  const text = JSON.stringify(event)
  return Object.fromEntries(all.filter(([id]) => text.includes(JSON.stringify(id).slice(1, -1))))
}

/** One run, from the event after `after` to its end. A program follows its work, also when a new run goes on with it. Null: there is no such run for this caller. */
export async function followRun(runtime: Runtime, { area, run, after }: { area: string; run: string; after: number }, caller: Follower, out: StreamOut): Promise<{ close(): void } | null> {
  if ((await nextOfRun(runtime, { area, run, after, ...PAGE, limit: 1 }, caller)) === null) return null
  const now = callerNow(runtime, area, caller)
  let last = after
  let isAt = run
  let lane: 'old' | 'new' = 'old'
  return follow(runtime, { area, run }, out, async (of) => {
    const reader = await now()
    if (!reader) return 'end'
    const next = await runtime.programs.reads.read(JSON.stringify(['run', area, run, last, ...eyesOf(reader, area)]), lane, async () => {
      const page = await nextOfRun(runtime, { area, run, after: last, ...PAGE }, reader)
      if (!page) return null
      const { run: at, before, goesOn, events, isCut } = page
      const all = await told(runtime, { area, run: at.id, firstRun: at.repeats?.origin.runId ?? null, goesOn }, events, reader)
      return { at: at.id, state: at.state, isCut, events: all.map(({ number, type, data }) => ({ id: before + number, type, data: { ...data, number: before + number } })) }
    })
    if (!next) return 'end'
    await out.write(next.events)
    last = next.events.at(-1)?.id ?? last
    const isOther = next.at !== isAt
    if (isOther) of((isAt = next.at))
    if (next.isCut) return 'more'
    lane = 'new'
    if (isOver(next.state)) return 'end'
    // what the other run has said before this line listened to it
    return isOther ? 'more' : 'wait'
  })
}

export interface AreaFollow {
  area: string
  filter: NewsFilter
  /** Only these names of events. */
  names: ReadonlySet<string> | null
}

/** The place after an event of an area, as it goes to the program and comes back: `<series>.<position>`. */
export const placeOf = ({ series }: Pick<NewsState, 'series'>, position: number): string => `${series}.${position}`

/** Where to go on. `gone`: something between this place and now is not there any more, so nobody could say what was missed. Null: the area notes nothing. */
export async function startIn({ store }: Runtime, area: string, place: string | null): Promise<{ state: NewsState; after: number } | 'gone' | null> {
  const state = await store.inArea(area, getNewsState, 'events.state')
  if (!state) return null
  if (place === null) return { state, after: state.last }
  const at = place.lastIndexOf('.')
  const after = Number(place.slice(at + 1))
  return place.slice(0, at) === state.series && after >= state.keptFrom - 1 && after <= state.last ? { state, after } : 'gone'
}

/** The next events of an area that fit, and how far this went: also over those that do not fit. */
export async function nextInArea(runtime: Runtime, { area, filter, names }: AreaFollow, { state, after }: { state: NewsState; after: number }, caller: Caller): Promise<{ events: Array<{ place: string; type: string; data: EventData }>; end: number }> {
  const { news, end } = await runtime.store.inArea(area, (tx) => listRunNews(tx, { after, limit: NEWS_PAGE, filter: { ...filter, ...runsOf(caller, area) } }), 'events.next')
  const all = new Map<number, { place: string; type: string; data: EventData }>()
  for (const [run, ofRun] of Map.groupBy(news, ({ runId }) => runId)) {
    const byNumber = new Map<number, News>(ofRun.map((one) => [one.number, one]))
    // the numbers of a run follow each other in the area as they do in the run
    const kept: PageEvent[] = []
    const last = ofRun.at(-1)!.number
    for (let before = ofRun[0]!.number - 1; before < last; before = kept.at(-1)!.number) {
      const { events } = await runtime.record.page({ areaId: area, runId: run, after: before, limit: last - before, size: PAGE.size })
      if (events.length === 0) break
      kept.push(...events)
    }
    const { firstRun, goesOn } = ofRun[0]!
    for (const { number, type, data } of await told(runtime, { area, run, firstRun, goesOn }, kept, caller)) {
      const { position, package: pack, workflow } = byNumber.get(number)!
      if (names === null || names.has(type)) all.set(position, { place: placeOf(state, position), type, data: { ...data, package: pack, workflow } })
    }
  }
  return { events: [...all].sort(([a], [b]) => a - b).map(([, event]) => event), end }
}

/** All runs of an area that fit, from a place on, for as long as the answer is open. */
export function followArea(runtime: Runtime, what: AreaFollow, from: { state: NewsState; after: number }, caller: Follower, out: StreamOut): { close(): void } {
  const now = callerNow(runtime, what.area, caller)
  const { state } = from
  let last = from.after
  let lane: 'old' | 'new' = last === state.last ? 'new' : 'old'
  // at once, so that whoever is cut off before the first event has a place too
  out.at(placeOf(state, last))
  out.send([{ id: placeOf(state, last), type: 'alive', data: {} } satisfies StreamEvent])
  return follow(runtime, { area: what.area, run: null }, out, async () => {
    const reader = await now()
    if (!reader) return 'end'
    const key = JSON.stringify(['area', what.area, what.filter, what.names && [...what.names].sort(), last, ...eyesOf(reader, what.area)])
    const { events, end } = await runtime.programs.reads.read(key, lane, () => nextInArea(runtime, what, { state, after: last }, reader))
    await out.write(events.map(({ place, type, data }) => ({ id: place, type, data })))
    // the numbers have no gaps
    const isAll = end - last < NEWS_PAGE
    last = end
    out.at(placeOf(state, last))
    if (!isAll) return 'more'
    lane = 'new'
    return 'wait'
  })
}
