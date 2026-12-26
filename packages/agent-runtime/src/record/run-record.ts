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
import { addCost, appendRunEvent, type AreaTx, getCaseKey, getRun, holdRunRecord, type Kept, listRunEvents, listRunEventsOf, type RunEventRow, setCaseKey, type Store } from '../store/index.ts'
import { newCaseKey, type RuntimeKeys, unwrapCaseKey, wrapCaseKey } from './case-keys.ts'
import { digestOf, jsonDigest, runEventDigest } from './digest.ts'
import { checkEvent, isKnownForm, joinPersonal, newerEvent, personalFieldsOf, splitPersonal } from './event-schemas.ts'
import { secretsHidden } from './hide-secrets.ts'
import { closePrivate, openPrivate } from './private-part.ts'

const MAX_KEY_BYTES = 1000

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

export interface RunRecordOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  keys: RuntimeKeys
}

export class StoredRunRecord implements RunRecord {
  constructor(private readonly options: RunRecordOptions) {}

  async append(input: EventInput): Promise<KeptEvent> {
    const prepared = await this.prepare(input)
    const { row, caseKey } = await this.options.store.inArea(
      input.scope.areaId,
      async (tx) => ({ row: await this.add(tx, prepared), caseKey: await readCaseKey(this.options.keys, tx, input.scope) }),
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
    const { scope, eventKey, actor, event } = prepared.input
    if (tx.area !== scope.areaId) throw new NotRecorded('The event belongs to another area than the transaction')
    const added = await appendRunEvent(tx, scope.runId, eventKey, (place) => {
      if (place.caseId !== scope.caseId || place.releaseDigest !== scope.releaseDigest) {
        throw new NotRecorded(`The run ${JSON.stringify(scope.runId)} belongs to another case or another release than the event says`)
      }
      const at = this.options.clock.now()
      const digest = runEventDigest({
        ...scope,
        ...place,
        key: eventKey,
        at,
        actor,
        type: event.type,
        v: event.v,
        detailsDigest: prepared.detailsDigest,
        privateDigest: prepared.private && digestOf(prepared.private),
      })
      const { details, private: hidden } = prepared
      return { at, type: event.type, v: event.v, actor, releaseDigest: scope.releaseDigest, details, ...(hidden ? { private: hidden } : {}), digest }
    })
    if (!added) throw new NotRecorded(`There is no run ${JSON.stringify(scope.runId)} in the area ${JSON.stringify(scope.areaId)}`)
    if (added.isNew && event.type === 'model.called' && event.costUsd !== null) await addCost(tx, { runId: scope.runId, step: event.step, usd: event.costUsd })
    return added.event
  }

  /** Both parts in the transaction of the caller, for one that has the content of the event only then. Call it last: only a counter that other runs wait for too comes after it. */
  async appendIn(tx: AreaTx, input: EventInput): Promise<RunEventRow> {
    // Always the run before its case, so that two transactions cannot wait for each other.
    await holdRunRecord(tx, input.scope.runId)
    return this.add(tx, await this.prepareWith(input, () => openCaseKey(this.options.keys, tx, input.scope)))
  }

  /** A page of the events of a run, or the ones with these numbers, in their order. */
  async read(input: { areaId: string; runId: string } & ({ after: number; limit: number } | { numbers: readonly number[] })): Promise<KeptEvent[]> {
    const { areaId, runId } = input
    const page = await this.options.store.inArea(
      areaId,
      async (tx) => {
        const run = await getRun(tx, runId)
        if (!run) return null
        return { caseId: run.caseId, rows: await ('numbers' in input ? listRunEventsOf(tx, runId, input.numbers) : listRunEvents(tx, runId, input)), caseKey: await readCaseKey(this.options.keys, tx, { areaId, caseId: run.caseId }) }
      },
      'record.read',
    )
    if (!page) return []
    const events: KeptEvent[] = []
    for (const row of page.rows) events.push(await openRow(this.options.store, { areaId, runId, caseId: page.caseId }, row, page.caseKey))
    return events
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
    const key = personalFieldsOf(event.type, event.v).length > 0 ? await caseKey() : null
    return {
      input: { ...input, event },
      details: await store.keep(scope.areaId, `records/${scope.runId}`, details),
      detailsDigest: jsonDigest(details),
      private: key && (await closePrivate(store.objects, scope, eventKey, key, hidden, turns)),
    }
  }
}

/** The key of the case, made when it is needed for the first time. Null: it was destroyed. */
export async function openCaseKey(keys: RuntimeKeys, tx: AreaTx, scope: Pick<RunScope, 'areaId' | 'caseId'>): Promise<Uint8Array | null> {
  for (;;) {
    const state = await getCaseKey(tx, scope.caseId)
    if (!state) throw new NotRecorded(`There is no case ${JSON.stringify(scope.caseId)} in the area ${JSON.stringify(scope.areaId)}`)
    if (state.kind === 'destroyed') return null
    if (state.kind === 'kept') return unwrapCaseKey(keys, scope, state.key)
    const made = newCaseKey()
    if (await setCaseKey(tx, scope.caseId, wrapCaseKey(keys, scope, made))) return made
  }
}

/** The key of a case that was made before. Null: there is none, or it was destroyed. */
export async function readCaseKey(keys: RuntimeKeys, tx: AreaTx, scope: Pick<RunScope, 'areaId' | 'caseId'>): Promise<Uint8Array | null> {
  const state = await getCaseKey(tx, scope.caseId)
  return state?.kind === 'kept' ? unwrapCaseKey(keys, scope, state.key) : null
}

/** A row as the event that it was. Without the key of the case, its personal fields are empty and it says so. One of a newer version comes as a `NewerEvent`. */
export async function openRow(store: Pick<Store, 'load' | 'objects'>, scope: Omit<RunScope, 'releaseDigest'>, row: RunEventRow, caseKey: Uint8Array | null): Promise<KeptEvent> {
  const details = row.details ? ((await store.load(scope.areaId, row.details)) as JsonObject) : {}
  const isKnown = isKnownForm(row)
  const hasPersonal = isKnown ? personalFieldsOf(row.type, row.v).length > 0 : row.private !== undefined
  const isDeleted = hasPersonal && !(caseKey && row.private)
  const personal = caseKey && row.private ? await openPrivate(store.objects, scope, row.key, caseKey, row.private) : null
  return {
    ...scope,
    releaseDigest: row.releaseDigest,
    number: row.number,
    at: row.at.toISOString(),
    actor: row.actor,
    event: isKnown ? joinPersonal(details, personal) : newerEvent({ ...details, type: row.type, v: row.v }, personal),
    previousDigest: row.previousDigest,
    digest: row.digest,
    ...(isDeleted ? { personalDataDeleted: true as const } : {}),
  }
}
