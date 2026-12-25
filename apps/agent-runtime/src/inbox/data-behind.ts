/**
 * The data on which an action rests: what a system answered, which system, and when. It is read from the record of the run, and of the runs that
 * belong together with it: a workflow started another one.
 */
import type { Json } from '@nexgile/agent-runtime/contracts'
import { readOf } from '@nexgile/agent-runtime/observations'
import { namesOfIds, placesOfReceipts, type PersonInArea } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { Time } from '../http/fields.ts'
import type { Runtime } from '../runtime.ts'
import { othersDataOf } from '../runs/others-data.ts'

/** How many answers one approval shows, and how much text all of them together have. The run has everything. */
export const MOST_SEEN = 30
export const MOST_BYTES = 2 * 1024 * 1024

export const Seen = z.object({
  receipt: z.string(),
  /** `read`: a system was asked. `action`: something that the run did before. `unknown`: the record does not have it. */
  source: z.object({ kind: z.enum(['read', 'action', 'unknown']), id: z.string() }),
  at: Time.nullable(),
  /** In whose name it was read: this person can see it there, and others perhaps not. */
  forPerson: z.string().nullable(),
  /**
   * - `other_person`: it was read with the own access of `forPerson`, so nobody else sees it here, but for auditors
   * - `deleted`: the personal data of the case was deleted
   * - `too_large`: more than a page can show
   * - `not_here`: the record does not have it
   */
  values: z.enum(['shown', 'other_person', 'deleted', 'too_large', 'not_here']),
  /** What the system was asked. */
  question: z.unknown(),
  data: z.unknown(),
})
type Seen = z.input<typeof Seen>

export async function dataBehind(runtime: Runtime, areaId: string, runId: string, receipts: readonly string[], person: PersonInArea): Promise<Seen[]> {
  const { store, record } = runtime
  const wanted = [...new Set(receipts.map(readOf))].slice(0, MOST_SEEN)
  const places = await store.inArea(areaId, (tx) => placesOfReceipts(tx, runId, wanted), 'inbox.data')
  const { receipts: others } = await othersDataOf(runtime, areaId, runId, { person: person.id, isAuditor: person.active && person.roles.includes('auditor') })
  const eventAt = async (of: string | undefined, number: number | null | undefined) => (of === undefined || typeof number !== 'number' ? undefined : (await record.read({ areaId, runId: of, after: number - 1, limit: 1 }))[0])
  const seen: Seen[] = []
  let bytes = 0
  for (const receipt of wanted) {
    const place = places.find((one) => one.receipt === receipt)
    const [done, asked] = await Promise.all([eventAt(place?.runId, place?.done), eventAt(place?.runId, place?.asked)])
    const request = asked?.event.type === 'action.asked' ? asked.event : null
    if (done?.event.type !== 'action.done') {
      seen.push({ receipt, source: { kind: 'unknown', id: '' }, at: null, forPerson: null, values: 'not_here', question: null, data: null })
      continue
    }
    const forPerson = request?.forPerson ?? null
    const size = JSON.stringify(done.event.output).length
    const values = done.personalDataDeleted ? 'deleted' : others.has(receipt) ? 'other_person' : bytes + size > MOST_BYTES ? 'too_large' : 'shown'
    if (values === 'shown') bytes += size
    seen.push({
      receipt, source: request ? request.tool : { kind: 'unknown', id: '' }, at: new Date(done.at), forPerson, values,
      question: values === 'shown' ? (request?.input ?? null) : null, data: values === 'shown' ? (done.event.output satisfies Json) : null,
    })
  }
  const people = [...new Set(seen.flatMap((one) => (one.forPerson ? [one.forPerson] : [])))]
  const names = people.length === 0 ? {} : (await store.inArea(areaId, (tx) => namesOfIds(tx, { people }), 'inbox.data')).people
  return seen.map((one) => ({ ...one, forPerson: one.forPerson && (names[one.forPerson] ?? one.forPerson) }))
}
