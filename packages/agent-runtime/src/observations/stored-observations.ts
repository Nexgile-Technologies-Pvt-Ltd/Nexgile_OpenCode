/**
 * Observations in the store. The row says what was asked, for whom, when, and the digest of the answer. The answer itself lies in the object
 * store, encrypted with the key of its case: when the personal data of the case is deleted, nobody can open it any more, and it goes with the
 * values of its run. Before that it goes after the days that the area sets.
 */
import { Turns } from '../clock/index.ts'
import type { AskedObservation, Clock, Comparison, Json, JsonObject, Observation, Observations, RunScope, SeenThrough } from '../contracts/index.ts'
import { canonicalJson, inputDigest, largeDigest } from '../ledger/key.ts'
import { decrypt, encrypt, openCaseKey, readCaseKey, type RuntimeKeys, unwrapCaseKey } from '../record/index.ts'
import { addFilesMet, addObservation, type AreaTx, forgetObservation, getArea, getFileMet, getObservations, listTalkers, type ObservationRow, overdueObservations, ownChanges, sha256, type Store } from '../store/index.ts'
import { Eyes } from './later.ts'
import { changesIn, questionOf, type Seen, versionFor, whatCounts } from './what-counts.ts'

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
  /** How many days the answers of an area stay. Without it, what stands with the area in the database holds. */
  daysOf?(areaId: string): number
}

/** A name over there can say something about a person. */
const fileOf = (connection: string, called: string): string => sha256(canonicalJson([connection, called]))

type Place = { areaId: string; runId: string; id: string }
const folderOf = ({ areaId, runId, id }: Place): string => `${areaId}/runs/${runId}/observations/${id}/`
/** Bytes that were copied to another observation do not open there. */
const sealOf = ({ areaId, runId, id }: Place): string => `observation ${canonicalJson([areaId, runId, id])}`

export class StoredObservations implements Observations {
  constructor(private readonly options: StoredObservationsOptions) {}

  async keep({ output, observationId, mailSender, ...seen }: Parameters<Observations['keep']>[0]): Promise<Observation> {
    const { store, keys } = this.options
    const { scope: { areaId, runId }, at } = seen
    const place = { areaId, runId, id: observationId ?? `obs-${Bun.randomUUIDv7()}` }
    const { key, days } = await store.inArea(areaId, async (tx) => ({ key: await openCaseKey(keys, tx, seen.scope, unwrapCaseKey), days: this.options.daysOf?.(areaId) ?? observationDaysOf((await getArea(tx))?.settings ?? null) }), 'observations.key')
    if (key === null) throw new Error('The personal data of this case was deleted, so nothing new is kept for it.')
    const turns = new Turns()
    const observation: Observation = { ...seen, observationId: place.id, digest: await largeDigest(output, turns) }
    await turns.rest()
    const bytes = encrypt(key, sealOf(place), new TextEncoder().encode(JSON.stringify(output)))
    await turns.rest()
    const kept = { digest: sha256(bytes), size: bytes.length, keyId: null, until: new Date(Date.parse(at) + days * DAY_MS) }
    // the bytes come first: a row never names bytes that are not there
    await store.objects.put(`${folderOf(place)}${kept.digest}`, bytes)
    await store.inArea(areaId, (tx) => addObservation(tx, { ...observation, id: place.id, runId, at: new Date(at), kept, mailSender }), 'observations.keep')
    return observation
  }

  async noteFiles({ scope: { areaId, runId }, connection, files, observationId, at }: Parameters<Observations['noteFiles']>[0]): Promise<void> {
    // of two with one name in a list, the first one is the newest, and whoever asks for the name gets that one
    const rows = new Map(files.flatMap(({ at: called, mark, size, digest }) => called.map((one) => [fileOf(connection, one), { mark, size, digest }] as const)).reverse())
    await this.options.store.inArea(areaId, (tx) => addFilesMet(tx, runId, [...rows].map(([file, row]) => ({ file, ...row })), { observationId, at: new Date(at) }), 'observations.files')
  }

  lastFile({ areaId, runId }: RunScope, connection: string, called: string): ReturnType<Observations['lastFile']> {
    return this.options.store.inArea(areaId, (tx) => getFileMet(tx, runId, fileOf(connection, called)), 'observations.file')
  }

  async compare({ scope, observationIds, seenBy, about, countsOf, namesPerson, readAgain }: Parameters<Observations['compare']>[0]): Promise<Comparison> {
    const { store, keys } = this.options
    const { rows, talkers, key, own } = await store.inArea(scope.areaId, async (tx) => {
      const rows = await getObservations(tx, scope.runId, observationIds)
      return { rows, talkers: await talkersOf(tx, rows, namesPerson), key: await readCaseKey(keys, tx, scope), own: seenBy ? await ownChanges(tx, scope.runId) : [] }
    }, 'observations.compare')
    const there = new Set(rows.map(({ id }) => id))
    const lost = [...new Set(observationIds)].filter((id) => !there.has(id))
    if (lost.length > 0) return { kind: 'changed', changes: lost.map((observationId) => ({ observationId, record: null, field: null, isGone: true })) }

    // nobody can ask a program again whether its answer still holds: what it has read is among these reads itself
    const counted = rows.flatMap((row) => (row.tool.kind === 'code' ? [] : [{ row, observation: { ...asObservation(scope, row), ...talkers(row), tool: row.tool } }])).map((one) => ({ ...one, counts: countsOf(one.observation) })).filter(({ counts }) => counts.length > 0)
    const seen = await eachOf(counted, async ({ row, ...one }): Promise<Seen> => ({ ...one, answer: await this.answerOf(row, scope.areaId, key) }))
    // two steps may have asked the same: that is one question now
    const asked = new Map<string, ReturnType<typeof readAgain>>()
    const askOnce = (observation: AskedObservation) => {
      const question = questionOf(observation)
      if (!asked.has(question)) asked.set(question, readAgain(observation))
      return asked.get(question)!
    }
    const rests = await eachOf(whatCounts(seen, about, new Eyes(seenBy, own)), async (rest) => {
      const { observation } = rest.seen
      const now = await askOnce(observation)
      // the digest first: it still holds when the answer is not kept any more
      const isSame = now !== null && inputDigest(now.output) === observation.digest
      return { ...rest, version: now?.version ?? null, changes: isSame ? [] : changesIn(rest, now?.output) }
    })
    const changes = rests.flatMap((rest) => rest.changes)
    return changes.length > 0 ? { kind: 'changed', changes } : { kind: 'same', ...versionFor(rests, about.object) }
  }

  async answers(scope: RunScope, observationIds: readonly string[]): ReturnType<Observations['answers']> {
    const { store, keys } = this.options
    const { rows, key } = await store.inArea(scope.areaId, async (tx) => ({ rows: await getObservations(tx, scope.runId, observationIds), key: await readCaseKey(keys, tx, scope) }), 'observations.answers')
    const byId = new Map(rows.map((row) => [row.id, row]))
    const answers: Awaited<ReturnType<Observations['answers']>> = []
    for (const id of observationIds) {
      const row = byId.get(id)
      const output = row && (await this.answerOf(row, scope.areaId, key))
      answers.push(row === undefined || output === undefined ? null : { tool: row.tool, input: row.input, output, at: row.at.toISOString(), forPerson: row.forPerson })
    }
    return answers
  }

  /** Undefined: it is not kept any more. */
  private async answerOf(row: ObservationRow, areaId: string, key: Uint8Array | null): Promise<Json | undefined> {
    const place = { areaId, runId: row.runId, id: row.id }
    const bytes = row.deletedAt === null && key !== null ? await this.options.store.objects.get(`${folderOf(place)}${row.kept.digest}`) : null
    return bytes === null ? undefined : (JSON.parse(new TextDecoder().decode(decrypt(key!, sealOf(place), bytes))) as Json)
  }
}

const asObservation = (scope: RunScope, row: ObservationRow): Observation => ({
  observationId: row.id, scope, tool: row.tool, input: row.input satisfies JsonObject, forPerson: row.forPerson, at: row.at.toISOString(), version: row.version, digest: row.digest, ...(row.documents && { documents: row.documents }),
})

/** Who wrote in the channel when each of these reads was made, for those that say it to their system. */
export async function talkersOf(tx: AreaTx, rows: readonly ObservationRow[], namesPerson: ((tool: SeenThrough) => boolean) | undefined): Promise<(row: ObservationRow) => { worksFor?: string }> {
  const isOne = ({ tool, forPerson }: ObservationRow): boolean => forPerson === null && namesPerson?.(tool) === true
  const talkers = await listTalkers(tx, [...new Set(rows.filter(isOne).map(({ runId }) => runId))])
  return (row) => (isOne(row) && talkers.has(row.runId) ? { worksFor: talkers.get(row.runId)! } : {})
}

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
