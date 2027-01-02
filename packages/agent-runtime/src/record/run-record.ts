/**
 * Writes and reads what happens in the runs (RTM-8). Events are only ever added. Each has the next number of its run and
 * the digest of the one before it.
 *
 * An event is written in two parts, because a transaction should not wait for an object store: `prepare` checks it, hides
 * what is secret, encrypts what is personal and keeps what is large; `add` puts it into a transaction. So the ledger can
 * write an action and its event together or not at all. `append` does both for everybody else.
 */

import { inTurns, Turns } from '../clock/index.ts'
import type { Actor, Clock, JsonObject, KeptEvent, RunEvent, RunRecord, RunScope } from '../contracts/index.ts'
import { addCost, appendRunEvent, type AreaTx, getCaseKey, getRun, type Kept, listRunEvents, listRunEventsOf, listRunEventsWithin, type RunEventRow, setCaseKey, type Store } from '../store/index.ts'
import { KeyNotHere, newCaseKey, type RuntimeKeys, unwrapCaseKey, wrapCaseKey } from './case-keys.ts'
import { digestOf, jsonDigest, runEventDigest } from './digest.ts'
import { checkEvent, hasPersonalPart, hasUnmarked, isKnownForm, joinPersonal, newerEvent, splitPersonal, withoutPersonal } from './event-schemas.ts'
import { secretsHidden } from './hide-secrets.ts'
import { closePrivate, isDeletedPart, isLostValue, openPrivate, sizeOfPrivate } from './private-part.ts'

const MAX_KEY_BYTES = 1000
/** For `each`. */
const ROWS_AT_ONCE = 500
const BYTES_AT_ONCE = 5_000_000

export interface EventInput {
  scope: RunScope
  /** Names the event in its run. The same name is written once. */
  eventKey: string
  actor: Actor
  event: RunEvent
}

/** An event that only waits for its number. Throwing it away does no harm. */
export interface PreparedEvent {
  readonly input: EventInput
  readonly details: Kept
  readonly detailsDigest: string
  readonly private: Uint8Array | null
}

/** The event cannot be written, so what it speaks of must not be done. */
export class NotRecorded extends Error {
  override readonly name = 'NotRecorded'
}

/** An event of a page. */
export interface PageEvent extends KeptEvent {
  /** Its personal fields are empty here, because they have so many bytes. */
  leftOutBytes?: number
  /** Its personal fields are empty here, because the object store has lost their bytes. When it has lost the others too, the event says only which one it was, as a `NewerEvent` without fields. */
  isLost?: true
}

/** How much a page may take from the memory of the Runtime, which works for every area meanwhile. */
export interface PageSize {
  /** The personal fields of an event that has more bytes stay where they are, and the event says how many there are. */
  ofOne: number
  /** Of all events together. The one that goes over it is the last one. */
  ofAll: number
}

export interface RunRecordOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  keys: RuntimeKeys
  /** Called in the transaction that writes an event for the first time, after it. Left out: nobody has to hear of anything. */
  tell?(tx: AreaTx, input: EventInput, at: Date): Promise<void>
}

interface FoundRows {
  scope: Omit<RunScope, 'releaseDigest'>
  rows: RunEventRow[]
  caseKey: Uint8Array | null
}

export class StoredRunRecord implements RunRecord {
  constructor(private readonly options: RunRecordOptions) {}

  async append(input: EventInput): Promise<KeptEvent> {
    const prepared = await this.prepare(input)
    const { row, caseKey } = await this.options.store.inArea(
      input.scope.areaId,
      async (tx) => {
        const [row, caseKey] = await Promise.all([this.add(tx, prepared), readCaseKey(this.options.keys, tx, input.scope)])
        return { row, caseKey }
      },
      'record.append',
    )
    const { areaId, runId, caseId } = input.scope
    return openRow(this.options.store, { areaId, runId, caseId }, row, caseKey)
  }

  /** The first part, before the transaction. */
  async prepare(input: EventInput): Promise<PreparedEvent> {
    return this.prepareWith(input, () => this.options.store.inArea(input.scope.areaId, (tx) => openCaseKey(this.options.keys, tx, input.scope), 'record.case-key'))
  }

  /**
   * The second part: gives the event its number, in the transaction of the caller. It holds the row of the run until the
   * transaction ends, so call it last: then two transactions cannot wait for each other. An event with this name that is
   * there already comes back as it is.
   */
  async add(tx: AreaTx, prepared: PreparedEvent): Promise<RunEventRow> {
    return this.write(tx, prepared.input, async () => prepared)
  }

  /** `prepare` begins when the row of the run was asked for, and may ask in the same transaction. */
  private async write(tx: AreaTx, { scope, eventKey, actor }: EventInput, prepare: () => Promise<PreparedEvent>): Promise<RunEventRow> {
    if (tx.area !== scope.areaId) throw new NotRecorded('The event belongs to another area than the transaction')
    let prepared!: PreparedEvent
    const meanwhile = async () => void (prepared = await prepare())
    const added = await appendRunEvent(tx, scope.runId, eventKey, (place) => {
      if (place.caseId !== scope.caseId || place.releaseDigest !== scope.releaseDigest) {
        throw new NotRecorded(`The run ${JSON.stringify(scope.runId)} belongs to another case or another release than the event says`)
      }
      const at = this.options.clock.now()
      const { details, private: hidden, input: { event } } = prepared
      const digest = runEventDigest({
        ...scope,
        ...place,
        key: eventKey,
        at,
        actor,
        type: event.type,
        v: event.v,
        detailsDigest: prepared.detailsDigest,
        privateDigest: hidden && digestOf(hidden),
      })
      return { at, type: event.type, v: event.v, actor, releaseDigest: scope.releaseDigest, details, ...(hidden ? { private: hidden } : {}), digest }
    }, meanwhile)
    if (!added) throw new NotRecorded(`There is no run ${JSON.stringify(scope.runId)} in the area ${JSON.stringify(scope.areaId)}`)
    const { event } = prepared.input
    if (added.isNew && event.type === 'model.called' && event.costUsd !== null) await addCost(tx, { runId: scope.runId, step: event.step, usd: event.costUsd })
    // a model that judges the texts of a run is paid by this run too, and its limits count it
    if (added.isNew && event.type === 'content.checked' && event.judging) await addCost(tx, { runId: scope.runId, step: event.step ?? '', usd: event.judging.costUsd })
    if (added.isNew) await this.options.tell?.(tx, prepared.input, this.options.clock.now())
    return added.event
  }

  /** Both parts in the transaction of the caller, for one that has the content of the event only then. Call it last: only a counter that other runs wait for too comes after it. */
  async appendIn(tx: AreaTx, input: EventInput): Promise<RunEventRow> {
    // It asks for the row of the run first, and then for the key: always the run before its case, so that two transactions cannot wait for each other.
    return this.write(tx, input, () => this.prepareWith(input, () => openCaseKey(this.options.keys, tx, input.scope)))
  }

  /** The events of a run after a number, in their order, all of them in memory at the same time. `each` and `page` are for whoever does not know how large they are. */
  async read({ areaId, runId, after, limit }: { areaId: string; runId: string; after: number; limit: number }): Promise<KeptEvent[]> {
    const found = await this.rowsOf(areaId, runId, (tx) => listRunEvents(tx, runId, { after, limit }))
    const events: KeptEvent[] = []
    for (const row of found?.rows ?? []) events.push(await this.open(found!, row))
    return events
  }

  /** The same in the transaction of the caller, for whoever holds the run meanwhile. */
  async readIn(tx: AreaTx, { runId, after, limit }: { runId: string; after: number; limit: number }): Promise<KeptEvent[]> {
    const found = await this.rowsIn(tx, runId, () => listRunEvents(tx, runId, { after, limit }))
    const events: KeptEvent[] = []
    for (const row of found?.rows ?? []) events.push(await this.open(found!, row))
    return events
  }

  /** The events of a run after a number, one after the other, however many there are: whoever asks for the next one has let the one before go. */
  async *each({ areaId, runId, after = 0 }: { areaId: string; runId: string; after?: number }): AsyncGenerator<KeptEvent> {
    for (let last = after; ; ) {
      const found = await this.rowsOf(areaId, runId, async (tx) => (await listRunEventsWithin(tx, runId, { after: last, limit: ROWS_AT_ONCE, bytes: BYTES_AT_ONCE })).rows)
      if (!found) return
      for (const row of found.rows) yield await this.open(found, row)
      if (found.rows.length === 0) return
      last = found.rows.at(-1)!.number
    }
  }

  /**
   * Events for somebody who looks at them, in their order and as many as fit into `size`: the first ones after a number, or the last ones before
   * one. `isCut`: there are more on that side. Only here, one whose values are lost stands between the others and says so.
   */
  async page({ areaId, runId, size, ...from }: { areaId: string; runId: string; size: PageSize; limit: number } & ({ after: number } | { before: number })): Promise<{ events: PageEvent[]; isCut: boolean }> {
    let isCut = false
    const found = await this.rowsOf(areaId, runId, async (tx) => {
      const some = await listRunEventsWithin(tx, runId, { ...from, bytes: size.ofAll })
      isCut = some.isCut
      return some.rows
    })
    if (!found) return { events: [], isCut: false }
    const isUp = 'after' in from
    const events: PageEvent[] = []
    let bytes = 0
    for (const row of isUp ? found.rows : found.rows.toReversed()) {
      if (bytes >= size.ofAll) break
      const event = await this.openOrLost(found, row, size.ofOne)
      bytes += sizeOf(row) - (event.leftOutBytes ?? 0)
      events.push(event)
    }
    return { events: isUp ? events : events.reverse(), isCut: isCut || events.length < found.rows.length }
  }

  /** The events of a run with these numbers, in their order. What does not fit into `size` any more is left out of the older ones. */
  async withNumbers({ areaId, runId, numbers, size }: { areaId: string; runId: string; numbers: readonly number[]; size: PageSize }): Promise<PageEvent[]> {
    const found = await this.rowsOf(areaId, runId, (tx) => listRunEventsOf(tx, runId, numbers))
    const events: PageEvent[] = []
    let left = size.ofAll
    for (const row of found?.rows.toReversed() ?? []) {
      const event = await this.openWithin(found!, row, Math.min(size.ofOne, left))
      left -= sizeOf(row) - (event.leftOutBytes ?? 0)
      events.push(event)
    }
    return events.reverse()
  }

  private rowsOf(areaId: string, runId: string, read: (tx: AreaTx) => Promise<RunEventRow[]>): Promise<FoundRows | null> {
    return this.options.store.inArea(areaId, (tx) => this.rowsIn(tx, runId, read), 'record.read')
  }

  private async rowsIn(tx: AreaTx, runId: string, read: (tx: AreaTx) => Promise<RunEventRow[]>): Promise<FoundRows | null> {
    const run = await getRun(tx, runId)
    if (!run) return null
    const scope = { areaId: tx.area, runId, caseId: run.caseId }
    return { scope, rows: await read(tx), caseKey: await readCaseKey(this.options.keys, tx, scope) }
  }

  private open(found: { scope: Omit<RunScope, 'releaseDigest'>; caseKey: Uint8Array | null }, row: RunEventRow): Promise<KeptEvent> {
    return openRow(this.options.store, found.scope, row, found.caseKey)
  }

  /** Without its personal fields, when they have more bytes than `most`. */
  private async openWithin(found: { scope: Omit<RunScope, 'releaseDigest'>; caseKey: Uint8Array | null }, { private: hidden, ...row }: RunEventRow, most: number): Promise<PageEvent> {
    const bytes = hidden ? sizeOfPrivate(hidden) : 0
    if (!hidden || !found.caseKey || bytes <= most) return this.open(found, { ...row, ...(hidden && { private: hidden }) })
    const { personalDataDeleted: _, ...event } = await this.open(found, row)
    return { ...event, leftOutBytes: bytes }
  }

  /** One value that is lost takes nobody the rest of the page. */
  private async openOrLost(found: Parameters<StoredRunRecord['openWithin']>[0], row: RunEventRow, most: number): Promise<PageEvent> {
    try {
      return await this.openWithin(found, row, most)
    } catch (err) {
      if (!isLostValue(err)) throw err
      // large values go with the personal data of the case, and somebody can have deleted that since the row was read
      const { areaId, caseId } = found.scope
      const key = found.caseKey && (await this.options.store.inArea(areaId, (tx) => getCaseKey(tx, caseId), 'record.read'))
      if (key?.kind === 'destroyed') return this.openOrLost({ ...found, caseKey: null }, row, most)
    }
    const { private: _, ...without } = row
    const { personalDataDeleted: __, ...event } = await this.open(found, without).catch((err: unknown): KeptEvent => {
      if (!isLostValue(err)) throw err
      const { number, actor, releaseDigest, previousDigest, digest } = row
      return { ...found.scope, releaseDigest, number, at: row.at.toISOString(), actor, event: newerEvent({ type: row.type, v: row.v }, null), previousDigest, digest }
    })
    return { ...event, isLost: true }
  }

  private async prepareWith(input: EventInput, caseKey: () => Promise<Uint8Array | null>): Promise<PreparedEvent> {
    const { store } = this.options
    const { scope, eventKey } = input
    if (eventKey === '' || Buffer.byteLength(eventKey) > MAX_KEY_BYTES || eventKey.includes('\0') || !eventKey.isWellFormed()) {
      throw new NotRecorded(`The name of an event is a text of 1 to ${MAX_KEY_BYTES} bytes`)
    }
    const turns = new Turns()
    const event = checkEvent((await inTurns(secretsHidden(input.event as unknown as JsonObject), turns)) as unknown as RunEvent)
    await turns.rest()
    const { clear: details, personal: hidden } = splitPersonal(event)
    // Without a key the personal data of the case was deleted. Nothing new is kept then.
    const key = hasPersonalPart(event) ? await caseKey() : null
    return {
      input: { ...input, event },
      details: await store.keep(scope.areaId, `records/${scope.runId}`, details),
      detailsDigest: jsonDigest(details),
      private: key && (await closePrivate(store.objects, scope, eventKey, key, hidden, turns)),
    }
  }
}

/** How many bytes the values of an event have, wherever they lie. */
const sizeOf = ({ private: hidden, details }: RunEventRow): number => (hidden ? sizeOfPrivate(hidden) : 0) + (details && 'size' in details ? details.size : 0)

/** The key of the case, made when it is needed for the first time. Null: it was destroyed, or nobody has the key of the Runtime any more that opens it. */
export async function openCaseKey(keys: RuntimeKeys, tx: AreaTx, scope: Pick<RunScope, 'areaId' | 'caseId'>, unwrap = unwrapUnlessLost): Promise<Uint8Array | null> {
  for (;;) {
    const state = await getCaseKey(tx, scope.caseId)
    if (!state) throw new NotRecorded(`There is no case ${JSON.stringify(scope.caseId)} in the area ${JSON.stringify(scope.areaId)}`)
    if (state.kind === 'destroyed') return null
    if (state.kind === 'kept') return unwrap(keys, scope, state.key)
    const made = newCaseKey()
    if (await setCaseKey(tx, scope.caseId, wrapCaseKey(keys, scope, made))) return made
  }
}

/** The key of a case that was made before. Null: there is none, it was destroyed, or nobody can open it any more. */
export async function readCaseKey(keys: RuntimeKeys, tx: AreaTx, scope: Pick<RunScope, 'areaId' | 'caseId'>, unwrap = unwrapUnlessLost): Promise<Uint8Array | null> {
  const state = await getCaseKey(tx, scope.caseId)
  return state?.kind === 'kept' ? unwrap(keys, scope, state.key) : null
}

export interface OpenedCase {
  /** Null: there is none, it was destroyed, or it is lost. */
  caseKey: Uint8Array | null
  /** Nobody has the key of the Runtime any more that opens the one of the case. */
  isLost?: boolean
}

/** The same for whoever writes down what became of the personal data. */
export async function openCase(keys: RuntimeKeys, tx: AreaTx, scope: Pick<RunScope, 'areaId' | 'caseId'>): Promise<OpenedCase> {
  try {
    return { caseKey: await readCaseKey(keys, tx, scope, unwrapCaseKey) }
  } catch (err) {
    if (err instanceof KeyNotHere && err.isLost) return { caseKey: null, isLost: true }
    throw err
  }
}

/**
 * Null when the settings say that nobody has the key of the Runtime any more. Then the personal data of the case is gone, as if somebody had deleted
 * it, and all else goes on: the record is read, and an open case can be ended. The key of the case stays as it is, for the day on which the other one
 * turns up again. Whoever has to say that something cannot be read gives `unwrapCaseKey` in its place.
 */
export function unwrapUnlessLost(keys: RuntimeKeys, scope: Pick<RunScope, 'areaId' | 'caseId'>, wrapped: Uint8Array): Uint8Array | null {
  try {
    return unwrapCaseKey(keys, scope, wrapped)
  } catch (err) {
    if (err instanceof KeyNotHere && err.isLost) return null
    throw err
  }
}

/** A row as the event that it was. Without the key of the case, its personal fields are empty and it says so. One of a newer version comes as a `NewerEvent`. */
export async function openRow(store: Pick<Store, 'load' | 'objects'>, scope: Omit<RunScope, 'releaseDigest'>, row: RunEventRow, caseKey: Uint8Array | null): Promise<KeptEvent> {
  const details = row.details ? ((await store.load(scope.areaId, row.details)) as JsonObject) : {}
  const isKnown = isKnownForm(row)
  const kept = { ...details, type: row.type, v: row.v }
  const hasPersonal = isKnown ? hasPersonalPart(kept) : row.private !== undefined
  const hidden = row.private && !isDeletedPart(row.private) ? row.private : null
  // what an older version has left in the other half stays in the record, and nobody reads it any more
  const isLeft = isKnown && !caseKey && hasUnmarked(kept)
  const isDeleted = isLeft || (hasPersonal && !(caseKey && hidden))
  const personal = caseKey && hidden ? await openPrivate(store.objects, scope, row.key, caseKey, hidden) : null
  return {
    ...scope,
    releaseDigest: row.releaseDigest,
    number: row.number,
    at: row.at.toISOString(),
    actor: row.actor,
    event: !isKnown ? newerEvent(kept, personal) : isLeft ? withoutPersonal(joinPersonal(details, personal)) : joinPersonal(details, personal),
    previousDigest: row.previousDigest,
    digest: row.digest,
    ...(isDeleted ? { personalDataDeleted: true as const } : {}),
  }
}
