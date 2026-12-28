/**
 * What is different now of the data behind an approval (KDL-4). The page shows what was read when the run asked, and marks what the business
 * system says today. A yes for old data is no harm, because the gateway looks once more right before the write; but a person who sees it before
 * decides better.
 */
import type { LookedAgain } from '@nexgile/agent-runtime/gateway'
import type { PersonInArea } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { Time } from '../http/fields.ts'
import { othersReadsOf } from '../runs/others-data.ts'
import type { Runtime } from '../runtime.ts'
import { MOST_BYTES } from './data-behind.ts'
import { caseForDecider, holdsSigns, withTrueValues } from './true-values.ts'

/** Whoever looks in this time after another one gets the same answer: many people can have the page open, and the system is asked once. */
const FRESH_MS = 10_000
const MOST_KEPT = 1000
/** An action can rest on many records. The gateway compares all of them. */
const MOST_SHOWN = 200

export const Now = z.object({
  /** `cannot_tell`: nobody could look, and `why` says it. `changed` and `same` speak of what counts for the action. */
  kind: z.enum(['same', 'changed', 'cannot_tell']),
  /** `stopped`: a person stopped the system, the read or the run. `no_access`: a person has to connect their account again. */
  why: z.enum(['stopped', 'no_access', 'unavailable']).nullable(),
  /** When the system was asked. */
  at: Time,
  changes: z.array(z.object({
    /** The one of `seen` in the approval. */
    receipt: z.string(),
    /** The key of the record in it. Null: the answer as a whole. */
    record: z.string().nullable(),
    /** Null: all of it, or nobody can say what. */
    field: z.string().nullable(),
    /** It was deleted, or nobody may read it any more. */
    isGone: z.boolean(),
    /** `other_person`: it was read with the own access of a person, and only they and auditors see what it was and is. */
    values: z.enum(['shown', 'other_person', 'too_large']),
    before: z.unknown().optional(),
    now: z.unknown().optional(),
  })),
  /** There are more changes than these. */
  isCut: z.boolean(),
})
export type Now = z.input<typeof Now>

const kept = new WeakMap<Runtime, Map<string, { at: Date; answer: Promise<LookedAgain | null> }>>()

function lookOnce(runtime: Runtime, areaId: string, approvalId: string): { at: Date; answer: Promise<LookedAgain | null> } {
  const now = runtime.clock.now()
  const all = kept.get(runtime) ?? new Map<string, { at: Date; answer: Promise<LookedAgain | null> }>()
  kept.set(runtime, all)
  const key = JSON.stringify([areaId, approvalId])
  const last = all.get(key)
  if (last && now.getTime() - last.at.getTime() < FRESH_MS) return last
  all.delete(key)
  if (all.size >= MOST_KEPT) all.delete(all.keys().next().value!)
  const look = { at: now, answer: runtime.gateway.lookAgain({ areaId, approvalId }) }
  all.set(key, look)
  // the next one asks anew
  look.answer.catch(() => all.get(key) === look && all.delete(key))
  return look
}

/** For somebody who sees the values of this approval. `keepsSigns`: as in `approvalView`. */
export async function whatIsNow(runtime: Runtime, areaId: string, { id, runId }: { id: string; runId: string }, person: PersonInArea, { keepsSigns = false }: { keepsSigns?: boolean } = {}): Promise<Now | null> {
  const { at, answer } = lookOnce(runtime, areaId, id)
  const looked = await answer
  if (looked === null) return null
  if (looked.kind === 'refused') return { kind: 'cannot_tell', why: looked.code === 'stopped' || looked.code === 'no_access' ? looked.code : 'unavailable', at, changes: [], isCut: false }
  if (looked.kind === 'same') return { kind: 'same', why: null, at, changes: [], isCut: false }
  const { receipts: others } = await othersReadsOf(runtime, areaId, runId, { person: person.id, isAuditor: person.active && person.roles.includes('auditor') })
  let bytes = 0
  const changes = looked.changes.slice(0, MOST_SHOWN).map(({ observationId, before, now, ...change }): Now['changes'][number] => {
    const all = { receipt: observationId, ...change }
    // the key of a record is a part of what was read too
    if (others.has(observationId)) return { ...all, record: null, field: null, values: 'other_person' }
    bytes += JSON.stringify([before, now]).length
    return bytes > MOST_BYTES ? { ...all, values: 'too_large' } : { ...all, values: 'shown', ...(before === undefined ? {} : { before }), ...(now === undefined ? {} : { now }) }
  })
  const caseId = !keepsSigns && holdsSigns(changes) ? await caseForDecider(runtime, areaId, id, person) : null
  const { view: shown } = caseId === null ? { view: changes } : await withTrueValues(runtime, { area: areaId, caseId }, changes)
  return { kind: 'changed', why: null, at, changes: shown, isCut: looked.changes.length > MOST_SHOWN }
}
