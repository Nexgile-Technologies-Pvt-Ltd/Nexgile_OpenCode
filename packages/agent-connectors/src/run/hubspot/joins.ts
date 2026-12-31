/**
 * What belongs together: records are joined and taken apart, with the words that the company has for it, such as "Decision maker".
 *
 * - https://developers.hubspot.com/docs/api-reference/latest/crm/associations/associate-records/guide
 * - The words: https://developers.hubspot.com/docs/api-reference/latest/crm/associations/associations-schema/guide
 */
import { BadInput } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { inAnswer, isText } from '../common.ts'
import type { AppFunction, PrepareParts } from '../index.ts'
import { namedBy, nameFrom, objectOf } from './kinds.ts'
import { sharedQuotes } from './offers.ts'
import { type Asks, CRM, LINKS, numberOf, readAll } from './shared.ts'

type Category = 'HUBSPOT_DEFINED' | 'USER_DEFINED' | 'INTEGRATOR_DEFINED'
interface Join { category: string; typeId: number; label: string | null }
/** "37" is one of HubSpot, "own-37" one of the company, and "app-37" one of a program: the same number can stand in each of the three. */
const BEFORE: ReadonlyArray<readonly [Category, string]> = [['HUBSPOT_DEFINED', ''], ['USER_DEFINED', 'own-'], ['INTEGRATOR_DEFINED', 'app-']]
const kindOf = ({ category, typeId }: Pick<Join, 'category' | 'typeId'>): string => `${BEFORE.find(([name]) => name === category)?.[1] ?? 'app-'}${inAnswer(typeId, 'the kind of a join')}`
function kindIn(value: Json | undefined): { associationCategory: Category; associationTypeId: number } {
  const [, before = '', id] = /^(own-|app-)?(\d{1,9})$/.exec(String(value)) ?? []
  if (id === undefined) throw new BadInput('"kind" has to be one of "list-kinds-of-join", such as 1 or own-37.')
  return { associationCategory: BEFORE.find(([, its]) => its === before)![0], associationTypeId: Number(id) }
}
/** The ones with a name of their own. HubSpot has one without a name for all that belongs together. */
const shown = (all: readonly Join[]): Json => all.filter(({ label }) => isText(label)).map((one) => ({ kind: kindOf(one), name: one.label! }))

interface Pair { object: string; record: string; toObject: string; toRecord: string }
const pairIn = ({ input }: Pick<PrepareParts, 'input'>): Pair & JsonObject => ({ object: objectOf(input.object), record: numberOf(input.record, 'record'), toObject: objectOf(input.toObject, 'toObject'), toRecord: numberOf(input.toRecord, 'toRecord') })
/** What stands in a quote that is shared stays as the customer sees it. */
async function isOpen(parts: Asks, { object, record, toObject, toRecord }: Pair): Promise<void> {
  const quotes = [...(object === 'quotes' ? [record] : []), ...(toObject === 'quotes' ? [toRecord] : [])]
  if (quotes.length > 0 && (await sharedQuotes(parts, quotes)).size > 0) throw new BadInput('This quote is shared, and the customer may be reading it. Take it back first with "take-quote-back".')
}
/** How the two belong together now. Null: they do not. */
async function joinOf({ ask }: Asks, pair: Pair): Promise<Join[] | null> {
  for (let after: string | undefined; ;) {
    const { value } = await ask({ method: 'GET', path: `${CRM}/{object}/{record}/associations/{toObject}`, query: { limit: 500, after: '${input.after}' } }, { ...pair, ...(after !== undefined && { after }) })
    const { results, paging } = value as unknown as { results: Array<{ toObjectId: string | number; associationTypes: Join[] }>; paging?: { next?: { after?: string } } }
    const found = results.find(({ toObjectId }) => String(toObjectId) === pair.toRecord)
    if (found) return found.associationTypes
    after = paging?.next?.after
    if (after === undefined) return null
  }
}

const join: AppFunction = async (parts) => {
  const pair = pairIn(parts)
  await isOpen(parts, pair)
  const before = await joinOf(parts, pair)
  const kind = parts.input.kind === undefined || parts.input.kind === null ? null : kindIn(parts.input.kind)
  const isSo = before !== null && (kind === null || before.some((one) => kindOf(one) === kindOf({ category: kind.associationCategory, typeId: kind.associationTypeId })))
  if (isSo) return { ...pair, kinds: shown(before), isNew: false }
  // to do it twice is to do it once
  if (kind === null) await parts.ask({ method: 'PUT', path: `${CRM}/{object}/{record}/associations/default/{toObject}/{toRecord}` }, pair, { mayRepeat: true })
  else {
    // "to keep that label while adding another label", all of them stand in the request
    const kept = (before ?? []).filter(({ label }) => label !== null).map(({ category, typeId }): JsonObject => ({ associationCategory: category, associationTypeId: typeId }))
    await parts.ask({ method: 'PUT', path: `${CRM}/{object}/{record}/associations/{toObject}/{toRecord}`, body: '${input.kinds}' }, { ...pair, kinds: [...kept, kind] }, { mayRepeat: true })
  }
  return { ...pair, kinds: shown((await joinOf(parts, pair)) ?? []), isNew: true }
}
const joined: AppFunction = async (parts) => {
  const pair = pairIn(parts)
  const now = await joinOf(parts, pair)
  const { kind } = parts.input
  return { found: now !== null && (!isText(kind) || now.some((one) => kindOf(one) === kind)) ? [{ ...pair, kinds: shown(now), isNew: true }] : [] }
}
const takeApart: AppFunction = async (parts) => {
  const pair = pairIn(parts)
  await isOpen(parts, pair)
  const before = await joinOf(parts, pair)
  if (before === null) return { ...pair, kinds: [], wasJoined: false }
  const { kind } = parts.input
  if (!isText(kind)) await parts.ask({ method: 'DELETE', path: `${CRM}/{object}/{record}/associations/{toObject}/{toRecord}` }, pair, { mayRepeat: true })
  else {
    const its = kindIn(kind)
    if (!before.some((one) => kindOf(one) === kind)) return { ...pair, kinds: [], wasJoined: false }
    await parts.ask({ method: 'POST', path: `${LINKS}/{object}/{toObject}/batch/labels/archive`, body: { inputs: [{ from: { id: '${input.record}' }, to: { id: '${input.toRecord}' }, types: ['${input.its}'] }] } }, { ...pair, its }, { mayRepeat: true })
  }
  return { ...pair, kinds: shown(isText(kind) ? before.filter((one) => kindOf(one) === kind) : before), wasJoined: true }
}
const apart: AppFunction = async (parts) => {
  const pair = pairIn(parts)
  const now = await joinOf(parts, pair)
  const { kind } = parts.input
  return { found: now === null || (isText(kind) && !now.some((one) => kindOf(one) === kind)) ? [{ ...pair, kinds: [], wasJoined: true }] : [] }
}

const listKinds: AppFunction = async ({ input, ask }) => {
  const { value } = await ask({ method: 'GET', path: `${LINKS}/{object}/{toObject}/labels` }, { object: objectOf(input.object), toObject: objectOf(input.toObject, 'toObject') })
  return { kinds: (value as unknown as { results: Join[] }).results.map((one) => ({ kind: kindOf(one), name: one.label, isOwn: one.category === 'USER_DEFINED' })) }
}
/** With the name of each, so that nobody has to read them one by one. */
const listJoined: AppFunction = async (parts) => {
  const { input, limit, ask } = parts
  const [object, record, toObject] = [objectOf(input.object), numberOf(input.record, 'record'), objectOf(input.toObject, 'toObject')]
  const found: Array<{ id: string; types: Join[] }> = []
  let hasMore = false
  for (let after: string | undefined; ;) {
    const { value } = await ask({ method: 'GET', path: `${CRM}/{object}/{record}/associations/{toObject}`, query: { limit: 500, after: '${input.after}' } }, { object, record, toObject, ...(after !== undefined && { after }) })
    const { results, paging } = value as unknown as { results: Array<{ toObjectId: string | number; associationTypes: Join[] }>; paging?: { next?: { after?: string } } }
    found.push(...results.map(({ toObjectId, associationTypes: types }) => ({ id: String(inAnswer(toObjectId, 'the number of a record')), types })))
    after = paging?.next?.after
    hasMore = after !== undefined
    if (!hasMore || found.length > limit) break
  }
  const named = await namedBy(parts, toObject)
  const some = found.slice(0, limit)
  const names = new Map((await readAll(parts, toObject, some.map(({ id }) => id), named)).map((one) => [one.id, nameFrom(one.properties, named)]))
  return { records: some.map(({ id, types }) => ({ record: id, name: names.get(id) ?? null, kinds: shown(types) })), ...((hasMore || found.length > limit) && { more: true }) }
}

export const RUN: Readonly<Record<string, AppFunction>> = { 'join-records': join, joined, 'take-records-apart': takeApart, apart, 'list-kinds-of-join': listKinds, 'list-joined-records': listJoined }
