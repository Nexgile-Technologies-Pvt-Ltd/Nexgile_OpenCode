/**
 * "Worth a look" above the list of the changes (SEE-6, docs/agents/audit-overview.md): what is unusual in a time, from the whole record of the area, each with
 * why, and who has seen it. Who has seen what is itself in the record: `look.seen` and `look.unseen` are the only place where it stands.
 */
import type { Clock, Json } from '../contracts/index.ts'
import { CHANGE_GROUPS } from '../evidence/changes.ts'
import { spanOf } from '../evidence/files.ts'
import { dayAfter, dayOf } from '../ledger/index.ts'
import { addAreaEvent } from '../record/index.ts'
import {
  type ActorDay, type AreaActor, type AreaRow, type AreaTx, getArea, holdSettings, listEventsFrom, listNightWork, listRefusedDays, listRefusedRequests, listWaitingReceivers, namesOfActors, type PlainEvent, type RefusedCaller,
} from '../store/index.ts'
import { daysIn } from './time.ts'
import { type GivenRight, givenRights, manyRefused, NIGHT, stopsIn, type Turn, unusualNights, unusualRequests, unusualSaves, USUAL_DAYS } from './unusual.ts'

export const LOOK_LIMITS = {
  /** Of a time that is longer, only its last days are looked through. */
  days: 92,
  /** The most that one answer names. */
  looks: 200,
  note: 2000,
} as const
export const LOOK_KINDS = ['requests', 'refused', 'key', 'right', 'saved', 'night', 'sending'] as const
export type LookKind = (typeof LOOK_KINDS)[number]

/** Null: nobody here has this name any more. */
export type NamedActor = RefusedCaller & { name: string | null }
interface Kinds {
  /** Asked for what they may not do, on one day more often than on any of the four weeks before. `usual`: the most on one of these. */
  requests: { who: NamedActor; day: string; count: number; usual: number }
  /** Wanted changes that another administrator refused, several on one day. */
  refused: { who: NamedActor; day: string; count: number }
  /** A key was used again. `last`: the use before, or when it was made. */
  key: { who: NamedActor; last: Date; days: number }
  /** Something may be done that could not be done before. `count`: so many of the kind on one day, and then `to` is null. */
  right: { right: GivenRight['right']; what: string | null; to: NamedActor | null; by: NamedActor | null; count: number }
  /** Runs were taken out as files by somebody who had taken out none in the four weeks before. */
  saved: { who: NamedActor; day: string; count: number }
  /** A person changed something between 23:00 and 5:00 who does not usually work then. */
  night: { who: NamedActor; day: string; until: Date; count: number }
  /** Something that goes out by itself stands still. `until`: it goes out again since then. */
  sending: { of: 'webhook' | 'report' | 'receiver'; name: string | null; until: Date | null }
}
export interface SeenLook {
  by: NamedActor | null
  at: Date
  note: string
}
export type Look = { [Kind in LookKind]: { id: string; kind: Kind; at: Date; seen: SeenLook | null } & Kinds[Kind] }[LookKind]

export interface Looks {
  /** Begins later than what was asked for when that is longer than `LOOK_LIMITS.days`. */
  from: string
  to: string
  /** What nobody has seen first; of each kind the newest, then of each kind the second. */
  items: Look[]
  /** There are more. */
  more: number
}

const DAY_MS = 86_400_000
/** A system that takes events all the time has stopped after so long. */
const RECEIVER_STOPPED_MS = 15 * 60_000
const text = (value: Json | undefined): string | null => (typeof value === 'string' && value !== '' ? value : null)
/** What people change, for "in the night". */
const CHANGES: readonly string[] = [...new Set([...CHANGE_GROUPS.settings, ...CHANGE_GROUPS.keys, ...CHANGE_GROUPS.roles, ...CHANGE_GROUPS.releases, 'setting.proposed'])]
const WEBHOOKS = ['webhook.switched_off', 'webhook.switched_on', 'webhook.removed']
const REPORTS = ['report.not_sent', 'report.sent']
const SEEN = ['look.seen', 'look.unseen']
/** An administrator may do everything here, so this role counts also when the sign-in service gives it. All others come and go there with every new colleague. */
const COUNTS_FROM_SERVICE: readonly string[] = ['administrator']

type Found = { id: string; at: Date; count: number; actors: RefusedCaller[]; look(named: (who: RefusedCaller) => NamedActor): { [Kind in LookKind]: { kind: Kind } & Kinds[Kind] }[LookKind] }

/** What an event lets somebody do that nobody could before. */
function rightOf({ number, at, type, actor, details }: PlainEvent, timeZone: string): GivenRight[] {
  const by = actor.kind === 'system' || actor.id === null ? null : { kind: actor.kind, id: actor.id }
  const place = { number, at, day: dayOf(at, timeZone), by }
  switch (type) {
    case 'role.given': {
      const [role, person] = [text(details.role), text(details.person)]
      return details.source === 'hand' || COUNTS_FROM_SERVICE.includes(role ?? '') ? [{ ...place, right: 'role', what: role, to: person === null ? null : { kind: 'person', id: person } }] : []
    }
    case 'key.created': return [{ ...place, right: 'key', what: text(details.role), to: details.id === undefined ? null : { kind: 'access_key', id: String(details.id) } }]
    case 'setting.changed': return details.allowsMore === true ? [{ ...place, right: 'setting', what: text(details.name), to: null }] : []
    case 'help.opened': return [{ ...place, right: 'help', what: text(details.person), to: null }]
    default: return []
  }
}

function turnOf({ at, type, details }: PlainEvent): Turn {
  if (type.startsWith('report.')) return { id: `report:${text(details.report) ?? ''}`, name: text(details.report), at, isOn: type === 'report.sent' }
  return { id: `webhook:${String(details.webhook)}`, name: hostOf(text(details.address)), at, isOn: type !== 'webhook.switched_off' }
}
/** The path of an address can have a key in it. */
const hostOf = (address: string | null): string | null => (address === null ? null : URL.canParse(address) ? new URL(address).host : address)

/** By days, whoever did it. */
function daysOf(events: readonly PlainEvent[], timeZone: string): ActorDay[] {
  const days = new Map<string, ActorDay>()
  for (const { at, actor: { kind, id } } of events) {
    if (kind === 'system' || id === null) continue
    const day = dayOf(at, timeZone)
    const known = days.get(`${kind}:${id}:${day}`)
    if (known) Object.assign(known, { count: known.count + 1, until: at })
    else days.set(`${kind}:${id}:${day}`, { kind, id, day, count: 1, from: at, until: at })
  }
  return [...days.values()]
}

async function find(tx: AreaTx, { from, to }: { from: string; to: string }, { timeZone, createdAt }: AreaRow, now: Date): Promise<Found[]> {
  const time = spanOf({ from, to }, timeZone)
  const firstDay = dayAfter(from, -USUAL_DAYS)
  const wide = spanOf({ from: firstDay, to }, timeZone)
  const events = (types: readonly string[]) => listEventsFrom(tx, wide.from, types)
  const found: Found[] = []
  /** `until`: something that goes on is of the time also when it began before. */
  const add = (kind: LookKind, subject: string, { at, count, until = at }: { at: Date; count: number; until?: Date }, actors: Found['actors'], look: Found['look']): void => {
    if (until >= time.from && at < time.to) found.push({ id: `${kind}:${subject}:${at.getTime()}`, at, count, actors, look })
  }
  const of = ({ kind, id }: RefusedCaller): RefusedCaller => ({ kind, id })
  const subjectOf = ({ kind, id }: RefusedCaller): string => `${kind}:${id}`

  for (const one of unusualRequests(await listRefusedRequests(tx, { from: firstDay, to }))) {
    add('requests', subjectOf(one), { at: one.from, count: one.count }, [of(one)], (named) => ({ kind: 'requests', who: named(of(one)), day: one.day, count: one.count, usual: one.usual }))
  }
  for (const one of manyRefused(await listRefusedDays(tx, time, timeZone))) add('refused', subjectOf(one), { at: one.from, count: one.count }, [of(one)], (named) => ({ kind: 'refused', who: named(of(one)), day: one.day, count: one.count }))
  for (const { at, details } of await events(['key.used_again'])) {
    const [who, last] = [{ kind: 'access_key', id: String(details.id) } as const, new Date(String(details.last))]
    add('key', who.id, { at, count: 1 }, [who], (named) => ({ kind: 'key', who: named(who), last, days: Math.floor((at.getTime() - last.getTime()) / DAY_MS) }))
  }
  const given = (await events(['role.given', 'key.created', 'setting.changed', 'help.opened'])).flatMap((event) => rightOf(event, timeZone))
  for (const { number, at, right, what, to: has, by, count } of givenRights(given)) {
    add('right', String(number), { at, count }, [has, by].filter((one) => one !== null), (named) => ({ kind: 'right', right, what, to: has && named(has), by: by && named(by), count }))
  }
  for (const one of unusualSaves(daysOf(await events(['runs.saved']), timeZone))) add('saved', subjectOf(one), { at: one.from, count: one.count }, [of(one)], (named) => ({ kind: 'saved', who: named(of(one)), day: one.day, count: one.count }))
  for (const one of unusualNights(await listNightWork(tx, wide, CHANGES, NIGHT, timeZone), createdAt)) {
    add('night', subjectOf(one), { at: one.from, count: one.count }, [of(one)], (named) => ({ kind: 'night', who: named(of(one)), day: one.day, until: one.until, count: one.count }))
  }
  for (const { id, name, at, until, count } of stopsIn((await events([...WEBHOOKS, ...REPORTS])).map(turnOf))) {
    add('sending', id, { at, count, until: until ?? now }, [], () => ({ kind: 'sending', of: id.startsWith('report:') ? 'report' : 'webhook', name, until }))
  }
  for (const { receiver, since } of await listWaitingReceivers(tx, new Date(now.getTime() - RECEIVER_STOPPED_MS))) {
    add('sending', `receiver:${receiver}`, { at: since, count: 1, until: now }, [], () => ({ kind: 'sending', of: 'receiver', name: receiver, until: null }))
  }
  return found
}

interface Mark {
  by: RefusedCaller | null
  at: Date
  note: string
  count: number
}
/** The newest word about each of them. There can be so much more of it since that it is news again: 34 requests that somebody saw, and 300 now. */
async function marksOn(tx: AreaTx, found: readonly Found[]): Promise<Map<string, Mark>> {
  const marks = new Map<string, Mark>()
  if (found.length === 0) return marks
  const counts = new Map(found.map(({ id, count }) => [id, count]))
  const first = found.reduce((least, { at }) => (at < least ? at : least), found[0]!.at)
  for (const { type, at, actor, details } of await listEventsFrom(tx, first, SEEN)) {
    const [look, count] = [text(details.look) ?? '', Number(details.count)]
    if (type === 'look.unseen') marks.delete(look)
    else if (counts.has(look) && counts.get(look)! <= count * 2) marks.set(look, { by: actor.kind === 'system' || actor.id === null ? null : { kind: actor.kind, id: actor.id }, at, note: text(details.note) ?? '', count })
    else marks.delete(look)
  }
  return marks
}

async function shown(tx: AreaTx, found: readonly Found[]): Promise<Look[]> {
  const marks = await marksOn(tx, found)
  const names = await namesOfActors(tx, [...found.flatMap(({ actors }) => actors), ...[...marks.values()].flatMap(({ by }) => by ?? [])])
  const named = (who: RefusedCaller): NamedActor => ({ ...who, name: names.get(`${who.kind}:${who.id}`) ?? null })
  return found.map(({ id, at, look }) => {
    const mark = marks.get(id)
    return { id, at, seen: mark ? { by: mark.by && named(mark.by), at: mark.at, note: mark.note } : null, ...look(named) } as Look
  })
}

/** Of each kind the newest, then of each kind the second: a night in which everybody worked hides nothing else. */
export function inTurn(looks: readonly Look[]): Look[] {
  const turns = new Map<LookKind, number>()
  return looks
    .toSorted((a, b) => b.at.getTime() - a.at.getTime() || a.id.localeCompare(b.id))
    .map((look) => {
      const turn = turns.get(look.kind) ?? 0
      turns.set(look.kind, turn + 1)
      return { look, turn }
    })
    .toSorted((a, b) => a.turn - b.turn)
    .map(({ look }) => look)
}

export async function readLooks(tx: AreaTx, asked: { from: string; to: string }, now: Date): Promise<Looks> {
  const time = daysIn(asked.from, asked.to) > LOOK_LIMITS.days ? { from: dayAfter(asked.to, 1 - LOOK_LIMITS.days), to: asked.to } : asked
  const all = inTurn(await shown(tx, await find(tx, time, (await getArea(tx))!, now)))
  // what nobody has seen has room before the others
  const items = all.length <= LOOK_LIMITS.looks ? all : [...all.filter(({ seen }) => seen === null), ...all.filter(({ seen }) => seen !== null)].slice(0, LOOK_LIMITS.looks)
  return { ...time, items, more: all.length - items.length }
}

/** One of them, by its id. Null: the record has no such thing. */
async function oneLook(tx: AreaTx, id: string, now: Date): Promise<{ found: Found; look: Look } | null> {
  const at = Number(/:(\d{1,15})$/.exec(id)?.[1] ?? Number.NaN)
  if (!(at <= now.getTime())) return null
  const area = (await getArea(tx))!
  const day = dayOf(new Date(at), area.timeZone)
  const found = (await find(tx, { from: day, to: day }, area, now)).find((one) => one.id === id)
  return found ? { found, look: (await shown(tx, [found]))[0]! } : null
}

export type SeeAnswer = { kind: 'done'; look: Look } | { kind: 'gone' } | { kind: 'seen_already'; seen: SeenLook } | { kind: 'not_seen' } | { kind: 'not_yours'; seen: SeenLook }

/** A person has seen it, and says what they found. The first one counts. */
export async function seeLook(tx: AreaTx, clock: Pick<Clock, 'now'>, { id, note, by }: { id: string; note: string; by: AreaActor }): Promise<SeeAnswer> {
  // of two people who press at the same moment, the second one reads what the first one wrote
  await holdSettings(tx)
  const one = await oneLook(tx, id, clock.now())
  if (!one) return { kind: 'gone' }
  if (one.look.seen) return { kind: 'seen_already', seen: one.look.seen }
  await addAreaEvent(tx, clock, { type: 'look.seen', v: 1, actor: by, details: { look: id, count: one.found.count, note } })
  return { kind: 'done', look: (await shown(tx, [one.found]))[0]! }
}

/** Takes back that it was seen. `mayAll`: also what somebody else has written. */
export async function unseeLook(tx: AreaTx, clock: Pick<Clock, 'now'>, { id, by, mayAll }: { id: string; by: AreaActor; mayAll: boolean }): Promise<SeeAnswer> {
  await holdSettings(tx)
  const one = await oneLook(tx, id, clock.now())
  if (!one) return { kind: 'gone' }
  const { seen } = one.look
  if (!seen) return { kind: 'not_seen' }
  if (!mayAll && !(seen.by?.kind === by.kind && 'id' in by && seen.by?.id === by.id)) return { kind: 'not_yours', seen }
  await addAreaEvent(tx, clock, { type: 'look.unseen', v: 1, actor: by, details: { look: id } })
  return { kind: 'done', look: (await shown(tx, [one.found]))[0]! }
}
