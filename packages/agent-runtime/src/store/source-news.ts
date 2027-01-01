/**
 * What is new in a document system between two readings of a source (KNW-7): the notices that the system sends, and the short question whether something was changed.
 *
 * - A notice says only that something was changed. It is counted, and brings the next question forward. So a thousand of them lead to a few questions, and to a reading only when there is something.
 * - A watch is a place of which notices are wanted. Several sources share one, and it has one channel over there, or two while a new one takes the place of the old one.
 * - Whoever does something at the system claims the row for a while first. When that program is killed, another one does it after that time.
 * - Whoever writes to a watch and to the news of a source in one transaction takes the watch first.
 */
import { all, type AreaTx, one, partOf, sqlOf } from './internal.ts'
import type { BaseRow } from './knowledge-bases.ts'
import { words } from './knowledge-rows.ts'
import { type SourceRow, sourceColumns, toSource, type RawSource } from './knowledge-sources.ts'
import type { SealedMarker } from './source-listings.ts'
import { isSeenBy } from './source-readers.ts'

/** So long after the last question a notice is asked about, at the earliest: ten changes of a file in a minute are one reading, or two. */
const APART = '30 seconds'
/** So long after a notice, at the earliest: others often come with it. */
const COLLECTED = '10 seconds'

/** Of a source `s`: what changes there is taken over within minutes. */
const isAtOnce = (tx: AreaTx) => partOf(tx)`(s.at_once and s.repeats is not null and s.paused_at is null)`

// --- When somebody asks ---------------------------------------------------------------------------------------------------------------

/** Whether anything of what follows is due, with one question to the database for all of it. */
export async function newsIsDue(tx: AreaTx, now: Date): Promise<{ tend: boolean; watch: boolean; look: boolean }> {
  return one(await sqlOf(tx)<{ tend: boolean; watch: boolean; look: boolean }>`
    select exists (select 1 from knowledge_source_news n where n.area_id = ${tx.area} and n.tend_at <= ${now}) as tend, exists (select 1 from knowledge_source_news n where n.area_id = ${tx.area} and n.look_at <= ${now}) as look,
      exists (select 1 from knowledge_source_watches w where w.area_id = ${tx.area} and w.next_at <= ${now}) as watch`)!
}

/** Each source of a document system has its row, also one that a program of the release before has added. */
export async function addMissingNews(tx: AreaTx, now: Date): Promise<void> {
  await sqlOf(tx)`
    insert into knowledge_source_news (area_id, source_id, tend_at) select s.area_id, s.id, ${now} from knowledge_sources s
    where s.area_id = ${tx.area} and s.kind <> 'website' and not exists (select 1 from knowledge_source_news n where n.area_id = s.area_id and n.source_id = s.id) on conflict do nothing`
}

/** Its settings are others now: somebody sees which notices it needs. */
export async function tendNews(tx: AreaTx, source: string, now: Date): Promise<void> {
  await sqlOf(tx)`insert into knowledge_source_news (area_id, source_id, tend_at) values (${tx.area}, ${source}::uuid, ${now}) on conflict (area_id, source_id) do update set tend_at = excluded.tend_at`
}

export interface DueLook {
  source: SourceRow
  /** Notices that nobody has asked about, as of now. */
  heard: number
  heardAt: Date | null
  /** Where things were when the last listing began, of a system without a marker. */
  mark: SealedMarker | null
}
/** The sources of which somebody has to ask now whether something is new, claimed until `until`. None that is being read, or that nobody has read yet. */
export async function takeDueLooks(tx: AreaTx, now: Date, until: Date, limit: number): Promise<DueLook[]> {
  const rows = all(await sqlOf(tx)<RawSource & { heard: number; heardAt: Date | null; bytes: Uint8Array | null; keyId: string | null }>`
    update knowledge_source_news n set looked_at = ${now}, look_at = ${until} from knowledge_sources s
    where n.area_id = ${tx.area} and s.area_id = n.area_id and s.id = n.source_id and n.source_id = any(array(
      select d.source_id from knowledge_source_news d join knowledge_sources s on s.area_id = d.area_id and s.id = d.source_id
      where d.area_id = ${tx.area} and d.look_at <= ${now} and ${isAtOnce(tx)} and s.readings > 0
        and not exists (select 1 from knowledge_readings r where r.area_id = d.area_id and r.source_id = d.source_id and r.state = 'open')
      order by d.look_at limit ${limit} for update of d skip locked))
    returning ${sourceColumns(tx)}, n.heard, n.heard_at as "heardAt", n.mark as bytes, n.mark_key as "keyId"`)
  return rows.map(({ heard, heardAt, bytes, keyId, ...source }) => ({ source: toSource(source), heard, heardAt, mark: bytes === null || keyId === null ? null : { bytes: new Uint8Array(bytes), keyId } }))
}

/**
 * Nothing was new. `claimed`: so many notices the claim has had. `isDone`: they are done with. Else they still count, because a system can send a notice before it lists the change.
 * `next`: when somebody asks again. `usual`: after the usual pause, and where notices arrive only when one does.
 */
export async function endNewsLook(tx: AreaTx, source: string, { claimed, isDone, next }: { claimed: number; isDone: boolean; next: Date | 'usual' | null }, now: Date): Promise<void> {
  const [at, done] = [next === 'usual' ? null : next, isDone ? claimed : 0]
  await holdNews(tx, source)
  // whoever has heard something since then has said when the next question comes
  await sqlOf(tx)`
    update knowledge_source_news n set look_at = case when n.heard > ${claimed}::int then n.look_at when ${next === 'usual'}::boolean and ${arrives(tx, partOf(tx)`n.watch_id`)} then null
        when ${next === 'usual'}::boolean then ${usualLook(tx, now)} else ${at}::timestamptz end,
      heard_at = case when n.heard > ${done}::int then n.heard_at end, heard = greatest(0, n.heard - ${done}::int)
    from knowledge_sources s where n.area_id = ${tx.area} and n.source_id = ${source}::uuid and s.area_id = n.area_id and s.id = n.source_id`
}

/** Where things are, before a listing of everything begins. */
export async function setMark(tx: AreaTx, source: string, mark: SealedMarker | null): Promise<void> {
  await sqlOf(tx)`update knowledge_source_news set mark = ${mark?.bytes ?? null}, mark_key = ${mark?.keyId ?? null} where area_id = ${tx.area} and source_id = ${source}::uuid`
}

/** So often somebody asks a system that sends no notices. */
export const LOOK_EVERY_MS = 5 * 60_000
/** Of a source `s`. A reading that comes just then asks the same, so the next look is after it. */
const usualLook = (tx: AreaTx, now: Date) =>
  partOf(tx)`(${new Date(now.getTime() + LOOK_EVERY_MS)}::timestamptz + case when s.there_next_at > ${now} and s.there_next_at <= ${new Date(now.getTime() + LOOK_EVERY_MS + 60_000)} then s.there_next_at - ${now}::timestamptz else interval '0' end)`
/** A reading that lists everything takes so much of the time, at the most: one of a minute comes every ten minutes. */
const PART_OF_TIME = 10

/**
 * A reading has ended. The next question comes after the usual pause, or as soon as a notice wants it. Where notices arrive there is none. After a reading that came to no good end the
 * pause grows up to an hour. The source has its number of `failures` already.
 */
export async function newsAfterReading(tx: AreaTx, source: string, number: number, state: 'done' | 'in_part' | 'failed' | 'stopped', at: Date): Promise<void> {
  const part = partOf(tx)
  await holdNews(tx, source)
  await sqlOf(tx)`
    update knowledge_source_news n set look_at = case
        when ${state} = 'stopped' or not ${isAtOnce(tx)} then null
        when ${state} <> 'done' then ${at}::timestamptz + least(interval '1 hour', interval '5 minutes' * power(2, least(s.failures, 10)))
        when n.heard > 0 then coalesce(n.look_at, ${at}::timestamptz + ${COLLECTED}::interval)
        when ${arrives(tx, part`n.watch_id`)} then null
        else greatest(${usualLook(tx, at)}, case when n.mark is not null then ${at}::timestamptz + ${PART_OF_TIME} * (${at}::timestamptz - coalesce(r.started_at, r.begun_at)) end) end,
      -- not everything that was there then is here now
      mark = case when ${state} = 'done' then n.mark end, mark_key = case when ${state} = 'done' then n.mark_key end
    from knowledge_sources s, knowledge_readings r
    where n.area_id = ${tx.area} and n.source_id = ${source}::uuid and s.area_id = n.area_id and s.id = n.source_id and r.area_id = n.area_id and r.source_id = n.source_id and r.number = ${number}`
}
/** Held by a statement of its own: one that waited here for a watch whose notices have just stopped would still take them for arriving, and nobody would ask about the source again. */
const holdNews = (tx: AreaTx, source: string) => sqlOf(tx)`select from knowledge_source_news where area_id = ${tx.area} and source_id = ${source}::uuid for no key update`
const arrives = (tx: AreaTx, watch: ReturnType<ReturnType<typeof partOf>>) => partOf(tx)`exists (select 1 from knowledge_source_watches w where w.area_id = ${tx.area} and w.id = ${watch} and w.state = 'arrive')`

/** Others may read some documents of this source now, or a group has other people in it. `reading`: the one that has seen it. */
export async function noteRightsChanged(tx: AreaTx, source: string, { rights, groups, reading }: { rights: number; groups: number; reading: number | null }, at: Date): Promise<void> {
  if (reading !== null) await sqlOf(tx)`update knowledge_readings set rights = rights + ${rights}, groups = groups + ${groups} where area_id = ${tx.area} and source_id = ${source}::uuid and number = ${reading}`
  await sqlOf(tx)`update knowledge_source_news set rights_at = ${at} where area_id = ${tx.area} and source_id = ${source}::uuid`
}

// --- Which notices a source needs -----------------------------------------------------------------------------------------------------

/** Sources with other settings than the last time, claimed until `until`. */
export async function takeSourcesToTend(tx: AreaTx, now: Date, until: Date, limit: number): Promise<SourceRow[]> {
  return all(await sqlOf(tx)<RawSource>`
    update knowledge_source_news n set tend_at = ${until} from knowledge_sources s
    where n.area_id = ${tx.area} and s.area_id = n.area_id and s.id = n.source_id and n.source_id = any(array(
      select d.source_id from knowledge_source_news d where d.area_id = ${tx.area} and d.tend_at <= ${now} order by d.tend_at, d.source_id limit ${limit} for update skip locked))
    returning ${sourceColumns(tx)}`).map(toSource)
}

/** `watch` null: no notices, for this reason. `again`: when somebody looks at that once more. A source that is read by itself is asked about soon: something can have changed while nobody was. */
export async function setWatchOfSource(tx: AreaTx, source: string, { watch, why, again }: { watch: string | null; why: string | null; again: Date | null }, now: Date): Promise<void> {
  const sql = sqlOf(tx)
  // the one of before may be for nobody any more
  await sql`
    update knowledge_source_watches w set next_at = least(w.next_at, ${now}) from knowledge_source_news n
    where n.area_id = ${tx.area} and n.source_id = ${source}::uuid and w.area_id = n.area_id and w.id = n.watch_id and n.watch_id is distinct from ${watch}::uuid`
  await sql`
    update knowledge_source_news n set watch_id = ${watch}::uuid, why = ${why}, tend_at = ${again}, look_at = case when ${isAtOnce(tx)} then coalesce(n.look_at, ${now}) end from knowledge_sources s
    where n.area_id = ${tx.area} and n.source_id = ${source}::uuid and s.area_id = n.area_id and s.id = n.source_id`
}

/** The watch of this place, a new one when nobody has any. */
export async function watchOf(tx: AreaTx, { system, connection, place }: { system: string; connection: string; place: string }, now: Date): Promise<string> {
  const sql = sqlOf(tx)
  await sql`
    insert into knowledge_source_watches (area_id, id, system, connection, place, since, next_at) values (${tx.area}, ${Bun.randomUUIDv7()}::uuid, ${system}, ${connection}, ${place}, ${now}, ${now})
    on conflict (area_id, connection, place) do nothing`
  return one(await sql<{ id: string }>`select w.id::text as id from knowledge_source_watches w where w.area_id = ${tx.area} and w.connection = ${connection} and w.place = ${place}`)!.id
}

// --- What is asked of the system ------------------------------------------------------------------------------------------------------

export interface WatchChannel {
  id: string
  /** sha-256 of what each notice has to bring. */
  proof: string
  address: string
  there: string | null
  aboutThere: string | null
  madeAt: Date
  /** When it was asked for, or renewed. */
  askedAt: Date
  endsAt: Date | null
  /** When the system has reached the address for the first time. */
  begunAt: Date | null
  /** Null: it is the one that counts. */
  leavesAt: Date | null
}
export interface WatchRow {
  id: string
  system: string
  connection: string
  place: string
  state: 'asked' | 'arrive' | 'none'
  why: string | null
  aboutWhy: string | null
  since: Date
}
export interface DueWatch extends WatchRow {
  /** The newest first. */
  channels: WatchChannel[]
  /** So many sources want these notices. */
  sources: number
}
const watchColumns = (tx: AreaTx) => partOf(tx)`w.id::text as id, w.system, w.connection, w.place, w.state, w.why, w.about_why as "aboutWhy", w.since`

/** The watches at which somebody has to do something now, claimed until `until`. */
export async function takeDueWatches(tx: AreaTx, now: Date, until: Date, limit: number): Promise<DueWatch[]> {
  const sql = sqlOf(tx)
  const watches = all(await sql<WatchRow>`
    update knowledge_source_watches w set next_at = ${until} where w.area_id = ${tx.area} and w.id = any(array(
      select d.id from knowledge_source_watches d where d.area_id = ${tx.area} and d.next_at <= ${now} order by d.next_at limit ${limit} for update skip locked))
    returning ${watchColumns(tx)}`)
  const found: DueWatch[] = []
  for (const watch of watches) {
    const channels = all(await sql<WatchChannel>`
      select c.id::text as id, c.proof, c.address, c.there, c.about_there as "aboutThere", c.made_at as "madeAt", c.asked_at as "askedAt", c.ends_at as "endsAt", c.begun_at as "begunAt", c.leaves_at as "leavesAt"
      from knowledge_source_channels c where c.area_id = ${tx.area} and c.watch_id = ${watch.id}::uuid order by c.made_at desc, c.id desc`)
    const sources = one(await sql<{ count: number }>`select count(*)::int as count from knowledge_source_news n where n.area_id = ${tx.area} and n.watch_id = ${watch.id}::uuid`)!.count
    found.push({ ...watch, channels, sources })
  }
  return found
}

/** The next time that somebody does something at it. Not later than what a notice or a person has asked for meanwhile. */
export async function setNextWatch(tx: AreaTx, id: string, { claimed, next }: { claimed: Date; next: Date }): Promise<void> {
  await sqlOf(tx)`update knowledge_source_watches set next_at = case when next_at < ${claimed} then least(next_at, ${next}) else ${next} end where area_id = ${tx.area} and id = ${id}::uuid`
}

/** Its sources are asked about at once when no notices arrive any more: nobody knows what was changed since the last one. `unlessBegun`: nothing changes when this channel has brought a notice already. */
export async function setWatchState(tx: AreaTx, id: string, { state, why = null, aboutWhy = null }: Pick<WatchRow, 'state'> & Partial<Pick<WatchRow, 'why' | 'aboutWhy'>>, now: Date, unlessBegun: string | null = null): Promise<void> {
  const sql = sqlOf(tx)
  const before = one(await sql<{ state: string }>`select w.state from knowledge_source_watches w where w.area_id = ${tx.area} and w.id = ${id}::uuid for no key update`)
  if (!before || (unlessBegun !== null && one(await sql`select 1 from knowledge_source_channels c where c.area_id = ${tx.area} and c.id = ${unlessBegun}::uuid and c.begun_at is not null`))) return
  await sql`
    update knowledge_source_watches set since = case when state = ${state} then since else ${now} end, state = ${state}, why = ${why}, about_why = ${aboutWhy} where area_id = ${tx.area} and id = ${id}::uuid`
  if ((before.state === 'arrive') !== (state === 'arrive')) await lookSoon(tx, id, now)
}
/** Also when they begin to arrive: something can have been changed before the first one. */
const lookSoon = async (tx: AreaTx, watch: string, now: Date): Promise<void> => {
  await sqlOf(tx)`
    update knowledge_source_news n set look_at = least(n.look_at, ${now}) from knowledge_sources s
    where n.area_id = ${tx.area} and n.watch_id = ${watch}::uuid and s.area_id = n.area_id and s.id = n.source_id and ${isAtOnce(tx)}`
}

/** Before the system is asked, because its first notice can be here before its answer. */
export async function addChannel(tx: AreaTx, watch: string, { id, proof, address }: Pick<WatchChannel, 'id' | 'proof' | 'address'>, now: Date): Promise<void> {
  await sqlOf(tx)`insert into knowledge_source_channels (area_id, id, watch_id, proof, address, made_at, asked_at) values (${tx.area}, ${id}::uuid, ${watch}::uuid, ${proof}, ${address}, ${now}, ${now})`
}
/** What the system has answered. `renewedAt`: null when that is only how it stands. False: it is not here any more. */
export async function noteChannel(tx: AreaTx, id: string, { there, aboutThere, endsAt }: { there: string; aboutThere: string | null; endsAt: Date }, renewedAt: Date | null = null): Promise<boolean> {
  return (await sqlOf(tx)`
    update knowledge_source_channels set there = ${there}, about_there = coalesce(${aboutThere}::text, about_there), ends_at = ${endsAt}, asked_at = coalesce(${renewedAt}::timestamptz, asked_at) where area_id = ${tx.area} and id = ${id}::uuid returning id`).length > 0
}
/** The others of this watch end over there with the next work. Their notices still count until then. */
export async function leaveChannels(tx: AreaTx, watch: string, except: string | null, now: Date): Promise<void> {
  await sqlOf(tx)`update knowledge_source_channels set leaves_at = ${now} where area_id = ${tx.area} and watch_id = ${watch}::uuid and leaves_at is null and id is distinct from ${except}::uuid`
}
export async function dropChannel(tx: AreaTx, id: string): Promise<void> {
  await sqlOf(tx)`delete from knowledge_source_channels where area_id = ${tx.area} and id = ${id}::uuid`
}
/** False: a source wants it again, or there is still something to end over there. */
export async function dropWatch(tx: AreaTx, id: string): Promise<boolean> {
  const sql = sqlOf(tx)
  // held by a statement of its own: one that waited here for a source that has just chosen this watch would take it away from it
  await sql`select from knowledge_source_watches where area_id = ${tx.area} and id = ${id}::uuid for update`
  return (await sql`
    delete from knowledge_source_watches w where w.area_id = ${tx.area} and w.id = ${id}::uuid
      and not exists (select 1 from knowledge_source_news n where n.area_id = w.area_id and n.watch_id = w.id) and not exists (select 1 from knowledge_source_channels c where c.area_id = w.area_id and c.watch_id = w.id)
    returning w.id`).length > 0
}

// --- What comes in --------------------------------------------------------------------------------------------------------------------

export interface HeardChannel {
  id: string
  watch: string
  system: string
  proof: string
  there: string | null
}
/** Null: there is none. */
export async function getChannel(tx: AreaTx, id: string): Promise<HeardChannel | null> {
  return one(await sqlOf(tx)<HeardChannel>`
    select c.id::text as id, c.watch_id::text as watch, w.system, c.proof, c.there from knowledge_source_channels c join knowledge_source_watches w on w.area_id = c.area_id and w.id = c.watch_id
    where c.area_id = ${tx.area} and c.id::text = ${id}`)
}

export interface HeardNotice {
  /** `sync`: the first word of a channel. `renew`, `removed`: it wants to be renewed, or is over. */
  what: 'change' | 'sync' | 'renew' | 'removed'
  /** Counted by the system: whatever has the same one, or a smaller one, was here before. Null: it does not count. */
  number: number | null
  /** One of its own, where the system gives them. */
  id: string | null
}
const LAST_SEEN = 100
/**
 * Counts those that came at once, all with the right proof, and brings the next question of each source forward. `there`: the number of the channel over there, for one of which nobody has
 * heard it yet. False: the channel is not here any more.
 */
export async function hearNotices(tx: AreaTx, { id, watch }: Pick<HeardChannel, 'id' | 'watch'>, { there, aboutThere, notices }: { there: string; aboutThere: string | null; notices: readonly HeardNotice[] }, now: Date): Promise<boolean> {
  const sql = sqlOf(tx)
  // two copies of a program get the same one at the same moment: the row lets one of them after the other
  const before = one(await sql<{ last: number | null; seen: string }>`select c.last_number::float8 as last, to_jsonb(c.seen)::text as seen from knowledge_source_channels c where c.area_id = ${tx.area} and c.id = ${id}::uuid for no key update`)
  if (!before) return false
  let { last } = before
  const seen = JSON.parse(before.seen) as string[]
  const taken = notices.filter(({ number, id: own }) => {
    // two that were sent one right after the other can come the other way round, so a smaller number is not always an old one
    const name = own ?? (number === null ? null : String(number))
    if ((name !== null && seen.includes(name)) || (number !== null && last !== null && number <= last - LAST_SEEN)) return false
    if (number !== null) last = Math.max(last ?? 0, number)
    if (name !== null) seen.push(name)
    return true
  })
  const [is, changes] = [(what: HeardNotice['what']) => taken.some((one) => one.what === what), taken.filter(({ what }) => what === 'change').length]
  if (is('removed')) await dropChannel(tx, id)
  else await sql`
    update knowledge_source_channels set last_number = ${last}::float8::bigint, seen = ${words(tx, seen.slice(-LAST_SEEN))}, begun_at = coalesce(begun_at, ${now}), there = coalesce(there, ${there}), about_there = coalesce(about_there, ${aboutThere}::text)
    where area_id = ${tx.area} and id = ${id}::uuid`
  await sql`
    update knowledge_source_watches set taken = taken + ${changes}::int, repeated = repeated + ${notices.length - taken.length}::int, last_at = case when ${changes > 0}::boolean then ${now} else last_at end,
      next_at = case when ${is('renew') || is('removed')}::boolean then least(next_at, ${now}) else next_at end
    where area_id = ${tx.area} and id = ${watch}::uuid`
  if (taken.length > 0 && !is('removed')) await setWatchState(tx, watch, { state: 'arrive' }, now)
  if (changes > 0)
    await sql`
      update knowledge_source_news n set heard = n.heard + ${changes}::int, heard_at = coalesce(n.heard_at, ${now}),
        look_at = least(n.look_at, greatest(${now}::timestamptz + ${COLLECTED}::interval, n.looked_at + ${APART}::interval)) from knowledge_sources s
      where n.area_id = ${tx.area} and n.watch_id = ${watch}::uuid and s.area_id = n.area_id and s.id = n.source_id and ${isAtOnce(tx)}`
  return true
}
/** Somebody knows of the channel, and not its proof. */
export async function refuseNotice(tx: AreaTx, watch: string): Promise<void> {
  await sqlOf(tx)`update knowledge_source_watches set refused = refused + 1 where area_id = ${tx.area} and id = ${watch}::uuid`
}
/** The schedule has found what no notice has told: somebody looks whether they still come. */
export async function doubtWatchOf(tx: AreaTx, source: string, now: Date): Promise<void> {
  await sqlOf(tx)`
    update knowledge_source_watches w set why = 'lost', next_at = least(w.next_at, ${now}) from knowledge_source_news n
    where n.area_id = ${tx.area} and n.source_id = ${source}::uuid and w.area_id = n.area_id and w.id = n.watch_id and w.state = 'arrive'`
}
/** A person wants to know now whether they arrive. */
export async function askWatchAgain(tx: AreaTx, source: string, now: Date): Promise<void> {
  const sql = sqlOf(tx)
  await sql`
    update knowledge_source_watches w set next_at = ${now}, state = case when w.state = 'arrive' then w.state else 'asked' end, since = case when w.state in ('arrive', 'asked') then w.since else ${now} end,
      why = case when w.state = 'arrive' then w.why end, about_why = null from knowledge_source_news n
    where n.area_id = ${tx.area} and n.source_id = ${source}::uuid and w.area_id = n.area_id and w.id = n.watch_id`
  await tendNews(tx, source, now)
}

// --- What people see ------------------------------------------------------------------------------------------------------------------

export interface NewsNow {
  source: string
  /** Null: no notices are wanted, and `why` says why. */
  watch: (Pick<WatchRow, 'state' | 'why' | 'aboutWhy' | 'since'> & { lastAt: Date | null; /** Of the notices, and when that begins anew by itself. */ endsAt: Date | null; askedAt: Date | null; taken: number; refused: number; repeated: number }) | null
  why: string | null
  lookedAt: Date | null
  lookAt: Date | null
  rightsAt: Date | null
}
/** Of the sources of a base that read a document system. */
export async function newsNow(tx: AreaTx, base: string): Promise<NewsNow[]> {
  const rows = all(await sqlOf(tx)<Omit<NewsNow, 'watch'> & { state: WatchRow['state'] | null; whyOfWatch: string | null; aboutWhy: string | null; since: Date; lastAt: Date | null; endsAt: Date | null; askedAt: Date | null; taken: number; refused: number; repeated: number }>`
    select n.source_id::text as source, n.why, n.looked_at as "lookedAt", n.look_at as "lookAt", n.rights_at as "rightsAt", w.state, w.why as "whyOfWatch", w.about_why as "aboutWhy", w.since, w.last_at as "lastAt", w.taken::float8 as taken, w.refused::float8 as refused, w.repeated::float8 as repeated,
      c.ends_at as "endsAt", c.asked_at as "askedAt"
    from knowledge_source_news n join knowledge_sources s on s.area_id = n.area_id and s.id = n.source_id left join knowledge_source_watches w on w.area_id = n.area_id and w.id = n.watch_id
      left join lateral (select x.ends_at, x.asked_at from knowledge_source_channels x where x.area_id = w.area_id and x.watch_id = w.id and x.leaves_at is null order by x.made_at desc limit 1) c on true
    where n.area_id = ${tx.area} and s.base_id = ${base}`)
  return rows.map(({ source, why, lookedAt, lookAt, rightsAt, state, whyOfWatch, ...watch }) => ({ source, why, lookedAt, lookAt, rightsAt, watch: state === null ? null : { ...watch, state, why: whyOfWatch } }))
}

/** One of the documents that a reading has brought, and how long all of them took. */
export interface Brought {
  number: number
  /** Its name in the base. Null: only rights have changed. */
  name: string | null
  /** Null: whoever asks may not read it, or it has none. */
  title: string | null
  what: 'put' | 'remove' | null
  /** When the first thing in it was changed there, or when the first notice came. Null: nobody knows. */
  since: Date | null
}
/** Of these readings of a source. `reader`: only titles that this one may read. Null: all of them. */
export async function broughtByReadings(tx: AreaTx, { shelf }: Pick<BaseRow, 'shelf'>, source: string, numbers: readonly number[], reader: readonly string[] | null): Promise<Map<number, Brought>> {
  if (numbers.length === 0) return new Map()
  const part = partOf(tx)
  // the document as it was read last, also one that is gone. Until it is in the base there is only the page
  const mayRead = reader === null ? part`true` : part`case when d.name is not null then ${isSeenBy(tx, part`d.readers`, reader)} else p.readers_at is not null and (p.readers is null or p.readers && ${words(tx, reader)}) end`
  const rows = all(await sqlOf(tx)<Brought>`
    select r.number, r.one_name as name, case when ${mayRead} then coalesce(d.title, p.title) end as title, r.one_what as what, least(r.heard_at, r.changed_at) as since
    from knowledge_readings r
      left join knowledge_source_pages p on p.area_id = r.area_id and p.source_id = r.source_id and p.address = r.one_name
      left join lateral (select z.name, z.title, z.readers from search_documents z where z.area_id = r.area_id and z.shelf_id = ${shelf}::uuid and z.name = r.one_name order by z.id desc limit 1) d on true
    where r.area_id = ${tx.area} and r.source_id = ${source}::uuid and r.number = any(${words(tx, numbers.map(String))}::int[])`)
  return new Map(rows.map((row) => [row.number, row]))
}
