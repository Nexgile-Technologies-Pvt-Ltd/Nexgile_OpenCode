/**
 * Who has a record: up to 200 of them change hands at once, each with a result of its own, and can be given back. And leads get the person or the
 * queue that the rules of the company name.
 *
 * - https://developer.salesforce.com/docs/atlas.en-us.api_rest.meta/api_rest/resources_composite_sobjects_collections_update.htm
 * - https://developer.salesforce.com/docs/atlas.en-us.api_action.meta/api_action/actions_obj_apply_lead_assignment_rules.htm
 *
 * Who had each one before the first try is written down. So a second try knows what it has done itself, and no record changes hands twice.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput, NotAllowed, NotDone, NotYet } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { inAnswer, isText, stillComing, textOrNull } from '../common.ts'
import type { AppFunction, FunctionParts, PrepareParts } from '../index.ts'
import type { Show, ShownBefore } from '../shown.ts'
import { kindOfId, NAMES } from './kinds.ts'
import { seenOf } from './letters.ts'
import { idsIn, many, MOST_AT_ONCE, noneDone } from './many.ts'
import { among, idOf, isSameId, listOf, rowsOf } from './records.ts'

type Parts = Pick<PrepareParts, 'ask' | 'fields'>
const short = (id: string): string => id.slice(0, 15)

interface Owned { id: string; kind: string; name: string; owner: string; ownerName: string | null; isConverted: boolean; changedAt: string }
/** "cannot have more than 10 chunks in a single operation": records of one kind stand together, and are one of them. */
const MOST_KINDS = 10
/** Those that are there, by the first 15 signs of their numbers, which mean the same in both forms. `null`: a kind that belongs to nobody, or only together with another record. */
async function ownedIn(parts: Parts, ids: readonly string[], what: string): Promise<Map<string, Owned | null>> {
  const byKind = Map.groupBy(ids, (id) => id.slice(0, 3))
  if (byKind.size > MOST_KINDS) throw new BadInput(`"${what}" has records of more than ${MOST_KINDS} kinds. Do it in parts.`)
  const found = new Map<string, Owned | null>()
  for (const [signs, some] of byKind) {
    const kind = await kindOfId(parts, signs)
    if (kind === undefined) continue
    const columns = await seenOf(parts, kind, [...NAMES, 'OwnerId', 'LastModifiedDate', ...(kind === 'Lead' ? ['IsConverted'] : [])])
    if (!columns.includes('OwnerId')) { for (const id of some) found.set(short(id), null); continue }
    const [name] = columns.filter((one) => NAMES.includes(one))
    for (const row of await rowsOf(parts, `SELECT ${[...new Set(['Id', ...(name === undefined ? [] : [name]), ...columns.filter((one) => !NAMES.includes(one))])].join(', ')}, Owner.Name FROM ${kind} WHERE ${among('Id', some)}`)) {
      const owner = row.Owner as JsonObject | null
      const id = String(inAnswer(row.Id, 'the number of a record'))
      found.set(short(id), { id, kind, name: name !== undefined && isText(row[name]) ? row[name] : id, owner: String(inAnswer(row.OwnerId, 'the number of the one who has a record')), ownerName: isText(owner?.Name) ? owner.Name : null, isConverted: row.IsConverted === true, changedAt: String(row.LastModifiedDate ?? '') })
    }
  }
  return found
}
/** People and queues by their numbers. Whoever is not there, or has left, gets nothing. */
async function takersIn(parts: Parts, ids: readonly string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>()
  const some = (signs: string): string[] => ids.filter((id) => id.startsWith(signs))
  const odd = ids.find((id) => !id.startsWith('005') && !id.startsWith('00G'))
  if (odd !== undefined) throw new BadInput(`"${odd}" in "owner" is neither a person nor a queue. "find-colleagues" and "list-queues" have their numbers.`)
  if (some('005').length > 0) for (const { Id, Name, IsActive } of await rowsOf(parts, `SELECT Id, Name, IsActive FROM User WHERE ${among('Id', some('005'))}`)) {
    if (IsActive === false) throw new BadInput(`"${String(Name ?? Id)}" cannot sign in to Salesforce any more, so nothing can be handed over to them.`)
    names.set(short(String(Id)), textOrNull(Name) ?? String(Id))
  }
  if (some('00G').length > 0) for (const { Id, Name } of await rowsOf(parts, `SELECT Id, Name FROM Group WHERE Type = 'Queue' AND ${among('Id', some('00G'))}`)) names.set(short(String(Id)), textOrNull(Name) ?? String(Id))
  const missing = ids.find((id) => !names.has(short(id)))
  if (missing !== undefined) throw new BadInput(`Salesforce has nobody with the number ${missing}, or the account of the connection may not see them.`)
  return names
}

interface Wanted { id: string; to: string }
function wantedIn({ records }: JsonObject): Wanted[] {
  const all = listOf<{ record: Json; owner: Json }>(records).map(({ record, owner }) => ({ id: idOf(record, 'record'), to: idOf(owner, 'owner') }))
  if (all.length === 0) throw new BadInput('"records" is empty.')
  const once = new Map<string, Wanted>()
  for (const one of all) {
    const there = once.get(short(one.id))
    if (there && !isSameId(there.to, one.to)) throw new BadInput(`${one.id} stands in "records" twice, for two different people.`)
    once.set(short(one.id), one)
  }
  if (once.size > MOST_AT_ONCE) throw new BadInput(`"records" has more than ${MOST_AT_ONCE} of them. Do it in parts.`)
  return [...once.values()]
}

const NOT_THERE = 'It is not there, or the account of the connection may not see it.'
const NO_OWNER = 'A record of this kind belongs to nobody by itself.'
const CONVERTED = 'This lead has become a customer, and nobody can change it any more.'
/** What a person sees: which records, who gets them, and which stay where they are. */
const showHandOver: Show = async (parts) => {
  const wanted = wantedIn(parts.input)
  const takers = await takersIn(parts, [...new Set(wanted.map(({ to }) => to))])
  const there = await ownedIn(parts, wanted.map(({ id }) => id), 'records')
  const leftOut: NonNullable<ShownBefore['leftOut']> = []
  const going = wanted.flatMap(({ id, to }) => {
    const one = there.get(short(id))
    const why = one === undefined ? 'not_there' : one === null ? 'not_allowed' : one.isConverted ? 'closed' : isSameId(one.owner, to) ? 'is_so_already' : null
    if (why === null) return [{ ...one!, to: takers.get(short(to))! }]
    leftOut.push({ name: one?.name ?? id, why })
    return []
  })
  if (going.length === 0) throw new BadInput('None of these records can change hands: they are not there, or belong to the right person already.')
  const counts = Map.groupBy(going, ({ to }) => to)
  return { parts: going.map(({ name, kind, to }) => ({ to: `${name} (${kind})`, title: to })), records: going.length, leftOut, facts: [...counts].map(([to, some]) => ({ kind: 'goes_to' as const, value: `${to}: ${some.length}` })) }
}

/** Who had them before, by the places in the list: 200 numbers of 18 signs would be too long for what can be written down. */
type Before = Record<string, number[]>
const MOST_OWNERS = 100
function beforeOf(owners: ReadonlyArray<string | null>): Before {
  const before: Before = {}
  for (const [at, owner] of owners.entries()) if (owner !== null) (before[owner] ??= []).push(at)
  if (Object.keys(before).length > MOST_OWNERS) throw new BadInput(`These records belong to more than ${MOST_OWNERS} different people today. Do it in parts.`)
  return before
}
const ownersIn = (before: Before): Map<number, string> => new Map(Object.entries(before).flatMap(([owner, places]) => places.map((at) => [at, owner] as const)))

interface Moved { record: string; kind: string; name: string; from: string; to: string; toName: string | null }
interface Refused { record: string; name: string; why: string }

/** They change hands all at once. `back`: only those that still have the owner whom we gave them. */
async function moved(parts: FunctionParts, wanted: ReadonlyArray<Wanted & { from?: string }>, what: string, names: ReadonlyMap<string, string> = new Map()): Promise<{ handedOver: Moved[]; isAlready: string[]; refused: Refused[] }> {
  const { known, writeDown, now } = parts
  const there = await ownedIn(parts, wanted.map(({ id }) => id), what)
  const rows = wanted.map(({ id }) => there.get(short(id)))
  const before = (known?.before as Before | undefined) ?? beforeOf(rows.map((one) => one?.owner ?? null))
  const had = ownersIn(before)
  const result = { handedOver: [] as Moved[], isAlready: [] as string[], refused: [] as Refused[] }
  const is = (at: number): Moved => ({ record: rows[at]!.id, kind: rows[at]!.kind, name: rows[at]!.name, from: had.get(at)!, to: wanted[at]!.to, toName: names.get(short(wanted[at]!.to)) ?? null })
  const open: number[] = []
  for (const [at, one] of rows.entries()) {
    const { id, to, from } = wanted[at]!
    const no = (why: string): void => { result.refused.push({ record: id, name: one?.name ?? id, why }) }
    if (one === undefined) no(NOT_THERE)
    else if (one === null) no(NO_OWNER)
    else if (isSameId(had.get(at), to)) result.isAlready.push(one.id)
    else if (isSameId(one.owner, to)) result.handedOver.push(is(at))
    else if (one.isConverted) no(CONVERTED)
    else if (from !== undefined && !isSameId(one.owner, from)) no(`${one.ownerName ?? 'Somebody else'} has it by now.`)
    else open.push(at)
  }
  if (open.length === 0) return result
  // what was sent a moment ago can still arrive, and whoever gets a record may hear of it each time
  const comes = known ? stillComing(now(), known.since) : 0
  if (comes > 0) throw new NotYet('Its answer was lost, and nobody can say yet which records have changed hands.', comes)
  await writeDown({ before, since: now().toISOString() } as unknown as JsonObject)
  const byKind = open.toSorted((a, b) => rows[a]!.kind.localeCompare(rows[b]!.kind) || a - b)
  const results = await many(parts, 'PATCH', byKind.map((at) => ({ attributes: { type: rows[at]!.kind }, Id: rows[at]!.id, OwnerId: wanted[at]!.to })), false)
  if (result.handedOver.length === 0) noneDone(results)
  const isDone = new Map(byKind.map((at, index) => [at, results[index]!]))
  for (const at of open) {
    const { isDone: isOver, why } = isDone.get(at)!
    if (isOver) result.handedOver.push(is(at))
    else result.refused.push({ record: rows[at]!.id, name: rows[at]!.name, why: why || 'Salesforce does not say why.' })
  }
  const place = new Map(wanted.map(({ id }, at) => [short(id), at]))
  for (const some of [result.handedOver, result.refused]) some.sort((a, b) => place.get(short(a.record))! - place.get(short(b.record))!)
  return result
}
const handOver: AppFunction = async (parts) => {
  const wanted = wantedIn(parts.input)
  return (await moved(parts, wanted, 'records', await takersIn(parts, [...new Set(wanted.map(({ to }) => to))]))) as unknown as Json
}
/** Each goes back to whoever had it, unless somebody has given it to another person since then. */
const giveBack: AppFunction = async (parts) => {
  const all = listOf<{ record: Json; from: Json; to: Json }>(parts.input.handedOver).map(({ record, from, to }) => ({ id: idOf(record, 'record'), to: idOf(from, 'from'), from: idOf(to, 'to') }))
  if (all.length === 0) return { givenBack: [], refused: [] }
  if (all.length > MOST_AT_ONCE) throw new BadInput(`"handedOver" has more than ${MOST_AT_ONCE} records. Do it in parts.`)
  const { handedOver, isAlready, refused } = await moved(parts, all, 'handedOver')
  return { givenBack: [...handedOver.map(({ record }) => record), ...isAlready], refused } as unknown as Json
}

// ── The rules for leads ─────────────────────────────────────────────────────────────────────

/** "can process up to 20 lead records at a time" */
const LEADS_AT_ONCE = 20
/** `before`: whose they were. `step`: which twenty were sent, with the time of the last change of each before that, in seconds. */
interface Way { before: Before; refused: Record<string, number[]>; step: { from: number; since: string; changed: Array<number | null> } | null }
const seconds = (time: string): number | null => (Number.isNaN(Date.parse(time)) ? null : Math.floor(Date.parse(time) / 1_000))
const byRules: AppFunction = async (parts) => {
  const { ask, known, writeDown, now, input } = parts
  const ids = idsIn(input.leads, 'leads')
  const odd = ids.find((id) => !id.startsWith('00Q'))
  if (odd !== undefined) throw new BadInput(`"${odd}" in "leads" is no lead: the number of a lead begins with 00Q.`)
  const first = await ownedIn(parts, ids, 'leads')
  const way: Way = known ? structuredClone(known as unknown as Way) : { before: beforeOf(ids.map((id) => first.get(short(id))?.owner ?? null)), refused: {}, step: null }
  const refuse = (at: number, why: string): void => { (way.refused[startOf(why, 200)] ??= []).push(at) }
  if (!known) for (const [at, id] of ids.entries()) { const one = first.get(short(id)); if (!one) refuse(at, NOT_THERE); else if (one.isConverted) refuse(at, CONVERTED) }
  const isOut = (): Set<number> => new Set(Object.values(way.refused).flat())
  const send = (some: readonly number[]) => ask(
    { method: 'POST', path: '/actions/standard/invocableApplyLeadAssignmentRules', body: { inputs: '${input.inputs}' } }, { inputs: some.map((at) => ({ leadId: ids[at]! })) },
    { takes: [400], hasDone: (value) => !Array.isArray(value) || value.some((one) => (one as { isSuccess?: boolean }).isSuccess === true) },
  )
  let isAllowed = true
  const whyOf = (value: Json | undefined): string | null => {
    const all = value as Array<{ isSuccess?: boolean; errors?: Array<{ statusCode?: string; message?: string }> | null; message?: string }>
    if (!Array.isArray(all)) throw new TypeError('no results')
    const wrong = all.find(({ isSuccess }) => isSuccess !== true)
    if (wrong?.errors?.[0]?.statusCode?.startsWith('INSUFFICIENT_ACCESS')) isAllowed = false
    return wrong ? (wrong.errors?.[0]?.message ?? wrong.message ?? 'Salesforce does not say why.') : null
  }
  for (let from = way.step?.from ?? 0; from < ids.length; from += LEADS_AT_ONCE) {
    const out = isOut()
    let some = ids.slice(from, from + LEADS_AT_ONCE).flatMap((_, index) => (out.has(from + index) ? [] : [from + index]))
    const { step } = way
    if (step) {
      // one that has changed since then has been through the rules, and does not go there again: a rule can take the next person each time
      some = some.filter((at) => seconds(first.get(short(ids[at]!))?.changedAt ?? '') === step.changed[at - from])
      const comes = stillComing(now(), step.since)
      if (some.length > 0 && comes > 0) throw new NotYet('Its answer was lost, and nobody can say yet which leads have been through the rules.', comes)
    }
    way.step = null
    if (some.length === 0) continue
    const changed = ids.slice(from, from + LEADS_AT_ONCE).map((id) => seconds(first.get(short(id))?.changedAt ?? ''))
    await writeDown({ ...way, step: { from, since: now().toISOString(), changed } } as unknown as JsonObject)
    const why = whyOf((await send(some)).value)
    // all of them or none: which one stands in the way is only known when each goes alone
    if (why !== null && some.length === 1) refuse(some[0]!, why)
    else if (why !== null) for (const at of some) { const its = whyOf((await send([at])).value); if (its !== null) refuse(at, its) }
  }
  const out = isOut()
  if (out.size === ids.length) throw isAllowed ? new NotDone(Object.keys(way.refused)[0]!) : new NotAllowed(Object.keys(way.refused)[0]!)
  const now_ = await ownedIn(parts, ids, 'leads')
  const had = ownersIn(way.before)
  const handedOver: Moved[] = []
  const stays: string[] = []
  for (const [at, id] of ids.entries()) {
    const one = now_.get(short(id))
    if (out.has(at) || !one) continue
    if (isSameId(one.owner, had.get(at))) stays.push(one.id)
    else handedOver.push({ record: one.id, kind: one.kind, name: one.name, from: had.get(at)!, to: one.owner, toName: one.ownerName })
  }
  return { handedOver, stays, refused: Object.entries(way.refused).flatMap(([why, places]) => places.map((at) => ({ at, record: ids[at]!, name: first.get(short(ids[at]!))?.name ?? ids[at]!, why }))).sort((a, b) => a.at - b.at).map(({ at: _, ...one }) => one) } as unknown as Json
}

export const RUN: Readonly<Record<string, AppFunction>> = { 'hand-over-records': handOver, 'give-records-back': giveBack, 'assign-lead-by-rules': byRules }
export const SHOW: Readonly<Record<string, Show>> = { 'hand-over': showHandOver }
