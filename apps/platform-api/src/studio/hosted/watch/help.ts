/**
 * Who of Nexgile may look into a hosted Runtime (RDY-8; docs/agents/hosted-runtime.md#support). Without one of these doors nobody can: there is no other way in.
 *
 * - **Two people of the customer open it.** An Owner asks for it here, for one person of our support, with a reason and for some hours. An administrator of the Runtime says yes there, and only the Runtime counts
 *   the hours. So a door closes by itself also when the platform is away, and nobody of ours can open one from here.
 * - **It ends** when an Owner or an administrator ends it, when its time is over, when nobody said yes within a day, and when the Owner who asked for it is no Owner any more or the person no longer belongs to the
 *   support (`closeDoors`, every minute; the last two are looked at before each look too).
 * - **Every look is written down twice**: in the record of the Runtime before it answers, and here in the audit log of the organisation before the person of the support sees anything.
 *
 * What the Runtime has to know goes to it as one list (`tellDoors` of `../real/call.ts`), again and again until it knows it. So nothing is lost when one of the two is away.
 */
import { type Db, forNobody, type OrgTx, type Tx } from '@nexgile/db'
import {
  type HostedDoorsForSupport, type HostedLookInside, STUDIO_HOSTED_WATCH as W, type StudioHostedAskHelp, type StudioHostedDoor, type StudioHostedDoorEnd, type StudioHostedDoors, type StudioHostedDoorState,
  type StudioHostedLookAt,
} from '@nexgile/platform-client'
import type { AuditSink } from '../../../audit/sink.ts'
import { isOwnerRow } from '../../../authz/own-roles.ts'
import { ApiError } from '../../../http/errors.ts'
import type { Notifier } from '../../../notifications/notify.ts'
import type { StudioActor } from '../../projects/service.ts'
import { type DoorToTell, type HostedDoorSaid, type HostedMachineAt, lookThrough, tellDoors } from '../real/call.ts'
import type { KeyEnv } from '../keys.ts'
import { openDoorKey } from '../real/keys.ts'
import { type HostedConfig, regionOf } from '../real/settings.ts'
import type { HostedReach } from '../real/steps.ts'
import { HOSTED_ACTOR } from '../real/who.ts'
import { DAY } from './rule.ts'

/** So long an administrator of the Runtime has time to say yes. */
export const ANSWER_MS = DAY

interface DoorRow {
  id: string
  orgId: string
  hostedId: string
  personId: string | null
  name: string
  email: string
  reason: string
  withTexts: boolean
  areas: string[]
  hours: number
  state: StudioHostedDoorState
  askedBy: string | null
  askedByName: string | null
  askedAt: Date
  openedAt: Date | null
  until: Date | null
  endedAt: Date | null
  endedWhy: StudioHostedDoorEnd | null
  looks: number
  lookedAt: Date | null
}
const doorWith = (tx: Tx) => tx.fragment`
  d.id, d.org_id as "orgId", d.hosted_id as "hostedId", d.person_id as "personId", d.person_name as name, d.person_email as email, d.reason, d.with_texts as "withTexts", d.areas, d.hours, d.state, d.asked_by as "askedBy",
  a.display_name as "askedByName", d.asked_at as "askedAt", d.opened_at as "openedAt", d.open_until as until, d.ended_at as "endedAt", d.ended_why as "endedWhy", d.looks, d.looked_at as "lookedAt"
  from studio_hosted_doors d left join users a on a.id = d.asked_by`
const iso = (at: Date | null): string | null => at?.toISOString() ?? null
const doorJson = ({ name, email, askedBy, askedByName, askedAt, openedAt, until, endedAt, lookedAt, orgId: _, hostedId: __, personId: ___, ...door }: DoorRow): StudioHostedDoor => ({
  ...door, person: { name, email }, askedBy: askedBy ? { id: askedBy, name: askedByName?.slice(0, 200) ?? null } : null, askedAt: askedAt.toISOString(), openedAt: iso(openedAt), until: iso(until), endedAt: iso(endedAt),
  lookedAt: iso(lookedAt),
})

const refuse = (reason: string, message: string) => new ApiError('conflict', message, { details: { reason } })
const nothing = () => new ApiError('not_found')

// ── for the people of the organisation ───────────────────────────────────────

/** Those that wait for a yes or are open, the newest first. */
export async function doorsNow(tx: OrgTx, hostedId: string): Promise<StudioHostedDoor[]> {
  return (await tx.named('studio.hosted.doors_now')<DoorRow>`select ${doorWith(tx)} where d.org_id = ${tx.orgId} and d.hosted_id = ${hostedId} and d.state <> 'ended' order by d.asked_at desc, d.id desc limit ${W.doors}`).map(doorJson)
}

/** All that ever were, of every Runtime that the organisation had. */
export async function listDoors(tx: OrgTx, { at, id }: { at: string | null; id: string | null }, cursorOf: (at: Date, id: string) => string): Promise<StudioHostedDoors> {
  const rows = await tx.named('studio.hosted.doors')<DoorRow>`
    select ${doorWith(tx)} where d.org_id = ${tx.orgId} and (${id}::uuid is null or (d.asked_at, d.id) < (${at}::timestamptz, ${id}::uuid)) order by d.asked_at desc, d.id desc limit ${W.list + 1}`
  const page = rows.slice(0, W.list)
  return { doors: page.map(doorJson), next: rows.length > W.list ? cursorOf(page.at(-1)!.askedAt, page.at(-1)!.id) : null }
}

export interface Supporter {
  id: string
  name: string
  email: string
}
/** The account of a person whom the settings name (`STUDIO_HOSTED_SUPPORT`), when its address is proved. The same null for whoever is not named and whoever has no account. */
export async function findSupporter(db: Db, { watch }: Pick<HostedConfig, 'watch'>, email: string): Promise<Supporter | null> {
  const wanted = email.trim().toLowerCase()
  if (!watch.support.includes(wanted)) return null
  const [row] = await db.system(
    'studio.hosted', (tx) => tx.named('studio.hosted.supporter')<{ id: string; name: string | null }>`select id, display_name as name from users where lower(primary_email::text) = ${wanted} and email_verified and deleted_at is null`, { name: 'studio.hosted.supporter' })
  return row ? { id: row.id, name: row.name?.trim().slice(0, 200) || wanted.slice(0, 200), email: wanted } : null
}

export interface HelpEnv {
  audit: AuditSink
  now(): number
  /** The machine of this Runtime hears of a door at once. */
  hurryMachine(tx: OrgTx, hostedId: string): Promise<unknown>
}

/** An Owner asks for a door. `hostedId`: the Runtime of now, which works. */
export async function askHelp(env: HelpEnv, tx: OrgTx, actor: StudioActor, hosted: { id: string; state: string }, supporter: Supporter | null, ask: StudioHostedAskHelp): Promise<void> {
  if (!supporter) throw new ApiError('validation_failed', undefined, { details: [{ path: 'person', message: 'is nobody of our support. Ask the person who helps you for the address of their account' }] })
  if (hosted.state !== 'ready') throw refuse('not_ready', 'The Runtime does not work at this moment, so nobody can say yes in it. Try it again when it is ready.')
  // one after the other, so that two cannot both be the last
  await tx.named('studio.hosted.doors_lock')`select id from studio_hosted where org_id = ${tx.orgId} and id = ${hosted.id} for no key update`
  const live = await doorsNow(tx, hosted.id)
  if (live.some(({ person }) => person.email === supporter.email)) throw refuse('is_there', 'This person has a key already, or waits for one. End that one first.')
  if (live.length >= W.doors) throw new ApiError('limit_reached', `At most ${W.doors} keys can be there at the same time.`, { details: { limit: 'studio_hosted_doors', max: W.doors } })
  const id = Bun.randomUUIDv7()
  const areas = [...new Set(ask.areas)].sort()
  await tx.named('studio.hosted.ask_door')`
    insert into studio_hosted_doors (org_id, id, hosted_id, person_id, person_name, person_email, reason, with_texts, areas, hours, asked_by, asked_at)
    values (${tx.orgId}, ${id}, ${hosted.id}, ${supporter.id}, ${supporter.name}, ${supporter.email}, ${ask.reason}, ${ask.withTexts}, ${JSON.stringify(areas)}::text::jsonb, ${ask.hours}, ${actor.userId}, ${new Date(env.now())})`
  await env.audit.record({
    orgId: tx.orgId, actor: actor.audit, action: 'studio.hosted.help_asked', target: { type: 'studio_hosted', id: hosted.id }, outcome: 'success', ...actor.meta,
    details: { doorId: id, person: supporter.name, hours: ask.hours, withTexts: ask.withTexts, areas: areas.length, reason: ask.reason.replace(/\s+/g, ' ').slice(0, 200) },
  }, tx)
  await env.hurryMachine(tx, hosted.id)
}

type Ending = Pick<DoorRow, 'id' | 'orgId' | 'hostedId' | 'name' | 'askedBy' | 'looks'>
const WHAT: Partial<Record<StudioHostedDoorEnd, 'refused' | 'unanswered'>> = { refused: 'refused', unanswered: 'unanswered' }

/** `by`: a person who did it here. `isTold`: the Runtime has said it itself. False: it was over already. */
async function end(env: Pick<HelpEnv, 'audit' | 'now'>, notifier: Notifier, tx: OrgTx, door: Ending, why: StudioHostedDoorEnd, { by = null, isTold = false }: { by?: StudioActor | null; isTold?: boolean } = {}): Promise<boolean> {
  const at = new Date(env.now())
  const ended = await tx.named('studio.hosted.end_door')<{ id: string }>`
    update studio_hosted_doors set state = 'ended', ended_at = ${at}, ended_why = ${why}, is_told = ${isTold} where org_id = ${tx.orgId} and id = ${door.id} and state <> 'ended' returning id`
  if (ended.length === 0) return false
  await env.audit.record({
    orgId: tx.orgId, actor: by?.audit ?? HOSTED_ACTOR, action: 'studio.hosted.help_ended', target: { type: 'studio_hosted', id: door.hostedId }, outcome: 'success', ...by?.meta, details: { doorId: door.id, why, looks: door.looks },
  }, tx)
  // whoever ended it knows it, and whoever has left is told nothing
  if (door.askedBy && why !== 'left' && why !== 'runtime' && by?.userId !== door.askedBy) {
    await notifier.notify(tx, {
      type: 'studio.hosted.help', orgId: tx.orgId, recipients: [door.askedBy], actorId: by?.userId ?? null, dedupeKey: `studio:hosted:door:${door.id}:ended`,
      payload: { hostedId: door.hostedId, doorId: door.id, name: door.name, what: WHAT[why] ?? 'ended', until: null },
    })
  }
  return true
}

/** An Owner ends it now, also one of a colleague. The Runtime hears of it at once, or within a minute when it is just being looked at, and from this moment on nothing goes there any more. */
export async function endHelp(env: HelpEnv & { notifier: Notifier }, tx: OrgTx, actor: StudioActor, doorId: string): Promise<void> {
  const [door] = await tx.named('studio.hosted.door')<DoorRow>`select ${doorWith(tx)} where d.org_id = ${tx.orgId} and d.id = ${doorId} for no key update of d`
  if (!door) throw nothing()
  if (await end(env, env.notifier, tx, door, 'owner', { by: actor })) await env.hurryMachine(tx, door.hostedId)
}

// ── what the Runtime hears, and what it says ─────────────────────────────────

/** All that are there, and those that ended here and that it does not know yet. */
export async function doorsToTell(tx: OrgTx, hostedId: string): Promise<DoorToTell[]> {
  const rows = await tx.named('studio.hosted.doors_to_tell')<DoorRow>`select ${doorWith(tx)} where d.org_id = ${tx.orgId} and d.hosted_id = ${hostedId} and (d.state <> 'ended' or not d.is_told) order by d.asked_at, d.id limit 100`
  return rows.map(({ id, name, reason, withTexts, areas, hours, askedByName, askedAt, endedWhy }) => ({ id, person: name, reason, withTexts, areas, hours, askedBy: askedByName, askedAt: askedAt.toISOString(), ended: endedWhy }))
}

/** What the Runtime says of them becomes what people see here. */
export async function hearDoors(env: Pick<HelpEnv, 'audit' | 'now'>, notifier: Notifier, tx: OrgTx, hostedId: string, said: readonly HostedDoorSaid[]): Promise<void> {
  for (const { id, state, openedAt, until, endedWhy } of said) {
    const [door] = await tx.named('studio.hosted.door_said')<DoorRow>`select ${doorWith(tx)} where d.org_id = ${tx.orgId} and d.hosted_id = ${hostedId} and d.id = ${id} for no key update of d`
    if (!door) continue
    if (state === 'ended') {
      if (door.state === 'ended') await tx.named('studio.hosted.door_told')`update studio_hosted_doors set is_told = true where org_id = ${tx.orgId} and id = ${id}`
      else await end(env, notifier, tx, door, endedWhy ?? 'administrator', { isTold: true })
      continue
    }
    if (state !== 'open' || door.state !== 'asked' || !openedAt || !until) continue
    const [org] = await tx.named('studio.hosted.open_door')<{ name: string }>`
      with opened as (update studio_hosted_doors set state = 'open', opened_at = ${new Date(openedAt)}, open_until = ${new Date(until)} where org_id = ${tx.orgId} and id = ${id} returning org_id)
      select g.name::text as name from opened o join organizations g on g.id = o.org_id`
    await env.audit.record({ orgId: tx.orgId, actor: HOSTED_ACTOR, action: 'studio.hosted.help_opened', target: { type: 'studio_hosted', id: hostedId }, outcome: 'success', details: { doorId: id, until: new Date(until).toISOString() } }, tx)
    const key = `studio:hosted:door:${id}:open`
    if (door.askedBy) await notifier.notify(tx, { type: 'studio.hosted.help', orgId: tx.orgId, recipients: [door.askedBy], actorId: null, dedupeKey: key, payload: { hostedId, doorId: id, name: door.name, what: 'open', until } })
    await notifier.notify(tx, { type: 'studio.hosted.help_open', orgId: tx.orgId, recipients: { email: door.email }, actorId: null, dedupeKey: `${key}:them`, payload: { organization: org!.name, until } })
  }
}

/** Whether the person who asked for it is an Owner of now. */
const isOwner = async (tx: OrgTx, userId: string | null): Promise<boolean> =>
  userId !== null &&
  (await forNobody(tx, () => tx.named('studio.hosted.is_owner')<{ n: number }>`select 1 as n from memberships m where m.org_id = ${tx.orgId} and m.user_id = ${userId} and ${isOwnerRow(tx)} and (m.ends_at is null or m.ends_at > now())`)).length > 0

/** Why it may not be there any more. Null: it may. */
async function whyOver(tx: OrgTx, { watch }: Pick<HostedConfig, 'watch'>, door: DoorRow, now: number): Promise<StudioHostedDoorEnd | null> {
  if (door.state === 'asked' && now - door.askedAt.getTime() >= ANSWER_MS) return 'unanswered'
  if (door.until && door.until.getTime() <= now) return 'time'
  if (!door.personId || !watch.support.includes(door.email)) return 'person'
  if (!(await isOwner(tx, door.askedBy))) return 'left'
  const [hosted] = await tx.named('studio.hosted.door_of')<{ state: string }>`select state from studio_hosted where org_id = ${tx.orgId} and id = ${door.hostedId}`
  return !hosted || hosted.state === 'ending' || hosted.state === 'ended' ? 'runtime' : null
}

export interface DoorsEnv extends HelpEnv, KeyEnv {
  db: Db
  config: Pick<HostedConfig, 'regions' | 'watch'>
  notifier: Notifier
  reach: ReadonlyMap<string, HostedReach>
}

/** Ends those that may not be there any more. How many. */
export async function closeDoors(env: Omit<DoorsEnv, 'reach'>): Promise<number> {
  const live = await env.db.system('studio.hosted', (tx) => tx.named('studio.hosted.live_doors')<{ id: string; orgId: string }>`select id, org_id as "orgId" from studio_hosted_doors where state <> 'ended' order by asked_at limit 1000`, { name: 'studio.hosted.live_doors' })
  let closed = 0
  for (const { id, orgId } of live) {
    await env.db.withOrg(orgId, async (tx) => {
      const [door] = await tx.named('studio.hosted.live_door')<DoorRow>`select ${doorWith(tx)} where d.org_id = ${tx.orgId} and d.id = ${id} and d.state <> 'ended' for no key update of d`
      const why = door ? await whyOver(tx, env.config, door, env.now()) : null
      if (!door || !why || !(await end(env, env.notifier, tx, door, why))) return
      closed++
      await env.hurryMachine(tx, door.hostedId)
    }, { name: 'studio.hosted.close_door' })
  }
  return closed
}

// ── for the person of the support ────────────────────────────────────────────

/** The Runtimes whose door names this person, those that are open first. */
export async function doorsFor({ db, config }: Pick<DoorsEnv, 'db' | 'config'>, userId: string): Promise<HostedDoorsForSupport> {
  const rows = await db.system(
    'studio.hosted',
    (tx) => tx.named('studio.hosted.doors_for')<Pick<DoorRow, 'id' | 'reason' | 'withTexts' | 'areas' | 'until'> & { organization: string; region: string; state: 'asked' | 'open' }>`
      select d.id, g.name::text as organization, h.region, d.reason, d.with_texts as "withTexts", d.areas, d.state, d.open_until as until
      from studio_hosted_doors d join studio_hosted h on h.org_id = d.org_id and h.id = d.hosted_id join organizations g on g.id = d.org_id
      where d.person_id = ${userId} and d.state <> 'ended' order by d.state = 'asked', d.open_until, d.asked_at limit 200`,
    { name: 'studio.hosted.doors_for' },
  )
  return { doors: rows.map(({ region, until, organization, ...door }) => ({ ...door, organization: organization.slice(0, 200), region: regionOf(config, region)?.name ?? region, until: iso(until) })) }
}

export interface LookAsked {
  what: StudioHostedLookAt
  area?: string | undefined
  id?: string | undefined
  after?: string | undefined
}
const TEXTS: ReadonlySet<StudioHostedLookAt> = new Set(['runs', 'run', 'conversations', 'conversation'])
const CLOSED: Readonly<Record<string, string>> = {
  closed: 'This key does not open anything now: nobody said yes in the Runtime yet, or it has ended.', no_texts: 'This key opens numbers and logs, and no text of a case.',
  no_area: 'Nobody of this area said yes to it.', not_found: 'There is nothing with this id.',
}

/** One look inside. `isOn`: whether the organisation has the switch on. */
export async function lookInside(env: DoorsEnv, person: { userId: string; meta: Partial<StudioActor['meta']> }, doorId: string, asked: LookAsked, isOn: (orgId: string) => boolean): Promise<HostedLookInside> {
  const { db, config, now } = env
  const [whose] = await db.system(
    'studio.hosted', (tx) => tx.named('studio.hosted.door_whose')<{ orgId: string }>`select org_id as "orgId" from studio_hosted_doors where id = ${doorId} and person_id = ${person.userId} and state <> 'ended'`, { name: 'studio.hosted.door_whose' })
  if (!whose || !isOn(whose.orgId)) throw nothing()
  const { orgId } = whose
  const { door, at, region } = await db.withOrg(orgId, async (tx) => {
    const [door] = await tx.named('studio.hosted.door_of_person')<DoorRow>`select ${doorWith(tx)} where d.org_id = ${tx.orgId} and d.id = ${doorId} and d.person_id = ${person.userId} and d.state <> 'ended'`
    if (!door || (await whyOver(tx, config, door, now())) !== null) throw nothing()
    const [hosted] = await tx.named('studio.hosted.machine_of_door')<{ state: string; region: string; machineId: string | null; url: string | null; key: Uint8Array | null }>`
      select state, region, machine_id as "machineId", machine_url as url, door_encrypted as key from studio_hosted where org_id = ${tx.orgId} and id = ${door.hostedId}`
    if (hosted?.state !== 'ready' || !hosted.machineId || !hosted.url || !hosted.key) throw refuse('not_ready', 'This Runtime does not work at this moment.')
    return { door, region: hosted.region, at: { url: hosted.url, door: await openDoorKey(env, tx, hosted.machineId, hosted.key) } satisfies HostedMachineAt }
  }, { name: 'studio.hosted.look_begins' })
  if (TEXTS.has(asked.what) && !door.withTexts) throw refuse('no_texts', CLOSED.no_texts!)
  const calls = env.reach.get(region)?.calls
  if (!calls) throw refuse('not_ready', 'The place of this Runtime is not known here any more.')
  // the yes may be some seconds old, and nobody here knows of it yet
  if (door.state === 'asked') {
    const said = await tellDoors(calls, at, await db.withOrg(orgId, (tx) => doorsToTell(tx, door.hostedId), { name: 'studio.hosted.doors_to_tell' }))
    if (said) await db.withOrg(orgId, (tx) => hearDoors(env, env.notifier, tx, door.hostedId, said), { name: 'studio.hosted.doors_said' })
  }
  const seen = await lookThrough(calls, at, doorId, asked)
  if (!seen) throw refuse('no_answer', 'The Runtime did not answer. Try it again.')
  if ('refused' in seen) throw refuse(seen.refused, CLOSED[seen.refused] ?? CLOSED.closed!)
  const lookedAt = new Date(now())
  await db.withOrg(orgId, async (tx) => {
    const counted = await tx.named('studio.hosted.count_look')<{ id: string }>`update studio_hosted_doors set looks = looks + 1, looked_at = ${lookedAt} where org_id = ${tx.orgId} and id = ${doorId} and state = 'open' returning id`
    // somebody ended it while the Runtime answered
    if (counted.length === 0) throw nothing()
    await env.audit.record({
      orgId, actor: { type: 'user', id: person.userId }, action: 'studio.hosted.help_looked', target: { type: 'studio_hosted', id: door.hostedId }, outcome: 'success', ...person.meta,
      details: { doorId, what: asked.what, area: asked.area ?? null, id: asked.id ?? null },
    }, tx)
  }, { name: 'studio.hosted.looked' })
  return { at: lookedAt.toISOString(), what: asked.what, text: seen.text, next: seen.next }
}
