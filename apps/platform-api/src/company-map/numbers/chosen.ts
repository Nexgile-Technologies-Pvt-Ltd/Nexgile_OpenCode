/**
 * The numbers of the company map that a token may ask (USE-9 #2473, `api_token_numbers`; docs/cloud/company-map-as-code.md).
 *
 * A person chooses them, out of those that they may ask themselves. The token asks in the name of this person, with the rights that they have at that moment. What a number adds up, and out of
 * which sources, is kept with the choice: a number that somebody makes of something else later is not the one that this person agreed to.
 */
import type { OrgTx } from '@nexgile/db'
import type { ApiTokenNumberChoice, ApiTokenNumbers } from '@nexgile/platform-client'
import { memberAllows } from '../../authz/policy.ts'
import type { DataEnv } from '../../data-connections/env.ts'
import { seesWhole } from '../../data-connections/rows-of-person.ts'
import { ApiError } from '../../http/errors.ts'
import type { Viewer } from '../access.ts'
import { askerNow, placeFor } from '../across/ask.ts'
import { openMap } from '../across/map.ts'
import { tableOf } from '../matches/lists.ts'
import { endUse, reportUse } from '../versions/uses.ts'
import { type NumberOffer, offersOf } from './offers.ts'

export interface ChosenNumber {
  id: string
  /** The fields by which the token may split it. */
  by: string[]
  /** What it was made of then (`NumberOffer.adds`). */
  adds: string[]
}
export interface Chosen {
  numbers: ChosenNumber[]
  /** In whose name the token asks. Null: nobody has chosen any. */
  chosenBy: string | null
}

/** In their order. None once the token was revoked. */
export async function chosenOf(tx: OrgTx, tokenId: string, now: number): Promise<Chosen> {
  const rows = await tx.named('company_map.token_numbers')<ChosenNumber & { chosenBy: string }>`
    select n.number_id as id, to_jsonb(n.split_by) as by, to_jsonb(n.adds) as adds, n.named_by as "chosenBy" from api_token_numbers n join api_tokens t on t.org_id = n.org_id and t.id = n.token_id
    where n.org_id = ${tx.orgId} and n.token_id = ${tokenId} and t.revoked_at is null and t.expires_at > ${new Date(now)} order by n.number_id`
  return { numbers: rows.map(({ id, by, adds }) => ({ id, by, adds })), chosenBy: rows[0]?.chosenBy ?? null }
}

/** Whoever asks for a number, as the map and the sources know them. */
export type NumberAsker = Viewer & { userId: string; manages: boolean }
/** With the rights of this moment. Null: they may not ask. */
export async function numberAsker(tx: OrgTx, userId: string): Promise<NumberAsker | null> {
  const who = await askerNow(tx, { userId })
  return who && memberAllows(who.standing, 'company_map.read') ? who : null
}

/** Whether a number is made of something that was not in it when it was chosen. */
export const grew = (offer: Pick<NumberOffer, 'adds'>, { adds }: Pick<ChosenNumber, 'adds'>): boolean => offer.adds.some((one) => !adds.includes(one))

export const GREW = (title: string): string => `"${title}" adds up something else than when it was chosen for this token, so the token does not get it. Somebody has to look at it and choose it anew, with Numbers beside the token.`
export const NOT_THERE = 'This number does not count in the company map now, or whoever chose it for this token may not ask its sources.'
const NO_SPLIT = (title: string, by: string): string => `"${title}" cannot be split by ${by} any more.`
export const PRIVATE = (by: string): string => `Each line would stand for one thing or one person by ${by}, and no token gets that. Choose a field that many of them share, such as a region.`

/** Why no token gets a value of this number, as far as it is known before its sources are asked. One place for a whole list: each source is looked at once. */
export function tokensOf(env: DataEnv, tx: OrgTx, who: NumberAsker, map: Awaited<ReturnType<typeof openMap>>): (offer: NumberOffer) => Promise<string | null> {
  const places = new Map<string, ReturnType<typeof placeFor>>()
  const known = new Map<string, Promise<string | null>>()
  const tables = new Map(map.askable.tables.flatMap((table) => (table.thing ? table.thing.parts.map((part) => [part.table.id, part.table] as const) : [[table.id, table] as const])))
  const look = async (object: string): Promise<string | null> => {
    const { connection, place, title } = tables.get(object)!
    if (!places.has(connection)) places.set(connection, placeFor(env, tx, connection, who))
    const { row, name } = await places.get(connection)!
    if (row === null) return name
    if (row.rowRules.by === 'everyone' || seesWhole(row.rowRules, await tableOf(tx, row, { table: place }), { manages: false })) return null
    return `In "${name}", each person sees their own rows of "${title}". A token is no person, so it gets nothing that is worked out of them.`
  }
  return async ({ objects }) => {
    for (const object of objects) {
      if (!known.has(object)) known.set(object, look(object))
      const why = await known.get(object)!
      if (why !== null) return why
    }
    return null
  }
}

/** What a person has chosen for a token that is made or changed in this transaction. Throws with every mistake, each at its place in the body. */
export async function chooseNumbers(env: DataEnv, tx: OrgTx, { tokenId, userId, choices }: { tokenId: string; userId: string; choices: readonly ApiTokenNumberChoice[] }): Promise<void> {
  const who = await numberAsker(tx, userId)
  if (!who) throw new ApiError('forbidden', 'Only somebody who may ask the databases of the organisation chooses numbers for a token.')
  const at = new Date(env.now())
  const map = await openMap(tx, who, at)
  const offers = offersOf(map)
  const whyNot = tokensOf(env, tx, who, map)
  const problems: Array<{ path: string; message: string }> = []
  const chosen: ChosenNumber[] = []
  for (const [index, { id, by = [] }] of choices.entries()) {
    const path = `body.numbers[${index}]`
    const offer = offers.get(id)
    if (!offer) { problems.push({ path: `${path}.id`, message: `is no number that counts in the company map and that you may ask: ${id}` }); continue }
    const why = await whyNot(offer)
    if (why !== null) problems.push({ path: `${path}.id`, message: `is no number for a token. ${why}` })
    for (const [place, one] of by.entries()) {
      const split = offer.splits.find((known) => known.by === one)
      if (!split) problems.push({ path: `${path}.by[${place}]`, message: `is no field by which "${offer.title}" can be split` })
      else if (split.isPrivate) problems.push({ path: `${path}.by[${place}]`, message: `is no field for a token. ${PRIVATE(one)}` })
    }
    chosen.push({ id, by: [...by], adds: [...offer.adds] })
  }
  if (problems.length > 0) throw new ApiError('validation_failed', undefined, { details: problems })
  await tx.named('company_map.token_numbers_clear')`delete from api_token_numbers where org_id = ${tx.orgId} and token_id = ${tokenId}`
  await tx.named('company_map.token_numbers_choose')`
    insert into api_token_numbers (org_id, token_id, number_id, split_by, adds, named_by, named_at)
    select ${tx.orgId}, ${tokenId}, c->>'id', array(select jsonb_array_elements_text(c->'by')), array(select jsonb_array_elements_text(c->'adds')), ${userId}, ${at} from jsonb_array_elements((${{ chosen }}::jsonb)->'chosen') c`
  await reportUse(tx, { part: 'program', id: tokenId, entries: chosen.map(({ id }) => ({ kind: 'number', id })), version: null, at })
}

/** A token that does not work any more uses nothing. */
export const tokenIsOver = (tx: OrgTx, tokenId: string): Promise<void> => endUse(tx, 'program', tokenId)

/** The numbers of a token for somebody who looks after it. What is not for them has no title: that it is there stands on their own token, and nothing else is said. */
export async function numbersOfToken(env: DataEnv, tx: OrgTx, tokenId: string, looks: NumberAsker | null): Promise<ApiTokenNumbers> {
  const { numbers, chosenBy } = await chosenOf(tx, tokenId, 0)
  if (chosenBy === null) return { numbers: [], chosenBy: null }
  const at = env.now()
  const asker = await numberAsker(tx, chosenBy)
  const map = asker && (await openMap(tx, asker, at))
  const offers = map && offersOf(map)
  const whyNot = asker && map && tokensOf(env, tx, asker, map)
  const seen = !looks || looks.userId === chosenBy ? offers : offersOf(await openMap(tx, looks, at))
  const [person] = await tx.named('company_map.token_numbers_by')<{ name: string | null }>`select display_name as name from users where id = ${chosenBy}`
  const all: ApiTokenNumbers['numbers'] = []
  for (const one of numbers) {
    const offer = offers?.get(one.id)
    const title = (looks && seen?.get(one.id)?.title) ?? null
    const gone = offer && one.by.find((by) => !offer.splits.some((split) => split.by === by && !split.isPrivate))
    const why = !asker ? 'Whoever chose the numbers of this token may not ask the databases any more, or has left. Somebody has to choose them anew.'
      : !offer || title === null ? NOT_THERE : grew(offer, one) ? GREW(offer.title) : (await whyNot!(offer)) ?? (gone === undefined ? null : NO_SPLIT(offer.title, gone))
    all.push({ id: one.id, title, by: one.by, why })
  }
  return { numbers: all, chosenBy: { userId: chosenBy, displayName: person?.name ?? null } }
}
