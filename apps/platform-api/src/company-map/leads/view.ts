/**
 * ONE-5 (#2445): the fields of a thing as somebody sees them on the page of the map: which system leads for each, in how many records the systems do not say the same, what a program proposes, and for
 * whoever answers for the thing the records themselves. Deciding is a change of the entry, which somebody else approves (../service.ts), so nothing here writes into the map.
 *
 * A number is for those alone who may read each of its systems as a whole. Nobody else hears that there is one, or why there is none.
 */
import { proposeLeading } from '@nexgile/agent-ontology/across'
import type { AskableTable } from '@nexgile/agent-spec/asked'
import { isKept } from '@nexgile/agent-spec/meanings'
import type { FieldDiffers } from '@nexgile/data-across/differ'
import type { OrgTx } from '@nexgile/db'
import type { MAP_LEADS_ROUTES, MapFieldDifferences, MapSystem, MapThingField, MapThingFields } from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import { EVERYTHING, mayApprove, mayWrite } from '../access.ts'
import { askerNow, placeFor } from '../across/ask.ts'
import { nameOfPart } from '../across/beside.ts'
import { type EntryToAsk, mapOf } from '../across/map.ts'
import { countingEntries, seenEntries, seenEntry } from '../counting.ts'
import { memberNamed } from '../people.ts'
import { readTexts } from '../store.ts'
import { wantCounts } from '../watch/store.ts'
import type { WatchEnv } from '../watch/env.ts'
import { isBeside, leadsIn } from './count.ts'
import { orderThing } from './jobs.ts'
import { lookNow, type LookOptions, type NoLook } from './look.ts'
import { isOfNow } from './say.ts'
import { askFields, fieldCounts } from './store.ts'
import { isStillTheirs, type Looker, objectsIn, type Readable, readableIn, readerOf, readsField, type ThingHere, thingFor } from './thing.ts'

/** Somebody waits for the list. */
const WHOLE_MS = 30_000
const LIST_MS = 55_000

/** The thing as they see it now, and as it counts. Throws 404 when there is none for them. */
async function seen(env: WatchEnv, tx: OrgTx, who: Looker, entryId: string) {
  const key = { kind: 'thing', id: entryId } as const
  const now = env.now()
  const own = await seenEntry(tx, who, key)
  if (!own) throw new ApiError('not_found')
  const [counts] = (await countingEntries(tx, who, { now, keys: [key] })).entries
  // one that nobody has approved yet has its fields all the same, and no number
  const entries: EntryToAsk[] = counts
    ? (await countingEntries(tx, who, { now, keys: [key, ...objectsIn(counts.content)] })).entries
    : (await seenEntries(tx, who, [key, ...objectsIn(own.content)])).map(({ kind, id, title, content }) => ({ kind, id, title, content, digest: '', more: true, missing: [] }))
  const { askable } = mapOf(who, { version: null, entries })
  return { own, counts: counts ?? null, askable, table: askable.tables.find((one) => one.id === entryId && one.thing) ?? null }
}

export async function fieldsView(env: WatchEnv, tx: OrgTx, who: Looker, entryId: string): Promise<MapThingFields> {
  const { own, counts, askable, table } = await seen(env, tx, who, entryId)
  const { owner } = own.content
  const responsible = typeof owner === 'string' && owner.startsWith('person:') ? await memberNamed(tx, owner) : null
  const answersFor = mayWrite(who) || mayApprove(who) || responsible?.id === who.userId
  const view: MapThingFields = {
    entryId, counts: counts !== null, systems: [], fields: [], counted: null, isCounting: false, why: null, responsible: responsible?.name ?? null, may: { decide: mayWrite(who) && !own.more, count: false, list: false },
  }
  if (!table) return view
  const { parts } = table.thing!
  const names = new Map<string, { row: { name: string } }>()
  for (const { table: { connection } } of parts) if (!names.has(connection)) { const { row } = await placeFor(env.data, tx, connection, who); if (row) names.set(connection, { row }) }
  const here = await readableIn(env.data, tx, who, table)
  const count = counts ? ((await fieldCounts(tx, [entryId])).get(entryId) ?? null) : null
  const numbers = count && (await isOfNow(tx, entryId, count)) ? count.numbers : null
  // of a thing that is cut for them they hear nothing about what was counted
  const isWhole = !own.more && parts.every(({ table: { id } }) => here.columnsOf(id) !== null)
  const waits = own.more || !counts ? null : leadsIn(own)
  const fields = Object.keys(table.fields).flatMap((field) => fieldView(table, here, field, numbers?.fields.find((one) => one.field === field) ?? null, waits) ?? [])
  return {
    ...view, fields, systems: parts.map(({ name }) => ({ part: name, name: nameOfPart(askable, names, name, entryId) })),
    counted: numbers && isWhole ? { at: count!.countedAt!.toISOString(), things: numbers.things, part: numbers.part } : null,
    isCounting: isWhole && count !== null && (count.askedAt !== null || (count.numbers === null && count.why === null)), why: isWhole ? (count?.why ?? null) : null,
    may: { ...view.may, count: mayWrite(who) && counts !== null && isWhole, list: answersFor && counts !== null },
  }
}

/** Null: a field of the key, about which nobody has to decide. */
function fieldView(table: AskableTable, here: Readable, field: string, found: FieldDiffers | null, waits: Record<string, string> | null): MapThingField | null {
  const { parts, from, shared, open, elsewhere } = table.thing!
  const { part: first, field: own } = from[field]!
  if (parts.find(({ name }) => name === first)!.key.fields.includes(own)) return null
  const all = (shared[field] ?? []).map(({ part }) => part)
  const state = elsewhere.includes(field) ? 'elsewhere' : all.length < 2 ? 'only' : Object.hasOwn(open, field) ? 'open' : 'decided'
  const leading = state === 'decided' ? first : null
  const numbers = found && state !== 'elsewhere' && isBeside(found, leading) && readsField(table, here, field, Object.keys(found.parts)) ? found : null
  const written = waits?.[field] ?? null
  const kept = (shared[field] ?? []).flatMap(({ part, field: name }) => (isKept(parts.find((one) => one.name === part)!.table.fields[name]) ? [part] : []))
  return {
    field, title: table.fields[field]?.title ?? field, parts: [first, ...all.filter((part) => part !== first)], state,
    ...(waits !== null && all.length > 1 && state !== 'elsewhere' && written !== leading && { waits: written }),
    ...(state !== 'elsewhere' && kept.length > 0 && kept.length < all.length && { kept }),
    numbers: numbers && { compared: numbers.compared, differ: numbers.differ, spelling: numbers.spelling, apart: numbers.apart, empty: numbers.parts[first]?.missing ?? 0 },
    proposal: state === 'open' || state === 'decided' ? proposeLeading({ parts: all, leading: parts[0]!.name }, numbers) : null,
  }
}

/** Somebody wants new numbers. They are counted at once, in the name of whoever is responsible. */
export async function countAgain(env: WatchEnv, tx: OrgTx, who: Looker, entryId: string): Promise<void> {
  const { may } = await fieldsView(env, tx, who, entryId)
  if (!may.count) throw new ApiError('conflict', 'Nobody can count this now: it needs an approved thing, and all of its systems open for you.')
  const key = { kind: 'thing', id: entryId } as const
  const [text] = await readTexts(tx, EVERYTHING, { keys: [key] })
  const at = new Date(env.now())
  if (text) await wantCounts(tx, [{ key, digest: text.digest }], at)
  if (await askFields(tx, entryId, at)) await orderThing(env, tx, entryId, at)
}

type ListBody = z.output<(typeof MAP_LEADS_ROUTES)['companyMap.leads.list']['body']>
/** The records of which the systems say two things, read now with the rights of this person and kept nowhere. */
export async function listDifferences(env: WatchEnv, orgId: string, userId: string, { entryId, field }: { entryId: string; field: string }, { kinds, most }: ListBody, outside: AbortSignal, options: Pick<LookOptions, 'own' | 'most'> = {}): Promise<MapFieldDifferences> {
  const begun = await env.db.withOrg(orgId, async (tx) => {
    const who = await lookerNow(tx, userId)
    const view = await fieldsView(env, tx, who, entryId)
    if (!view.may.list) throw new ApiError('forbidden', 'The records are for those who write or approve in the company map, and for whoever is responsible for this thing.')
    const own = view.fields.find((one) => one.field === field)
    const thing = own && own.parts.length > 1 ? await thingFor(env.data, tx, who, entryId) : null
    if (!own || !thing) throw new ApiError('not_found')
    return { thing, reader: readerOf(tx, who), own, systems: view.systems }
  }, { name: 'company_map.differences' })
  const { thing, reader, own, systems } = begun
  const signal = AbortSignal.any([outside, AbortSignal.timeout(LIST_MS)])
  const found = await lookNow(env.data, reader, thing, { title: `The records that differ: ${own.title}`, list: { field, kinds, most }, wholeMs: WHOLE_MS, ...options }, signal).catch((error: unknown) => {
    if (!outside.aborted && signal.aborted) return { ok: false, why: 'limit', message: null, part: null } as const
    throw error
  })
  // the right to it can be gone since. What was read is for nobody then
  await env.db.withOrg(orgId, async (tx) => {
    const who = await lookerNow(tx, userId)
    if (!(await fieldsView(env, tx, who, entryId)).may.list || !isStillTheirs(thing, await thingFor(env.data, tx, who, entryId), found.ok ? found.parts : [])) throw new ApiError('forbidden')
  }, { name: 'company_map.differences_still' })
  const head = { leads: own.state === 'decided' ? own.parts[0]! : null, at: new Date(env.now()).toISOString() }
  if (!found.ok) return { ...head, parts: [], all: 0, items: [], part: null, why: { reason: found.why, said: saidBy(found, thing, systems) } }
  const { list, fields } = found.looked
  // the system that leads the thing is read for its key, also when it has not got this field
  const places = found.parts.flatMap((part, at) => (Object.hasOwn(fields[0]?.parts ?? {}, part) ? [{ part, at }] : []))
  return {
    ...head, parts: places.map(({ part }): MapSystem => systems.find((one) => one.part === part) ?? { part, name: part }), all: list?.all ?? 0, part: found.part, why: null,
    items: (list?.items ?? []).map(({ key, label, said, values, newest }) => ({ key, label, is: said, values: places.map(({ at }) => values[at] ?? null), newest })),
  }
}
/** One sentence that names the system, by the name that stands on the page already, and what it says. */
function saidBy({ why, message, part }: NoLook, { table, columnsOf }: ThingHere, systems: readonly MapSystem[]): string | null {
  const nameOf = (one: string): string => systems.find(({ part }) => part === one)?.name ?? one
  if (why !== 'nothing') return message === null || part === null ? message : `"${nameOf(part)}" gave no answer. ${message}`
  const gone = table.thing!.parts.find(({ table: { id } }) => columnsOf(id) === null)
  return gone ? `"${nameOf(gone.name)}" shows no table "${gone.table.place}" now. It was renamed or taken out, or somebody has to check this source again.` : null
}
async function lookerNow(tx: OrgTx, userId: string): Promise<Looker> {
  const who = await askerNow(tx, { userId })
  if (!who) throw new ApiError('forbidden')
  return { ...who, isPerson: true }
}
