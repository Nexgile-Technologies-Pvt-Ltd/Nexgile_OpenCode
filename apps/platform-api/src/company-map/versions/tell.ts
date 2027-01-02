/**
 * Who uses an entry of the company map hears of a change that alters numbers: once, in the app, and by email when they want that (CMP-7 #2439, docs/cloud/company-map-versions.md).
 *
 * Somebody who approves ten entries in a row makes ten versions, and whoever uses them is told once: the clock waits until the map has rested for two minutes, or for a quarter of an hour at
 * most. Then it compares what counted when people were told last with what counts now. What was changed and changed back in between is no change, and nobody hears of it.
 *
 * A version that waits to be measured gives nobody another number yet (PRV-2, quality/gate.ts), and people hear of it when it counts.
 *
 * Who is told what goes by what they may see at that moment: a place that is theirs, and an entry that they may read. Nobody is told of what they have just done themselves.
 *
 * The messages and the version up to which people were told (`company_maps.told_version`) are written in one transaction. A worker that is killed has told everybody or nobody, and the next one
 * goes on from there.
 */
import { asPlatform, type Db, type OrgTx } from '@nexgile/db'
import { memberNow } from '../../authz/own-roles.ts'
import { memberAllows } from '../../authz/policy.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { Notifier } from '../../notifications/notify.ts'
import { EVERYTHING, openSources, type OpenSources } from '../access.ts'
import { nameOf } from '../needs.ts'
import { COMPANY_MAP_FLAG } from '../sources/env.ts'
import { headThatCounts, tellUpTo } from '../store.ts'
import { changedAfter, changedBy, type Difference, differences, namedFrom, organisationsToTell, restsOn, toldVersion, usesOf, type UseRow, versionRow } from './store.ts'
import { changedFor, fixedOf, seenPlaces, thereAre } from './uses.ts'
import { sameForThem } from './versions.ts'

export const TELL_JOB = 'company_map.tell'
const TELL_EVERY_SECONDS = 60
/** So long the map rests before anybody is told. */
export const REST_MS = 2 * 60_000
/** While somebody works on it all day, people hear of it this often. */
export const WAIT_MS = 15 * 60_000
/** A message names so many places. The page has all of them. */
const NAMED = 3
const short = (title: string): string => title.slice(0, 200)
/** More than a map has. */
const ALL = 1_000_000

export interface TellEnv {
  db: Db
  now: () => number
  isOn: (orgId: string) => boolean
  notifier: Pick<Notifier, 'notify'>
}

interface Message {
  userId: string
  entries: Difference[]
  places: string[]
}

/** One place that works with entries of which the text is another one now. */
interface Touched {
  use: UseRow
  /** The entries that changed: those that it uses, or that these rest on. */
  names: string[]
}

async function alteredIn(tx: OrgTx, open: OpenSources, which: { from: number; to: number; among?: readonly string[] }): Promise<Difference[]> {
  const ask = (except: readonly string[]) => differences(tx, open, { ...which, entry: null, except, after: null, limit: ALL })
  const { page } = await ask([])
  // a part of a thing that is not for them changed: for them it is the same one
  const same = new Set(await sameForThem(tx, open, which.from, which.to, page.filter(({ kind, became }) => kind === 'thing' && became === 'changed').map(({ id }) => id)))
  return page.filter((one) => one.altersNumbers && !same.has(nameOf(one)))
}

/** The places that a change touches, for nobody in particular, and who hears of each. */
async function touchedBy(tx: OrgTx, altered: readonly Difference[]): Promise<Map<string, Touched[]>> {
  const names = new Map(altered.map((one) => [nameOf(one), one]))
  const uses = await usesOf(tx, await namedFrom(tx, [...names.keys()]))
  const rests = await restsOn(tx, [...new Set(uses.flatMap(({ entries }) => entries.map(nameOf)))])
  const touched = uses.map((use) => {
    const moments = fixedOf(use, rests)
    // a project hears of its own copies, each with its own moment
    const on = use.part === 'studio' ? [...moments.keys()] : use.entries.flatMap((key) => rests.get(nameOf(key)) ?? [nameOf(key)])
    return { use, moments, names: [...new Set(on)].filter((name) => names.has(name)) }
  })
  // a place that was made with the text of now has nothing to hear
  const fixed = await changedFor(tx, touched.map(({ use, moments, names: on }) => ({ use, all: on.flatMap((name): Array<[string, string]> => { const moment = moments.get(name); return moment === undefined ? [] : [[name, moment]] }) })))
  // what is new to the map is no change for a place that works with what counts, unless it was used already and is another text since: both can happen before anybody is told
  const isNew = (name: string, moments: ReadonlyMap<string, string>): boolean => !moments.has(name) && names.get(name)!.became === 'new'
  const since = await changedAfter(tx, touched.flatMap(({ use, moments, names: on }) => on.filter((name) => isNew(name, moments)).map((name) => ({ name, moment: use.usedAt.toISOString() }))), { onlyWhatCounted: true })
  const left = touched.map(({ use, moments, names: on }): Touched => ({
    use,
    names: on.filter((name) => (isNew(name, moments) ? since.has(`${name} ${use.usedAt.toISOString()}`) : !moments.has(name) || fixed.get(use)!.has(name))),
  })).filter(({ names: on }) => on.length > 0)
  const people = new Map<string, Touched[]>()
  const there = await thereAre(tx, left.map(({ use }) => use))
  for (const one of left) for (const person of there.get(one.use) ?? []) people.set(person, [...(people.get(person) ?? []), one])
  return people
}

/** What this person is told, or null: nothing of it is for them. In a transaction of theirs, so that the database keeps from them what it always does. */
async function messageFor(tx: OrgTx, userId: string, touched: readonly Touched[], { from, to, by }: { from: number; to: number; by: ReadonlyMap<string, string | null> }): Promise<Message | null> {
  const standing = await memberNow(tx, userId)
  if (!standing || !memberAllows(standing, 'company_map.read')) return null
  const viewer = { userId, standing, isPerson: true }
  const names = [...new Set(touched.flatMap((one) => one.names))].filter((name) => by.get(name) !== userId)
  if (names.length === 0) return null
  const seen = new Map((await alteredIn(tx, await openSources(tx, viewer), { from, to, among: names })).map((one) => [nameOf(one), one]))
  const places = await seenPlaces(tx, viewer, touched.filter((one) => one.names.some((name) => seen.has(name))).map(({ use }) => use))
  if (places.size === 0) return null
  const told = new Set(touched.filter(({ use }) => places.has(use)).flatMap((one) => one.names))
  return {
    userId, places: [...new Set([...places.values()].map(({ title }) => title))],
    // a number before the table that it is counted over
    entries: [...seen.values()].filter((one) => told.has(nameOf(one))).sort((a, b) => Number(b.kind === 'number') - Number(a.kind === 'number')),
  }
}

/** Tells everybody of this organisation what changed since they were told last. How many people heard something. */
export async function tellOrganisation({ db, notifier }: TellEnv, orgId: string, signal?: AbortSignal): Promise<number> {
  return asPlatform(async () => {
    const found = await db.withOrg(orgId, async (tx) => {
      const [{ version: to, versionAt }, from] = [await headThatCounts(tx), await toldVersion(tx)]
      if (to <= from || versionAt === null) return null
      const altered = await alteredIn(tx, EVERYTHING, { from, to })
      const people = await touchedBy(tx, altered)
      return { from, to, since: (await versionRow(tx, from))?.at ?? null, at: versionAt, people, by: await changedBy(tx, [...new Set([...people.values()].flat().flatMap(({ names }) => names))], { from, to }) }
    }, { name: 'company_map.what_to_tell' })
    if (!found) return 0
    const messages: Message[] = []
    for (const [userId, touched] of [...found.people].sort(([a], [b]) => (a < b ? -1 : 1))) {
      signal?.throwIfAborted()
      const message = await db.withOrg(orgId, (tx) => messageFor(tx, userId, touched, found), { name: 'company_map.what_to_tell_somebody', userId })
      if (message) messages.push(message)
    }
    return db.withOrg(orgId, async (tx) => {
      if (!(await tellUpTo(tx, found.from, found.to))) return 0
      for (const { userId, entries, places } of messages) {
        const [{ kind, id, title, became }] = entries as [Difference]
        await notifier.notify(tx, {
          type: 'company_map.changed', orgId, recipients: [userId], dedupeKey: `${TELL_JOB}:${orgId}:${found.to}`,
          payload: {
            // whoever is told of it worked with it before
            kind, id, title: short(title), became: became === 'new' ? 'changed' : became, more: entries.length - 1, places: places.slice(0, NAMED).map(short), morePlaces: Math.max(0, places.length - NAMED),
            since: found.since?.toISOString() ?? null, at: found.at.toISOString(),
          },
        })
      }
      return messages.length
    }, { name: 'company_map.tell' })
  })
}

/** The organisations in which somebody is to be told something now. */
export async function tellDue(env: TellEnv, signal?: AbortSignal): Promise<{ organisations: number; people: number }> {
  const now = env.now()
  const due = (await env.db.system('company_map.tell', (tx) => organisationsToTell(tx, { restsSince: new Date(now - REST_MS), waitsSince: new Date(now - WAIT_MS) }), { name: 'company_map.tell_due' })).filter(env.isOn)
  let people = 0
  for (const orgId of due) {
    signal?.throwIfAborted()
    people += await tellOrganisation(env, orgId, signal)
  }
  return { organisations: due.length, people }
}

export const tellEnv = ({ db, now, flags, notifier }: AppDeps): TellEnv => ({ db, now, notifier, isOn: (orgId) => flags.isEnabled(COMPANY_MAP_FLAG, { orgId }) })

export function registerCompanyMapTellJob(registry: JobRegistry, envOf: () => TellEnv): void {
  if (registry.has(TELL_JOB)) return
  registry.register(TELL_JOB, {
    samplePayload: {},
    schedule: { everySeconds: TELL_EVERY_SECONDS },
    // the next minute goes on where this one ended
    maxAttempts: 1,
    async handler(_payload, ctx) {
      const { organisations, people } = await tellDue(envOf(), ctx.signal)
      if (organisations > 0) ctx.log.info('People were told what changed in the company map', { event: TELL_JOB, organisations, people })
    },
  })
}
