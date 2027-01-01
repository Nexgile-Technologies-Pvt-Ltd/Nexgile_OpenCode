/**
 * Counts for a thing of the map in how many records its systems do not say the same of a field (ONE-5, #2445; docs/agents/who-counts.md). It is done when a thing is new, when its systems, its key or
 * one of its tables says something else, when a person wants it, and once a week. Each night somebody looks whether one of these is so, which asks no source.
 *
 * It is counted in the name of the person in whose name its keys are counted (../watch/count.ts): who is responsible for it, or else who approved it, as far as they get every row of its systems.
 * Kept are numbers alone.
 */
import type { OrgTx } from '@nexgile/db'
import { nextNight } from '../matches/store.ts'
import { nameOf } from '../needs.ts'
import type { TextRow } from '../store.ts'
import { askerNow } from '../across/ask.ts'
import { areChecked, textToCount, whoCounts } from '../watch/count.ts'
import type { WatchEnv } from '../watch/env.ts'
import { type DidLook, lookNow, type LookOptions, type NoLook } from './look.ts'
import { type FieldCount, fieldCounts, keepFields, type WhyNoFields } from './store.ts'
import { readerOf, shapeOf, type ThingHere, thingFor } from './thing.ts'

export const FIELDS_TITLE = 'The map counts where systems do not say the same'
const HOUR = 3_600_000
/** A source that is away is asked again after an hour, so often, and then in the next night. */
const MOST_TRIES = 3
/** A source that is being checked is asked as soon as that is over. */
const WHILE_CHECKED_MS = 20_000
const WEEK_MS = 7 * 24 * HOUR
/** The same time of the night a week later, whatever a counting takes. */
const ALMOST_A_WEEK_MS = WEEK_MS - 6 * HOUR
/** So long the questions for one thing may take, all of them together. */
const LOOK_MS = 10 * 60_000

/** `still_right`: nothing that the numbers hang on has changed, and nobody wants new ones. */
export type FieldsOutcome = 'gone' | 'counted' | 'still_right' | 'too_early' | WhyNoFields
type Begun = { row: FieldCount; shape: string; asked: string[] } & ({ thing: ThingHere; reader: ReturnType<typeof readerOf> } | { why: WhyNoFields })

export async function countFields(env: WatchEnv, orgId: string, id: string, signal: AbortSignal, options: Pick<LookOptions, 'own' | 'most'> = {}): Promise<FieldsOutcome> {
  const since = new Date(env.now())
  const begun = await env.db.withOrg(orgId, (tx) => begin(env, tx, id, since), { name: 'company_map.fields_begin' })
  if (typeof begun === 'string') return begun
  const { shape, asked } = begun
  // whoever wants new numbers from now on was not heard yet
  const row = { ...begun.row, askedAt: begun.row.askedAt ?? since }
  const isTooEarly = (tx: OrgTx) => areChecked(tx, asked, since)
  let found: DidLook | { ok: false; why: WhyNoFields }
  if ('why' in begun) found = { ok: false, why: begun.why }
  else if (await env.db.withOrg(orgId, isTooEarly, { name: 'company_map.fields_wait' })) found = { ok: false, why: 'away' }
  else {
    const stop = AbortSignal.any([signal, AbortSignal.timeout(LOOK_MS)])
    found = await lookNow(env.data, begun.reader, begun.thing, { title: FIELDS_TITLE, ...options }, stop).catch((error: unknown): NoLook => {
      signal.throwIfAborted()
      if (stop.aborted) return { ok: false, why: 'limit', message: null, part: null }
      throw error
    })
  }
  signal.throwIfAborted()
  return env.db.withOrg(orgId, async (tx): Promise<FieldsOutcome> => {
    const at = new Date(env.now())
    const night = await nextNight(tx, nameOf({ kind: 'thing', id }), at)
    if (found.ok) {
      const { list: _, ...numbers } = found.looked
      const next = { numbers: { shape, part: found.part, ...numbers }, countedAt: at, why: null, tries: 0, nextAt: night, askedAt: row.askedAt }
      return (await keepFields(tx, id, next, at)) ? 'counted' : 'gone'
    }
    if (found.why === 'away' && (await isTooEarly(tx))) {
      // whoever waits for new numbers goes on waiting
      await keepFields(tx, id, { ...row, askedAt: new Date(0), nextAt: new Date(at.getTime() + WHILE_CHECKED_MS) }, at)
      return 'too_early'
    }
    const isAgain = found.why === 'away' && row.tries < MOST_TRIES
    // a person who waited hears why there is nothing, and does not wait until the night
    return (await keepFields(tx, id, { ...row, why: found.why, tries: isAgain ? row.tries + 1 : 0, nextAt: isAgain ? new Date(at.getTime() + HOUR) : night }, at)) ? found.why : 'gone'
  }, { name: 'company_map.fields_end' })
}

async function begin(env: WatchEnv, tx: OrgTx, id: string, at: Date): Promise<Begun | 'gone' | 'still_right'> {
  const [text, row] = [await textToCount(tx, { kind: 'thing', id }), (await fieldCounts(tx, [id])).get(id)]
  // what the thing says now is counted, also where nobody has looked at its new text yet: the numbers say themselves what they are about
  if (!text || !row) return 'gone'
  const shape = await shapeOf(tx, text)
  if (row.askedAt === null && stillRight(row, text, shape, at)) {
    await keepFields(tx, id, { ...row, why: null, tries: 0, nextAt: await nextNight(tx, nameOf({ kind: 'thing', id }), at), askedAt: at }, at)
    return 'still_right'
  }
  const counted = await whoCounts(env, tx, text)
  if ('why' in counted) return { row, shape, asked: [], why: counted.why }
  const who = await askerNow(tx, { userId: counted.reader.userId })
  const thing = who && (await thingFor(env.data, tx, who, id))
  return { row, shape, asked: [...counted.ways.values()], ...(who && thing ? { thing, reader: { ...readerOf(tx, who), isProgram: true } } : { why: 'nobody' as const }) }
}

/** Whether the numbers are about what the map says now, and not older than a week. */
function stillRight({ numbers, countedAt, why }: FieldCount, text: TextRow, shape: string, at: Date): boolean {
  return numbers !== null && why === null && numbers.shape === shape && at.getTime() - countedAt!.getTime() < ALMOST_A_WEEK_MS && numbers.fields.every((one) => isBeside(one, leadsIn(text)[one.field] ?? null))
}
export const leadsIn = ({ content: { leads } }: Pick<TextRow, 'content'>): Record<string, string> => (typeof leads === 'object' && leads !== null ? (leads as Record<string, string>) : {})
/** Two systems differ in the same records, whichever of them counts. Of three they are held beside the one that does. */
export const isBeside = ({ beside, parts }: { beside: string; parts: Readonly<Record<string, unknown>> }, leading: string | null): boolean => Object.keys(parts).length <= 2 || leading === null || leading === beside
