/**
 * Numbers that somebody watches (USE-6, PRV-6), by chance: days go by with good and bad values, sources are away, the service is away, people lose a right and get it back, leave and come back, numbers get
 * another formula or are stopped, and whoever watches changes a limit, pauses, goes on and looks now, also while a source is asked. What has to come of it is written here a second time, out of the guide
 * (docs/cloud/company-map-watched-numbers.md), and after each step everything that somebody sees or hears is held against it: each look, its value, when the next one comes, and each message.
 *
 * `WATCHES_SEED` walks one of them again, `WATCHES_STEPS` makes it longer.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { NumberWatch, NumberWatchLook, NumberWatchRule, NumberWatchWhen } from '@nexgile/platform-client'
import { SqlFailure } from '@nexgile/agent-runtime/connectors/sql/alone'
import { addMember, type Person } from '../../../../test/helpers/two-orgs.ts'
import type { DataEnv } from '../../../data-connections/env.ts'
import { LOOK_JOB, lookAtNumber, numbersDue } from '../clock.ts'
import { DAY, HOUR, START, type WatchedWorld, watchedWorld } from './watched-world.ts'

const SEED = Number(process.env.WATCHES_SEED ?? 20270102)
const STEPS = Number(process.env.WATCHES_STEPS ?? 40)
const MINUTE = 60_000
/** A source that is away is asked again after so many minutes. */
const AGAIN = [5, 10, 20, 40, 60]

let m: WatchedWorld
beforeAll(async () => {
  m = await watchedWorld()
  await m.write('number/deliveries', { title: 'Deliveries', object: 'delivery', formula: 'count()', day: 'done_on' })
  await m.approve('number/deliveries')
}, 180_000)
afterAll(() => m?.close(), 60_000)

/** The same numbers for the same seed, on every machine. */
function chance(seed: number) {
  let state = seed >>> 0
  const next = (): number => { state = (state + 0x6d2b79f5) >>> 0; let n = state; n = Math.imul(n ^ (n >>> 15), n | 1); n ^= n + Math.imul(n ^ (n >>> 7), n | 61); return ((n ^ (n >>> 14)) >>> 0) / 4294967296 }
  const one = <T>(of: readonly T[]): T => of[Math.floor(next() * of.length)]!
  return { next, one, is: (often: number): boolean => next() < often, some: <T>(of: readonly T[], most: number): T[] => [...new Set(Array.from({ length: Math.floor(next() * (most + 1)) }, () => one(of)))] }
}

// ── time ─────────────────────────────────────────────────────────────────────

const clocks = new Map<string, Intl.DateTimeFormat>()
/** What a clock on the wall says there. */
function wall(at: number, timeZone: string): { day: string; time: string; weekDay: number } {
  if (!clocks.has(timeZone)) clocks.set(timeZone, new Intl.DateTimeFormat('en-CA', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }))
  const parts = Object.fromEntries(clocks.get(timeZone)!.formatToParts(at).map(({ type, value }) => [type, value]))
  const day = `${parts.year}-${parts.month}-${parts.day}`
  return { day, time: `${parts.hour}:${parts.minute}`, weekDay: new Date(`${day}T00:00:00Z`).getUTCDay() || 7 }
}
const moved = (day: string, by: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + by * DAY).toISOString().slice(0, 10)

type When = Pick<Watch, 'when' | 'time' | 'timeZone'>
/** The first time after this one at which it is looked: one quarter of an hour after the other. */
function nextTime({ when, time, timeZone }: When, after: number): number {
  for (let at = (Math.floor(after / (15 * MINUTE)) + 1) * 15 * MINUTE; ; at += 15 * MINUTE) {
    const now = wall(at, timeZone)
    if ('each' in when ? now.time.slice(3) === time.slice(3) : now.time === time && ('days' in when ? when.days.includes(now.weekDay as never) : Number(now.day.slice(8)) === when.monthDay)) return at
  }
}

// ── values ───────────────────────────────────────────────────────────────────

interface Sum { all: number; onTime: number }
const NUMBERS = {
  'on-time': { value: ({ all, onTime }: Sum, isOther: boolean) => (all === 0 ? null : (100 * (isOther ? all - onTime : onTime)) / all), limits: ['50', '75', '90', '95'], one: '100 * count(state == "on time") / count()', other: '100 * count(state == "late") / count()' },
  pieces: { value: ({ all }: Sum, isOther: boolean) => all * (isOther ? 2 : 1), limits: ['5', '20', '60'], one: 'sum(pieces)', other: 'sum(pieces) * 2' },
  deliveries: { value: ({ all, onTime }: Sum, isOther: boolean) => (isOther ? all - onTime : all), limits: ['1', '10', '50'], one: 'count()', other: 'count(state == "late")' },
} as const
type NumberId = keyof typeof NUMBERS
const IDS = Object.keys(NUMBERS) as NumberId[]

// ── what is known here ───────────────────────────────────────────────────────

interface Look { due: number; state: NumberWatchLook['state']; value: string | null; before: string | null; rows: number | null; from: string | null; to: string | null; tries: number; next: number; held: number; ended: number | null }
interface Watch {
  id: string; maker: string; number: NumberId; days: number | null; rule: NumberWatchRule; leastRows: number | null; twice: boolean; quietDays: number; when: NumberWatchWhen; time: string; timeZone: string
  me: boolean; people: string[]; /** It tells the channel too. */ room: boolean
  /** What the number meant when somebody looked at the limit. */
  meant: string
  paused: NumberWatch['paused']; next: number | null
  looks: Look[]
  inARow: number; isTold: boolean; last: string | null; toldDue: number | null; toldAt: number | null
  /** Since when nobody has an answer: from the last one on, or since somebody changed it or let it go on. */
  blindSince: number; blindTold: boolean
  ruleAt: number | null
}
interface Said { type: 'told' | 'stopped'; who: string; watch: string; value?: string | null; isStill?: boolean; isOpen?: boolean; to?: string | null; why?: string }

test(`watches by chance, ${STEPS} steps (seed ${SEED})`, async () => {
  const by = chance(SEED)
  const log: string[] = []
  const makers: Record<string, Person> = { editor: m.editor, admin: m.admin }
  for (const name of ['anna', 'ben']) { makers[name] = await m.x.w.signIn(`${name}@watches.test`); await addMember(m.x.w, m.x.A, makers[name], 'editor') }
  const keeper = await m.x.w.signIn('keeper@watches.test')
  await addMember(m.x.w, m.x.A, keeper, 'editor')
  const people: Record<string, Person> = { ...makers, viewer: m.viewer }
  const nameOf = new Map(Object.entries(people).map(([name, { userId }]) => [userId, name]))
  const idOf = (name: string): string => people[name]!.userId

  const days = new Map<string, Sum>()
  const world = { isIn: new Set(Object.keys(people)), isViewer: new Set(['viewer']), closedFor: new Set<string>(), isOwnRows: false, other: new Map<NumberId, boolean>(IDS.map((id) => [id, false])), isStopped: new Set<NumberId>() }
  const room = { id: Bun.randomUUIDv7(), isPrivate: false, heard: [] as string[] }
  for (const key of ['cloud.chat_programs', 'cloud.start_outside']) await m.flag(key, true)
  // a chat program without a sign-in: what is to be said stands there and is not sent
  const program = Bun.randomUUIDv7()
  await m.sql`insert into cowork_chat_programs (id, org_id, kind, outside_id, name, paused_at, created_at, updated_at) values (${program}, ${m.x.A}, 'slack', 'T1', 'Made-up chat', now(), now(), now())`
  await m.sql`insert into cowork_chat_rooms (id, org_id, program_id, outside_id, name, created_at, updated_at) values (${room.id}, ${m.x.A}, ${program}, 'numbers', 'numbers', now(), now())`
  const watches: Watch[] = []
  const said: Said[] = []
  const audits = { told: 0, stopped: 0 }
  let now = Date.parse(START)

  // ── the rules ──────────────────────────────────────────────────────────────

  /** The right to ask, and that the source is open for them. */
  const mayAskAny = (name: string): boolean => world.isIn.has(name) && !world.isViewer.has(name)
  const mayAsk = (name: string, number: NumberId): boolean => mayAskAny(name) && !world.closedFor.has(name) && !world.isStopped.has(number)
  const meaning = (number: NumberId): string => (world.other.get(number) ? 'other' : 'one')
  const hasOthers = ({ people, room: isToRoom }: Pick<Watch, 'people' | 'room'>): boolean => people.length > 0 || isToRoom
  /** A channel that is private is there for nobody but an admin. */
  const seesRoom = (name: string): boolean => !room.isPrivate || name === 'admin'
  const sumOf = (from: string | null, to: string | null): Sum => {
    const all = { all: 0, onTime: 0 }
    if (!world.isOwnRows) for (const [day, one] of days) if (from === null || (day >= from && day <= to!)) { all.all += one.all; all.onTime += one.onTime }
    return all
  }
  const isBad = ({ rule }: Watch, value: string | null, before: string | null): boolean => {
    if (rule.is === 'no_value') return value === null
    if (value === null) return false
    if (rule.is === 'under') return Number(value) < Number(rule.limit)
    if (rule.is === 'over') return Number(value) > Number(rule.limit)
    if (before === null) return false
    if (Number(before) === 0) return Number(value) !== 0
    return Math.abs(Number(value) - Number(before)) * 100 - Math.abs(Number(before)) * rule.percent > 1e-9
  }
  const stop = (watch: Watch, look: Look, why: NonNullable<Watch['paused']>): void => {
    Object.assign(look, { state: 'failed', ended: now })
    Object.assign(watch, { paused: why, next: null })
    audits.stopped += 1
    said.push({ type: 'stopped', who: watch.maker, watch: watch.id, why })
  }
  const blind = (watch: Watch, after: number): void => {
    if (watch.blindTold || now - watch.blindSince < after) return
    watch.blindTold = true
    said.push({ type: 'stopped', who: watch.maker, watch: watch.id, why: 'no_answer' })
  }
  /** One look at it, as the guide says it. */
  function looks(watch: Watch, look: Look, isAway: boolean): void {
    look.tries += 1
    const over = watch.days === null ? null : moved(wall(look.due, watch.timeZone).day, 'each' in watch.when ? 0 : -1)
    look.to = over
    look.from = over && moved(over, 1 - watch.days!)
    if (!mayAskAny(watch.maker)) return stop(watch, look, 'no_right')
    if (world.isStopped.has(watch.number)) return stop(watch, look, 'not_there')
    if (world.closedFor.has(watch.maker)) return stop(watch, look, 'no_right')
    if (meaning(watch.number) !== watch.meant) return stop(watch, look, 'meaning')
    if (world.isOwnRows && hasOthers(watch)) return stop(watch, look, 'own_rows')
    if (isAway) {
      const next = now + AGAIN[Math.min(look.tries, AGAIN.length) - 1]! * MINUTE
      if (next <= Math.min(look.due + 12 * HOUR, watch.next ?? Infinity)) { look.next = next; look.held = 0; return }
      Object.assign(look, { state: 'left_out', ended: now })
      return blind(watch, 'each' in watch.when ? DAY : 0)
    }
    const sum = sumOf(look.from, look.to)
    const value = NUMBERS[watch.number].value(sum, world.other.get(watch.number)!)
    // a value has at most four digits behind the point, and what stands there is what counts
    Object.assign(look, { value: value === null ? null : String(Math.round(value * 1e4) / 1e4), before: watch.last, rows: watch.leastRows === null ? null : sum.all, ended: now })
    if (look.rows !== null && look.rows < watch.leastRows!) {
      look.state = 'few'
      // in the first three hours after its newest day a table has nothing missing yet
      const newest = [...days].flatMap(([day, { all }]) => (all > 0 ? [day] : [])).sort().at(-1)
      const isEnded = look.rows === 0 && look.to !== null && (world.isOwnRows || newest === undefined || (newest < look.to && now - Date.parse(`${moved(newest, 1)}T00:00:00Z`) > 3 * HOUR))
      if (isEnded) return blind(watch, 7 * DAY)
      Object.assign(watch, { blindSince: now, blindTold: false })
      return
    }
    Object.assign(watch, { blindSince: now, blindTold: false })
    const isSo = isBad(watch, look.value, watch.last)
    watch.last = look.value ?? watch.last
    watch.inARow = isSo ? watch.inARow + 1 : 0
    if (!isSo) { watch.isTold = false; look.state = 'fine'; return }
    // the clocks change twice a year, so a day may be a little shorter
    if (watch.toldDue !== null && look.due < watch.toldDue + watch.quietDays * DAY - ('each' in watch.when ? 0 : 2 * HOUR)) { look.state = 'quiet'; return }
    if (watch.twice && watch.inARow < 2) { look.state = 'first'; return }
    look.state = 'told'
    audits.told += 1
    for (const who of new Set([...(watch.me ? [watch.maker] : []), ...watch.people])) {
      if (!world.isIn.has(who)) continue
      const isOpen = mayAsk(who, watch.number)
      said.push({ type: 'told', who, watch: watch.id, isOpen, isStill: watch.isTold, value: isOpen ? look.value : null, to: isOpen ? look.to : null })
    }
    if (watch.room && seesRoom(watch.maker)) room.heard.push(watch.id)
    Object.assign(watch, { isTold: true, toldDue: look.due, toldAt: now })
  }
  /** What is due is written down, and comes back. */
  function due(): Array<{ watch: Watch; look: Look }> {
    for (const watch of watches) {
      if (watch.next === null || watch.next > now) continue
      const look: Look = { due: watch.next, state: 'waiting', value: null, before: null, rows: null, from: null, to: null, tries: 0, next: now, held: 0, ended: null }
      watch.looks.unshift(look)
      if (now - look.due <= 12 * HOUR) { watch.next = nextTime(watch, now); continue }
      // the service was away: the last one that is not so old is made
      Object.assign(look, { state: 'left_out', ended: now })
      let next = nextTime(watch, now - 12 * HOUR)
      for (let after = nextTime(watch, next); after <= now; after = nextTime(watch, next)) next = after
      watch.next = next
    }
    return watches.flatMap((watch) => watch.looks.filter(({ state, next, held }) => state === 'waiting' && next <= now && held <= now).map((look) => ({ watch, look })))
  }

  // ── what the service does ──────────────────────────────────────────────────

  const away = (): DataEnv => m.away(() => new SqlFailure('not_sent', 'not_reachable', 'The database did not answer.', false))
  /** As when it has just begun: it remembers nothing of up to when a table goes. */
  const fresh = (env: DataEnv): DataEnv => ({ ...env })
  const takeJobs = async (): Promise<string[]> => ((await m.sql`update jobs set status = 'done', finished_at = now() where kind = ${LOOK_JOB} and status = 'queued' returning payload ->> 'lookId' as id`) as unknown as Array<{ id: string }>).map(({ id }) => id)
  const dueOf = async (id: string): Promise<{ watch: string; due: number }> => { const [row] = (await m.sql`select watch_id as watch, due_at as due from company_map_number_looks where id = ${id}`) as unknown as Array<{ watch: string; due: Date }>; return { watch: row!.watch, due: +row!.due } }

  /** One minute of its clock. `meanwhile`: done while the source is asked for one of them. */
  async function minute(isAway: boolean, meanwhile?: (() => Promise<void>) | 'dies'): Promise<void> {
    const env = fresh(isAway ? away() : m.x.env)
    if (by.is(0.3)) await Promise.all([numbersDue(env), numbersDue(fresh(env))])
    else await numbersDue(env)
    due()
    // after a break the last time that is not so old comes right behind the one that was left out
    await numbersDue(env)
    const jobs = await takeJobs()
    const wanted = due()
    const isDouble = by.is(0.3)
    let first = meanwhile ? jobs[0] : undefined
    for (const id of jobs) {
      if (id === first) continue
      const states = await Promise.all((isDouble ? [1, 2] : [1]).map(() => lookAtNumber(fresh(env), m.x.A, id, new AbortController().signal)))
      const at = await dueOf(id)
      const one = wanted.find(({ watch, look }) => watch.id === at.watch && look.due === at.due)
      if (one && one.look.state === 'waiting' && now - one.look.due > 12 * HOUR + 5 * MINUTE) Object.assign(one.look, { state: 'left_out', ended: now })
      else if (one) looks(one.watch, one.look, isAway)
      else if (states.some((state) => state !== 'nothing')) throw new Error(`a look that is not due was made: ${JSON.stringify(at)}`)
    }
    if (first === undefined) return
    // and one of them while something else happens
    const at = await dueOf(first)
    const one = wanted.find(({ watch, look }) => watch.id === at.watch && look.due === at.due)!
    const asks = Promise.withResolvers<void>(), may = Promise.withResolvers<void>()
    const slow = { ...env, sessions: new Proxy(env.sessions, { get: (target, key) => (key !== 'read' ? Reflect.get(target, key) : async (...args: unknown[]) => { asks.resolve(); await may.promise; return (Reflect.get(target, key) as (...all: unknown[]) => Promise<unknown>).apply(target, args) }) }) }
    const life = new AbortController()
    const made = lookAtNumber(slow, m.x.A, first, life.signal).catch((error: unknown) => { if (!life.signal.aborted) throw error })
    // it can be over before anything is asked, such as where nobody may ask
    if (await Promise.race([asks.promise.then(() => false), made.then(() => true)])) { looks(one.watch, one.look, isAway); return meanwhile === 'dies' ? undefined : meanwhile!() }
    if (meanwhile === 'dies') {
      // another copy of the service goes on with it after five minutes
      life.abort()
      may.resolve()
      await made
      one.look.tries += 1
      one.look.held = now + 5 * MINUTE
      return
    }
    const settings = ({ rule, days: over, leastRows, twice, quietDays, me, people: heard, room: isToRoom, when, time, timeZone }: Watch): string => JSON.stringify([rule, over, leastRows, twice, quietDays, me, heard, isToRoom, when, time, timeZone])
    const before = settings(one.watch)
    await meanwhile!()
    may.resolve()
    await made
    if (!watches.includes(one.watch) || one.look.state !== 'waiting') return
    const { watch } = one
    if (before !== settings(watch)) { one.look.tries += 1; one.look.next = now; return }
    looks(watch, one.look, isAway)
  }
  const to = async (at: number): Promise<void> => { now = at; await m.to(new Date(at).toISOString()) }
  /** Time goes by, and the service does what is due. */
  async function goOn(ms: number, isAway: boolean): Promise<void> {
    const until = now + ms
    for (;;) {
      const next = Math.min(...watches.flatMap((watch) => [watch.next ?? Infinity, ...watch.looks.filter(({ state }) => state === 'waiting').map(({ next, held }) => Math.max(next, held + 1))]))
      if (next > until) break
      await to(Math.max(now, next) + Math.floor(by.next() * 50_000))
      await minute(isAway)
    }
    if (now < until) await to(until)
  }

  // ── what people see ────────────────────────────────────────────────────────

  const text = (at: number | null): string | null => (at === null ? null : new Date(at).toISOString())
  const near = (value: string | null): string | null => (value === null ? null : String(Number(value)))
  /** One that came to no end stands with the days of its last try, if there was one. */
  const hasDays = (state: Look['state']): boolean => state !== 'waiting' && state !== 'left_out'
  async function check(): Promise<void> {
    for (const name of Object.keys(makers)) {
      const mine = watches.filter(({ maker }) => maker === name)
      if (!world.isIn.has(name)) { expect(mine).toEqual([]); continue }
      const { watches: shown, total } = await m.must(makers[name]!, 'GET', m.at())
      expect([name, total, (shown as NumberWatch[]).map(({ id }) => id).sort()]).toEqual([name, mine.length, mine.map(({ id }) => id).sort()])
      for (const watch of mine) {
        const seen = await m.one(watch.id, makers[name])
        const isOpen = mayAsk(name, watch.number)
        const wanted = {
          id: watch.id, number: watch.number, isNamed: isOpen, days: watch.days, rule: watch.rule, leastRows: watch.leastRows, twice: watch.twice, quietDays: watch.quietDays, when: watch.when, time: watch.time, timeZone: watch.timeZone, me: watch.me,
          people: watch.people.map((who) => `${who} ${mayAsk(who, watch.number)}`).sort(), rooms: watch.room ? ['numbers'] : [], paused: watch.paused, next: text(watch.next), toldAt: text(watch.toldAt), quietUntil: watch.toldDue === null ? null : text(watch.toldDue + watch.quietDays * DAY),
          looks: isOpen ? watch.looks.toSorted((a, b) => b.due - a.due).slice(0, seen.looks.length || 1).map((look) => ({ due: text(look.due), state: look.state, value: near(look.value), before: near(look.before), rows: look.rows, ...(hasDays(look.state) && { from: look.from, to: look.to }), next: look.state === 'waiting' ? text(look.next) : null, isOld: look.ended !== null && watch.ruleAt !== null && look.ended < watch.ruleAt })) : [],
        }
        const { watch: w, looks: l } = seen
        expect({
          id: w.id, number: w.number.id, isNamed: w.number.title !== null, days: w.days, rule: w.rule, leastRows: w.leastRows, twice: w.twice, quietDays: w.quietDays, when: w.when, time: w.time, timeZone: w.timeZone, me: w.me,
          people: w.people.map(({ id, mayAsk }) => `${nameOf.get(id)} ${mayAsk}`).sort(), rooms: w.rooms.map(({ name }) => name), paused: w.paused, next: w.nextAt, toldAt: w.toldAt, quietUntil: w.quietUntil,
          looks: l.map(({ dueAt, state, value, before, rows, from, to, nextTryAt, isOld }) => ({ due: dueAt, state, value: near(value), before: near(before), rows, ...(hasDays(state) && { from, to }), next: state === 'waiting' ? nextTryAt : null, isOld })),
        } as unknown).toEqual(wanted)
        expect(w.last?.dueAt ?? null).toBe(l[0]?.dueAt ?? null)
      }
    }
    const heard = (await m.told()).map(({ type, who, payload: p }): Said => (type === 'company_map.watch_stopped'
      ? { type: 'stopped', who: nameOf.get(who)!, watch: p.watchId, why: p.why }
      : { type: 'told', who: nameOf.get(who)!, watch: p.watchId, isOpen: p.title !== null, isStill: p.isStill, value: near(p.value), to: p.to }))
    const line = (one: Said): string => JSON.stringify(Object.entries({ ...one, ...(one.type === 'told' && { value: near(one.value ?? null) }) }).sort())
    expect(heard.map(line).sort()).toEqual(said.map(line).sort())
    const spoken = (await m.sql`select slot, content::text as content from cowork_chat_messages where slot like 'watched-number:%'`) as unknown as Array<{ slot: string; content: string }>
    expect(spoken).toHaveLength(room.heard.length)
    const notes = await m.audits()
    expect({ told: notes.filter(({ action }) => action === 'company_map.watch_told').length, stopped: notes.filter(({ action }) => action === 'company_map.watch_stopped').length }).toEqual(audits)
    // whoever looks after a number sees how many watch it, and not who
    for (const id of IDS) expect([id, (await m.map(keeper, 'GET', `/uses?entries=number/${id}`)).others]).toEqual([id, watches.filter(({ number }) => number === id).length])
  }

  // ── what people do ─────────────────────────────────────────────────────────

  const aRule = (number: NumberId): NumberWatchRule => by.one<() => NumberWatchRule>([
    () => ({ is: 'under', limit: by.one(NUMBERS[number].limits) }), () => ({ is: 'under', limit: by.one(NUMBERS[number].limits) }), () => ({ is: 'over', limit: by.one(NUMBERS[number].limits) }),
    () => ({ is: 'changes', percent: by.one([5, 20, 50]) }), () => ({ is: 'no_value' }),
  ])()
  const aWhen = (): NumberWatchWhen => by.one<NumberWatchWhen>([{ days: [1, 2, 3, 4, 5, 6, 7] }, { days: [1, 2, 3, 4, 5, 6, 7] }, { days: [1, 2, 3, 4, 5] }, { days: [1] }, { each: 'hour' }, { each: 'hour' }, { monthDay: by.one([1, 15, 28]) }])
  const aTime = (): string => by.one(['07:00', '00:00', '23:45', '12:30'])
  const aZone = (): string => by.one(['Europe/Berlin', 'America/New_York', 'Asia/Kolkata', 'UTC'])
  const othersFor = (maker: string): string[] => by.some(Object.keys(people).filter((name) => name !== maker && world.isIn.has(name)), 2)
  const change = async (watch: Watch, patch: Record<string, unknown>): Promise<number> => {
    const { version } = (await m.one(watch.id, makers[watch.maker])).watch
    const { status } = await m.call(makers[watch.maker]!, 'PATCH', m.at(`/${watch.id}`), { expectedVersion: version, ...patch })
    return status
  }
  const begin = (watch: Watch): void => { Object.assign(watch, { inARow: 0, isTold: false, last: null, toldDue: null, toldAt: null, blindTold: false }) }

  /** Two people for whom no source is ever closed look after the numbers. */
  const entry = (number: NumberId) => `/entries/number/${number}`
  const decides = async (number: NumberId, decision: 'approve' | 'stop'): Promise<void> => {
    const { digest: seen, revision } = await m.map(m.owner, 'GET', entry(number))
    await m.map(m.owner, 'POST', entry(number), { decision, revision, ...(decision === 'approve' ? { seen } : { note: 'It is wrong.' }) })
  }
  const writes = async (number: NumberId, words: Record<string, unknown>): Promise<void> => {
    const { revision, content } = await m.map(keeper, 'GET', entry(number))
    await m.map(keeper, 'PUT', entry(number), { revision, content: { ...content, ...words } })
    await decides(number, 'approve')
  }

  const ACTS: Record<string, [often: number, () => Promise<string>]> = {
    watch: [8, async () => {
      const maker = by.one(Object.keys(makers))
      const number = by.one(IDS)
      const rule = aRule(number)
      const others = by.is(0.5) ? othersFor(maker) : []
      const isToRoom = by.is(0.2)
      const body = m.body({ numberId: number, rule, days: by.one([1, 1, 1, 7, 30, null]), leastRows: by.one([null, null, 1, 12]), twice: rule.is !== 'changes' && by.is(0.3), quietDays: by.one([1, 1, 3, 7]), when: aWhen(), time: aTime(), timeZone: aZone(), me: others.length === 0 || by.is(0.7), people: others.map(idOf), rooms: isToRoom ? [room.id] : [] })
      const { status } = await m.call(makers[maker]!, 'POST', m.at(), body)
      const isRight = mayAsk(maker, number) && !(isToRoom && !seesRoom(maker)) && !(world.isOwnRows && hasOthers({ people: others, room: isToRoom }))
      expect([maker, number, status === 201]).toEqual([maker, number, isRight])
      if (isRight) {
        const { id, days: over, leastRows, twice, quietDays, when, time, timeZone, me } = body
        const watch: Watch = { id, maker, number, days: over, rule, leastRows, twice, quietDays, when, time, timeZone, me, people: others, room: isToRoom, meant: meaning(number), paused: null, next: null, looks: [], inARow: 0, isTold: false, last: null, toldDue: null, toldAt: null, blindSince: now, blindTold: false, ruleAt: null }
        watch.next = nextTime(watch, now)
        watches.push(watch)
      }
      return `${maker} watches ${number} ${JSON.stringify({ ...body, people: others, rooms: isToRoom, id: body.id.slice(-4) })}: ${status}`
    }],
    change: [8, async () => {
      const watch = watches.length === 0 ? null : by.one(watches)
      if (!watch) return 'nothing to change'
      const field = by.one(['rule', 'days', 'leastRows', 'quietDays', 'when', 'time', 'timeZone', 'people', 'room'] as const)
      const value = { rule: () => aRule(watch.number), days: () => by.one([1, 7, 30, null]), leastRows: () => by.one([null, 1, 12]), quietDays: () => by.one([1, 3, 7]), when: aWhen, time: aTime, timeZone: aZone, people: () => othersFor(watch.maker), room: () => !watch.room }[field]()
      const next = { ...watch, [field]: value }
      if (!next.me && !hasOthers(next)) return 'nobody would hear it'
      const isSame = JSON.stringify(field === 'people' ? (value as string[]).toSorted() : value) === JSON.stringify(field === 'people' ? watch.people.toSorted() : watch[field])
      const isChange = field === 'rule' && (value as NumberWatchRule).is === 'changes'
      const isLooked = field === 'rule' && watch.paused === 'meaning'
      const goesOn = watch.paused === null || isLooked
      const isRight = isSame && !isLooked ? true : mayAsk(watch.maker, watch.number) && !(watch.twice && isChange) && !(next.room && !seesRoom(watch.maker)) && !(world.isOwnRows && hasOthers(next)) && !(goesOn && !isLooked && meaning(watch.number) !== watch.meant)
      const status = await change(watch, field === 'room' ? { rooms: value ? [room.id] : [] } : { [field]: field === 'people' ? (value as string[]).map(idOf) : value })
      expect([field, status === 200]).toEqual([field, isRight])
      if (isRight && !(isSame && !isLooked)) {
        const wasHourly = 'each' in watch.when
        Object.assign(watch, { [field]: value })
        if (isLooked) Object.assign(watch, { meant: meaning(watch.number), paused: null })
        const isOther = isLooked || field === 'rule' || field === 'days' || field === 'leastRows' || wasHourly !== 'each' in watch.when
        if (isOther) { begin(watch); watch.ruleAt = now }
        watch.blindSince = now
        if (watch.paused === null && (watch.next === null || field === 'when' || field === 'time' || field === 'timeZone')) watch.next = nextTime(watch, now)
      }
      return `${watch.maker} changes ${field} of ${watch.id.slice(-4)} to ${JSON.stringify(value)}: ${status}`
    }],
    pause: [3, async () => {
      const watch = watches.length === 0 ? null : by.one(watches)
      if (!watch || watch.paused !== null) return 'nothing to pause'
      expect(await change(watch, { isPaused: true })).toBe(200)
      Object.assign(watch, { paused: 'person', next: null })
      for (const look of watch.looks) if (look.state === 'waiting') Object.assign(look, { state: 'left_out', ended: now })
      return `${watch.maker} pauses ${watch.id.slice(-4)}`
    }],
    goOn: [7, async () => {
      const paused = watches.filter((watch) => watch.paused !== null)
      const watch = paused.length === 0 ? null : by.one(paused)
      if (!watch) return 'nothing waits'
      const isLooked = by.is(0.6)
      const isRight = mayAsk(watch.maker, watch.number) && !(watch.room && !seesRoom(watch.maker)) && !(world.isOwnRows && hasOthers(watch)) && (isLooked || meaning(watch.number) === watch.meant)
      const status = await change(watch, { isPaused: false, ...(isLooked && { isRight: true }) })
      expect(status === 200).toBe(isRight)
      if (isRight) {
        Object.assign(watch, { paused: null, blindSince: now, next: nextTime(watch, now) })
        begin(watch)
        if (isLooked) Object.assign(watch, { meant: meaning(watch.number), ruleAt: now })
      }
      return `${watch.maker} lets ${watch.id.slice(-4)} go on${isLooked ? ', the limit is right' : ''}: ${status}`
    }],
    lookNow: [5, async () => {
      const watch = watches.length === 0 ? null : by.one(watches)
      if (!watch) return 'nothing to look at'
      // nobody presses twice in the same moment
      await to(now + 1_000)
      const { status } = await m.call(makers[watch.maker]!, 'POST', m.at(`/${watch.id}/looks`))
      const isRight = watch.paused === null && mayAskAny(watch.maker)
      expect([watch.id, status === 202]).toEqual([watch.id, isRight])
      if (isRight) {
        const last = watch.looks.toSorted((a, b) => b.due - a.due)[0]
        if (last?.state === 'waiting') last.next = Math.min(last.next, now)
        else watch.looks.unshift({ due: now, state: 'waiting', value: null, before: null, rows: null, from: null, to: null, tries: 0, next: now, held: 0, ended: null })
        await minute(by.is(0.2))
      }
      return `${watch.maker} looks now at ${watch.id.slice(-4)}: ${status}`
    }],
    out: [1, async () => {
      const watch = watches.length === 0 ? null : by.one(watches)
      if (!watch) return 'nothing to take out'
      await m.must(makers[watch.maker]!, 'DELETE', m.at(`/${watch.id}`))
      watches.splice(watches.indexOf(watch), 1)
      return `${watch.maker} takes ${watch.id.slice(-4)} out`
    }],
    role: [3, async () => {
      const name = by.one(['anna', 'ben'])
      if (!world.isIn.has(name)) return `${name} is not there`
      const isViewer = !world.isViewer.has(name)
      await m.sql`update memberships set role = ${isViewer ? 'viewer' : 'editor'} where org_id = ${m.x.A} and user_id = ${idOf(name)}`
      if (isViewer) world.isViewer.add(name); else world.isViewer.delete(name)
      return `${name} is ${isViewer ? 'a viewer' : 'an editor'}`
    }],
    leaves: [1, async () => {
      const name = by.one(['anna', 'ben'])
      if (world.isIn.has(name)) {
        await m.sql`delete from memberships where org_id = ${m.x.A} and user_id = ${idOf(name)}`
        world.isIn.delete(name)
        for (const watch of [...watches]) if (watch.maker === name) watches.splice(watches.indexOf(watch), 1); else watch.people = watch.people.filter((who) => who !== name)
        return `${name} leaves`
      }
      await addMember(m.x.w, m.x.A, people[name]!, 'editor')
      world.isIn.add(name)
      world.isViewer.delete(name)
      return `${name} comes back`
    }],
    audience: [2, async () => {
      const closed = world.closedFor.size > 0 ? [] : by.some(['editor', 'anna', 'ben'], 2)
      // somebody who may not ask at all cannot be chosen, and for an admin no source is closed
      const open = Object.keys(people).filter((name) => !closed.includes(name) && mayAskAny(name))
      await m.set(m.erp, { audience: closed.length === 0 ? { of: 'everyone', people: [] } : { of: 'people', people: [m.owner.userId, keeper.userId, ...open.map(idOf)] } })
      world.closedFor = new Set(closed.length === 0 ? [] : Object.keys(people).filter((name) => !open.includes(name)))
      return `the source is closed for ${[...world.closedFor].join(', ') || 'nobody'}`
    }],
    room: [2, async () => {
      room.isPrivate = !room.isPrivate
      await m.sql`update cowork_chat_rooms set is_private = ${room.isPrivate} where id = ${room.id}`
      return `the channel is ${room.isPrivate ? 'private' : 'open to everybody'}`
    }],
    switchedOff: [1, async () => {
      const ms = by.one([HOUR, 20 * HOUR, 3 * DAY])
      await m.flag('cloud.company_map', false)
      await to(now + ms)
      await numbersDue(fresh(m.x.env))
      expect(await takeJobs()).toEqual([])
      await m.flag('cloud.company_map', true)
      await minute(false)
      return `the map was switched off for ${ms / HOUR} hours`
    }],
    ownRows: [1, async () => {
      world.isOwnRows = !world.isOwnRows
      await m.set(m.erp, { rows: world.isOwnRows ? { by: 'column', tables: [{ schema: 'sales', name: 'deliveries', sees: 'own', column: 'state', is: 'address', field: null }] } : m.erp.rows })
      return `each person sees ${world.isOwnRows ? 'their own rows' : 'all rows'}`
    }],
    formula: [3, async () => {
      const number = by.one(IDS)
      if (world.isStopped.has(number)) return `${number} is stopped`
      const isOther = !world.other.get(number)
      await writes(number, { formula: isOther ? NUMBERS[number].other : NUMBERS[number].one })
      world.other.set(number, isOther)
      return `${number} is ${isOther ? NUMBERS[number].other : NUMBERS[number].one} now`
    }],
    title: [2, async () => {
      const number = by.one(IDS)
      if (world.isStopped.has(number)) return `${number} is stopped`
      await writes(number, { title: `${number} ${by.one(['a', 'b', 'c'])}${Math.floor(by.next() * 100)}` })
      return `${number} has another name`
    }],
    stop: [2, async () => {
      const number = by.one(IDS)
      if (world.isStopped.has(number)) { await decides(number, 'approve'); world.isStopped.delete(number); return `${number} counts again` }
      await decides(number, 'stop')
      world.isStopped.add(number)
      return `${number} is stopped`
    }],
    filled: [10, async () => {
      // the days of now and of the last ones, in whatever zone
      const day = moved(new Date(now).toISOString().slice(0, 10), -Math.floor(by.next() * 4))
      const all = by.one([0, 5, 10, 20, 40])
      const one = { all, onTime: Math.round(all * by.one([0, 0.5, 0.9, 0.95, 1])) }
      await m.day(day, one.all, one.onTime)
      days.set(day, one)
      return `${day} has ${one.all} deliveries, ${one.onTime} on time`
    }],
    time: [22, async () => {
      const ms = by.one([10 * MINUTE, HOUR, 5 * HOUR, DAY, DAY, 2 * DAY])
      const isAway = by.is(0.2)
      await goOn(ms, isAway)
      return `${ms / HOUR} hours go by${isAway ? ', and the source is away' : ''}`
    }],
    week: [2, async () => {
      const isAway = by.is(0.2)
      await goOn(7 * DAY, isAway)
      return `a week goes by${isAway ? ', and the source is away' : ''}`
    }],
    noService: [3, async () => {
      const ms = by.one([HOUR, 11 * HOUR, 30 * HOUR, 8 * DAY])
      await to(now + ms)
      await minute(false)
      return `the service was away for ${ms / HOUR} hours`
    }],
    dies: [3, async () => {
      const next = Math.min(...watches.map((watch) => watch.next ?? Infinity))
      if (next - now > 3 * DAY) return 'nothing is due soon'
      await goOn(Math.max(0, next - now - 1), false)
      await to(next + 1_000)
      await minute(false, 'dies')
      return 'a copy of the service is stopped while it asks'
    }],
    meanwhile: [5, async () => {
      const due = watches.filter(({ next }) => next !== null)
      if (due.length === 0) return 'nothing is due'
      const next = Math.min(...due.map((watch) => watch.next!))
      if (next - now > 3 * DAY) return 'nothing is due soon'
      // what waits for another try comes first
      await goOn(Math.max(0, next - now - 1), false)
      const what: string[] = []
      await to(next + 1_000)
      await minute(false, async () => { const act = by.one(['change', 'change', 'pause', 'role', 'leaves', 'formula', 'title', 'stop', 'out', 'audience', 'ownRows', 'room']); what.push(await ACTS[act]![1]()) })
      return `while a source is asked: ${what.join()}`
    }],
  }
  const acts = Object.entries(ACTS).flatMap(([name, [often]]) => Array.from({ length: often }, () => name))

  try {
    // some weeks before it begins
    for (let day = -14; day < 0; day++) { const one = { all: 20, onTime: by.one([10, 18, 19, 20]) }; days.set(moved('2027-01-01', day), one); await m.day(moved('2027-01-01', day), one.all, one.onTime) }
    for (let step = 1; step <= STEPS; step++) {
      // three of them are there from the beginning
      const act = step <= 3 ? 'watch' : by.one(acts)
      log.push(`${step} ${new Date(now).toISOString()} ${act}`)
      log[log.length - 1] += `: ${await ACTS[act]![1]()} → ${new Date(now).toISOString()}`
      await check()
    }
  } catch (error) {
    console.error(log.join('\n'))
    throw error
  } finally {
    await m.sql`delete from cowork_chat_programs where id = ${program}`
  }
  console.info(`${watches.length} watches, ${watches.reduce((all, { looks }) => all + looks.length, 0)} looks, ${said.length} messages`)
}, 1_200_000)
