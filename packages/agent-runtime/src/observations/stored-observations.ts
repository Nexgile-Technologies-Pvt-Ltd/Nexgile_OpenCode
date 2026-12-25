/**
 * Observations in the store. The row says what was asked, for whom, when, and the digest of the answer. The answer itself lies in the object
 * store, encrypted with the key of its case: when the personal data of the case is deleted, nobody can open it any more, and it goes with the
 * values of its run. Before that it goes after the days that the area sets.
 */
import type { Clock, Comparison, Json, JsonObject, Observation, Observations, RunScope } from '../contracts/index.ts'
import { canonicalJson, inputDigest } from '../ledger/key.ts'
import { decrypt, encrypt, openCaseKey, readCaseKey, type RuntimeKeys } from '../record/index.ts'
import { addObservation, forgetObservation, getArea, getObservations, type ObservationRow, overdueObservations, sha256, type Store } from '../store/index.ts'
import { changesIn, type Seen, versionFor, whatCounts } from './what-counts.ts'

const DAY_MS = 86_400_000
/** Longer than a case usually waits for people. */
export const DEFAULT_OBSERVATION_DAYS = 90
/** How many reads of one comparison are on their way at the same time. */
const READS_AT_ONCE = 5

/** How many days the answers of an area stay, from its settings. */
export function observationDaysOf(settings: Json): number {
  const days = settings !== null && typeof settings === 'object' && !Array.isArray(settings) ? settings.observationDays : undefined
  return typeof days === 'number' && Number.isInteger(days) && days >= 1 ? days : DEFAULT_OBSERVATION_DAYS
}

export interface StoredObservationsOptions {
  store: Store
  keys: RuntimeKeys
}

type Place = { areaId: string; runId: string; id: string }
const folderOf = ({ areaId, runId, id }: Place): string => `${areaId}/runs/${runId}/observations/${id}/`
/** Bytes that were copied to another observation do not open there. */
const sealOf = ({ areaId, runId, id }: Place): string => `observation ${canonicalJson([areaId, runId, id])}`

export class StoredObservations implements Observations {
  constructor(private readonly options: StoredObservationsOptions) {}

  async keep({ output, ...seen }: Parameters<Observations['keep']>[0]): Promise<Observation> {
    const { store, keys } = this.options
    const { scope: { areaId, runId }, at } = seen
    const place = { areaId, runId, id: `obs-${Bun.randomUUIDv7()}` }
    const { key, days } = await store.inArea(areaId, async (tx) => ({ key: await openCaseKey(keys, tx, seen.scope), days: observationDaysOf((await getArea(tx))?.settings ?? null) }), 'observations.key')
    if (key === null) throw new Error('The personal data of this case was deleted, so nothing new is kept for it.')
    const bytes = encrypt(key, sealOf(place), new TextEncoder().encode(JSON.stringify(output)))
    const observation: Observation = { ...seen, observationId: place.id, digest: inputDigest(output) }
    const kept = { digest: sha256(bytes), size: bytes.length, keyId: null, until: new Date(Date.parse(at) + days * DAY_MS) }
    // the bytes come first: a row never names bytes that are not there
    await store.objects.put(`${folderOf(place)}${kept.digest}`, bytes)
    await store.inArea(areaId, (tx) => addObservation(tx, { ...observation, id: place.id, runId, at: new Date(at), kept }), 'observations.keep')
    return observation
  }

  async compare({ scope, observationIds, about, countsOf, readAgain }: Parameters<Observations['compare']>[0]): Promise<Comparison> {
    const { store, keys } = this.options
    const [rows, key] = await store.inArea(scope.areaId, async (tx) => [await getObservations(tx, observationIds), await readCaseKey(keys, tx, scope)] as const, 'observations.compare')
    const own = rows.filter(({ runId }) => runId === scope.runId)
    const lost = [...new Set(observationIds)].filter((id) => !own.some((row) => row.id === id))
    if (lost.length > 0) return { kind: 'changed', changes: lost.map((observationId) => ({ observationId, record: null, field: null, isGone: true })) }

    const counted = own.map((row) => ({ row, observation: asObservation(scope, row) })).map((one) => ({ ...one, counts: countsOf(one.observation) })).filter(({ counts }) => counts.length > 0)
    const seen = await eachOf(counted, async ({ row, ...one }): Promise<Seen> => ({ ...one, answer: await this.answerOf(row, scope.areaId, key) }))
    const rests = await eachOf(whatCounts(seen, about), async (rest) => {
      const { observation } = rest.seen
      const now = await readAgain(observation)
      // the digest first: it still holds when the answer is not kept any more
      const isSame = now !== null && inputDigest(now.output) === observation.digest
      return { ...rest, version: now?.version ?? null, changes: isSame ? [] : changesIn(rest, now?.output) }
    })
    const changes = rests.flatMap((rest) => rest.changes)
    return changes.length > 0 ? { kind: 'changed', changes } : { kind: 'same', version: versionFor(rests, about.object) }
  }

  /** Undefined: it is not kept any more. */
  private async answerOf(row: ObservationRow, areaId: string, key: Uint8Array | null): Promise<Json | undefined> {
    const place = { areaId, runId: row.runId, id: row.id }
    const bytes = row.deletedAt === null && key !== null ? await this.options.store.objects.get(`${folderOf(place)}${row.kept.digest}`) : null
    return bytes === null ? undefined : (JSON.parse(new TextDecoder().decode(decrypt(key!, sealOf(place), bytes))) as Json)
  }
}

const asObservation = (scope: RunScope, row: ObservationRow): Observation => ({
  observationId: row.id, scope, tool: row.tool, input: row.input satisfies JsonObject, forPerson: row.forPerson, at: row.at.toISOString(), version: row.version, digest: row.digest,
})

/** A few at a time, and all of them end before the first failure is told: no read is left alone. */
async function eachOf<T, R>(all: readonly T[], work: (one: T) => Promise<R>): Promise<R[]> {
  const results: PromiseSettledResult<R>[] = []
  for (let from = 0; from < all.length; from += READS_AT_ONCE) {
    const some = await Promise.allSettled(all.slice(from, from + READS_AT_ONCE).map(work))
    results.push(...some)
    const failed = some.find((one) => one.status === 'rejected')
    if (failed) throw failed.reason
  }
  return results.map((one) => (one as PromiseFulfilledResult<R>).value)
}

/** Deletes the answers of an area whose time is over. Their digests stay. After a stop, the next call goes on. Returns how many. */
export async function deleteOldObservations({ store, clock }: { store: Store; clock: Pick<Clock, 'now'> }, areaId: string): Promise<number> {
  for (let count = 0; ; ) {
    const due = await store.inArea(areaId, (tx) => overdueObservations(tx, clock.now()), 'observations.overdue')
    if (due.length === 0) return count
    for (const { id, runId } of due) {
      await store.objects.deleteUnder(folderOf({ areaId, runId, id }))
      if (await store.inArea(areaId, (tx) => forgetObservation(tx, id, clock.now()), 'observations.forget')) count++
    }
  }
}
