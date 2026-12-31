/**
 * What an administrator does with the check of a database, an index, a model or a service that looks at texts (RDY-4, docs/agents/check-a-connection.md):
 * begins it, looks how it goes, stops it, and lets it take away once more what is left. Whoever works on it is the `Prover`.
 */
import type { Clock, JsonObject, Stops } from '../contracts/index.ts'
import { proofText } from '../proof/index.ts'
import { addAreaEvent } from '../record/index.ts'
import { type AreaTx, beginConnectionProof, cleanUpConnectionProof, type ConnectionProofRow, getConnectionProof, holdConnectionProof, listConnectionProofsTried, type ProofPlace, stopConnectionProof, type Store } from '../store/index.ts'
import type { ProofEnded, ProofNow } from './now.ts'
import { eventOf, type Prover } from './prover.ts'
import { type GivenToProof, SCHEMA_NAME, type ToProve } from './to-prove.ts'

export const PROOF_REFUSALS = {
  at_work: 'A check of this connection is at work already.',
  is_over: 'This check is not at work any more.',
  not_over: 'This check is still at work.',
  nothing_left: 'Nothing of this check is left over there.',
  only_reads: 'This check only reads.',
  area_not_for_tests: 'This area is for real work, so a check may only read here. Let it make something in an area for tests.',
  connection_not_for_tests: 'This connection is for real work, so a check may only read with it. Mark one for tests in its settings, and check that one.',
  not_its_place: 'That is not the place of this connection.',
  bad_schema: 'The name of a schema begins with a small letter and has small letters, digits and underscores, 41 at most.',
  is_stopped: 'Everything with this connection is stopped. Nothing goes out before somebody takes the stop back.',
} as const
export class ProofRefused extends Error {
  constructor(readonly code: keyof typeof PROOF_REFUSALS) {
    super(PROOF_REFUSALS[code])
  }
}

export interface ProofsParts {
  store: Store
  clock: Clock
  stops: Pick<Stops, 'covering'>
  prover: Pick<Prover, 'ring' | 'hears'>
  toProve(areaId: string, place: ProofPlace): Promise<ToProve | null>
  /** Everything of the area that can be checked. */
  all(areaId: string): Promise<Array<ProofPlace & Pick<ToProve, 'system' | 'title' | 'of'>>>
  isAreaForTests(areaId: string): boolean
}

/** What a page has to know before somebody begins one. */
export interface CanProve extends Pick<ToProve, 'system' | 'title' | 'place' | 'hasDear' | 'script' | 'connection'> {
  /** Null: the check may make something of its own there. */
  whyOnlyReads: 'only_reads' | 'area_not_for_tests' | 'connection_not_for_tests' | null
}
export interface ProofView extends Pick<ConnectionProofRow, 'id' | 'by' | 'at' | 'state' | 'isStopAsked' | 'endedAt'> {
  given: GivenToProof
  why: ProofEnded | null
  now: ProofNow | null
  /** The names of what is there still. The check has made them up. */
  left: string[]
  /** The settings are others by now. */
  isOld: boolean
}
export interface ProofToBegin {
  /** Made by whoever asks: the same one twice is one check. */
  id: string
  given: GivenToProof
  /** Where it is, typed by whoever says that it is there for tests. */
  place: string | null
}

const isOpen = (row: ConnectionProofRow): boolean => row.state === 'open' || row.state === 'leaving'
const asTyped = (name: string): string => name.normalize('NFC').replaceAll(/[\p{Cc}\p{Cf}]/gu, '').trim()

export class ConnectionProofs {
  constructor(private readonly parts: ProofsParts) {}

  /** Everything of the area that can be checked, and when a check of it came to its end with the settings as they are now. */
  async all(areaId: string): Promise<Array<ProofPlace & Pick<ToProve, 'system' | 'title'> & { checkedAt: Date | null }>> {
    const [some, tried] = await Promise.all([this.parts.all(areaId), this.parts.store.inArea(areaId, (tx) => listConnectionProofsTried(tx), 'connection_proofs.tried')])
    return some.map(({ kind, name, system, title, of }) => ({ kind, name, system, title, checkedAt: tried.find((one) => one.kind === kind && one.name === name && one.of === of)?.at ?? null }))
  }

  /** Null: the area has none of this name. */
  async look(areaId: string, place: ProofPlace): Promise<{ can: CanProve; last: ProofView | null; triedAt: Date | null } | null> {
    const to = await this.parts.toProve(areaId, place)
    if (!to) return null
    const row = await this.parts.store.inArea(areaId, (tx) => getConnectionProof(tx, place), 'connection_proofs.look')
    return { can: this.can(areaId, to), last: row && viewOf(row, to), triedAt: row && row.triedOf === to.of ? row.triedAt : null }
  }

  /** False: the area has none of this name. */
  async begin(areaId: string, place: ProofPlace, { id, given, place: typed }: ProofToBegin, by: string): Promise<boolean> {
    const { store, clock, prover, stops } = this.parts
    const before = await store.inArea(areaId, (tx) => getConnectionProof(tx, place), 'connection_proofs.before')
    if (before?.id === id) return true
    if (before && isOpen(before)) throw new ProofRefused('at_work')
    const to = await this.parts.toProve(areaId, place)
    if (!to) return false
    const can = this.can(areaId, to)
    if (given.makes && can.whyOnlyReads !== null) throw new ProofRefused(can.whyOnlyReads)
    if (given.makes && (typed === null || asTyped(typed) !== asTyped(to.place))) throw new ProofRefused('not_its_place')
    if (given.schema !== null && (to.script === null || !SCHEMA_NAME.test(given.schema))) throw new ProofRefused('bad_schema')
    if (await stops.covering({ areaId, ...(to.connection !== null && { connection: to.connection }) })) throw new ProofRefused('is_stopped')

    const at = clock.now()
    const allowed: GivenToProof = { makes: given.makes, costs: to.hasDear && given.costs, schema: given.schema }
    const isBegun = await store.inArea(areaId, async (tx) => {
      if (!(await beginConnectionProof(tx, { ...place, id, system: to.system, of: to.of, given: allowed as unknown as JsonObject, by, at }))) return false
      await addAreaEvent(tx, clock, { type: 'connection.check_started', v: 1, actor: { kind: 'person', id: by }, details: { ...eventOf(place), system: to.system, check: id, changes: allowed.makes, costs: allowed.costs } })
      return true
    }, 'connection_proofs.begin')
    if (!isBegun) {
      // somebody was faster, or it was asked twice at the same time
      const now = await store.inArea(areaId, (tx) => getConnectionProof(tx, place), 'connection_proofs.faster')
      if (now?.id !== id) throw new ProofRefused('at_work')
    }
    prover.ring()
    return true
  }

  /** What it has made is taken away. False: there is no such check. */
  async stop(areaId: string, place: ProofPlace, id: string, by: string): Promise<boolean> {
    return this.does(areaId, place, id, async (tx, row) => {
      if (row.state === 'open' && row.isStopAsked) return
      if (!(await stopConnectionProof(tx, place, id))) throw new ProofRefused('is_over')
      await addAreaEvent(tx, this.parts.clock, { type: 'connection.check_stopped', v: 1, actor: { kind: 'person', id: by }, details: { ...eventOf(place), check: id } })
    }, 'connection_proofs.stop')
  }

  /** Tries once more to take away what is left. */
  async cleanUp(areaId: string, place: ProofPlace, id: string): Promise<boolean> {
    const isThere = await this.does(areaId, place, id, async (tx, row) => {
      if (isOpen(row)) throw new ProofRefused('not_over')
      if (row.made.length === 0) throw new ProofRefused('nothing_left')
      if (!(await cleanUpConnectionProof(tx, place, id))) throw new ProofRefused('not_over')
    }, 'connection_proofs.clean_up')
    if (isThere) this.parts.prover.ring()
    return isThere
  }

  /** The report as text, for an issue. Null: there is no such check, or it is not over. */
  async file(areaId: string, place: ProofPlace, id: string): Promise<{ name: string; text: string } | null> {
    const row = await this.parts.store.inArea(areaId, (tx) => getConnectionProof(tx, place), 'connection_proofs.file')
    if (row?.id !== id || row.report === null || row.state === 'open') return null
    const { doing: _doing, waits: _waits, ...report } = row.report as unknown as ProofNow
    return { name: `nexgile-check-${row.system}-${report.day}.md`, text: proofText({ ...report, left: row.made }, 'real_account') }
  }

  private async does(areaId: string, place: ProofPlace, id: string, work: (tx: AreaTx, row: ConnectionProofRow) => Promise<void>, name: string): Promise<boolean> {
    const isThere = await this.parts.store.inArea(areaId, async (tx) => {
      const row = await holdConnectionProof(tx, place)
      if (row?.id !== id) return false
      await work(tx, row)
      return true
    }, name)
    if (isThere) this.parts.prover.hears(id)
    return isThere
  }

  private can(areaId: string, { system, title, place, hasDear, script, connection, canMake, forTests }: ToProve): CanProve {
    return { system, title, place, hasDear, script, connection, whyOnlyReads: !canMake ? 'only_reads' : !this.parts.isAreaForTests(areaId) ? 'area_not_for_tests' : forTests ? null : 'connection_not_for_tests' }
  }
}

const viewOf = ({ id, by, at, state, isStopAsked, endedAt, given, why, report, made, of }: ConnectionProofRow, to: ToProve): ProofView =>
  ({ id, by, at, state, isStopAsked, endedAt, given: given as unknown as GivenToProof, why: why as ProofEnded | null, now: report as unknown as ProofNow | null, left: made, isOld: of !== to.of })
