/**
 * What people do with a recheck: begin it, take more cases in, be given the next one, say what came of it, and end it. Each of these is in the record of the
 * area, with the numbers of the runs and without a word about them: what somebody wrote about a case is encrypted with its key, and goes with its data.
 */
import type { Clock, JsonObject } from '../contracts/index.ts'
import { closeWords, openWords } from '../quality/reasons.ts'
import { addAreaEvent, openCaseKey, type RuntimeKeys, unwrapUnlessLost } from '../record/index.ts'
import {
  addRecheck, addToRecheck, type AreaTx, changeRecheck, type Decided, endRecheck, getRecheck, holdRecheckRuns, listCaseKeys, MOST_IN_RECHECK, openRecheckAgain, putRecheckOutcome, type RecheckOutcome, type RecheckRow, type RecheckRunRow, type RunsToRecheck, type Store, takeRecheckRun,
} from '../store/index.ts'

export interface RecheckDeskOptions {
  store: Store
  keys: RuntimeKeys
  clock: Pick<Clock, 'now'>
}
/** So long a case is kept for whoever has it before them. Whoever needs more keeps it with each look at it. */
const KEPT_MS = 30 * 60_000

export interface NewRecheckAsked {
  id: string
  name: string
  why: string
  by: string
  chosen: JsonObject
  which: RunsToRecheck
}
export type Begun = { recheck: RecheckRow } | { refused: 'none' | 'too_many'; most: number }

export interface DecidedNow {
  /** What was said of them stands there now. */
  decided: string[]
  /** Somebody has said something else about these in the meantime, and that stays. */
  others: Array<{ run: string; outcome: RecheckOutcome | null; by: string | null }>
  /** These go on, so nobody knows yet what comes of them. */
  working: string[]
}

/** The transaction is given up, and nothing of it stays. */
class GivenUp extends Error {}

export class RecheckDesk {
  constructor(private readonly options: RecheckDeskOptions) {}

  async begin(area: string, { id, name, why, by, chosen, which }: NewRecheckAsked): Promise<Begun> {
    const { store, clock } = this.options
    let refused: 'none' | 'too_many' = 'none'
    try {
      return await store.inArea(area, async (tx) => {
        const done = await addRecheck(tx, { id, name, why, madeBy: by, madeAt: clock.now(), chosen, which })
        if (done === 'none' || done === 'too_many') {
          refused = done
          throw new GivenUp()
        }
        const recheck = (await getRecheck(tx, id))!
        if (done === 'added') await addAreaEvent(tx, clock, { type: 'recheck.begun', v: 1, actor: { kind: 'person', id: by }, details: { recheck: id, name, why, runs: recheck.runs } })
        return { recheck }
      }, 'rechecks.begin')
    } catch (error) {
      if (error instanceof GivenUp) return { refused, most: MOST_IN_RECHECK }
      throw error
    }
  }

  /** Takes in what its filter finds now and did not find before. Null: it is over. */
  async takeMore(area: string, id: string, { which, by }: { which: RunsToRecheck; by: string }): Promise<number | 'too_many' | null> {
    const { store, clock } = this.options
    try {
      return await store.inArea(area, async (tx) => {
        const more = await addToRecheck(tx, id, which)
        if (more === 'too_many') throw new GivenUp()
        if (more) await addAreaEvent(tx, clock, { type: 'recheck.more', v: 1, actor: { kind: 'person', id: by }, details: { recheck: id, runs: more } })
        return more
      }, 'rechecks.more')
    } catch (error) {
      if (error instanceof GivenUp) return 'too_many'
      throw error
    }
  }

  /** The next case for this person. Null: none is left that they can have now. */
  next(area: string, id: string, { by, after, run }: { by: string; after?: string | undefined; run?: string | undefined }): Promise<string | null> {
    const { store, clock } = this.options
    const at = clock.now()
    return store.inArea(area, (tx) => takeRecheckRun(tx, id, { by, at, until: new Date(at.getTime() + KEPT_MS), after, run }), 'rechecks.next')
  }

  /** What a person says of these runs. `notes`: what they wrote, as each run may keep it. Null: the recheck is over. */
  decide(area: string, id: string, { runs, notes, outcome, was, by }: Omit<Decided, 'at'> & { runs: readonly string[]; notes: ReadonlyMap<string, string> }): Promise<DecidedNow | null> {
    const { store, clock } = this.options
    return store.inArea(area, async (tx) => {
      const held = await holdRecheckRuns(tx, id, runs)
      if (held === false) return null
      const at = clock.now()
      const done: DecidedNow = { decided: [], others: [], working: [] }
      const changed: string[] = []
      const keyOf = await this.keysOf(tx, area, held.filter(({ run, isOver, isDeleted, outcome: now }) => isOver && !isDeleted && now === was && notes.has(run)).map(({ caseId }) => caseId), true)
      for (const { run, caseId, isOver, isDeleted, outcome: now, decidedBy } of held) {
        if (!isOver) done.working.push(run)
        else if (now === was) {
          const text = outcome === null ? undefined : notes.get(run)
          const note = text === undefined || isDeleted ? null : await closeWords(store.objects, { areaId: area, runId: run }, { recheck: id }, keyOf.get(caseId) ?? null, text)
          await putRecheckOutcome(tx, id, run, { outcome, note, by, at })
          done.decided.push(run)
          changed.push(run)
          // the same press once more, after its answer was lost
        } else if (now === outcome && (now === null || decidedBy === by)) done.decided.push(run)
        else done.others.push({ run, outcome: now, by: decidedBy })
      }
      if (changed.length > 0) await addAreaEvent(tx, clock, { type: 'recheck.decided', v: 1, actor: { kind: 'person', id: by }, details: { recheck: id, outcome: outcome ?? 'open', ...(was !== null && { was }), runs: changed } })
      return done
    }, 'rechecks.decide')
  }

  /** The keys of these cases. `isWriting`: a case of which nothing personal was written yet, such as one that a schedule began, gets its key now. Null: it cannot be read any more. */
  private async keysOf(tx: AreaTx, area: string, cases: readonly string[], isWriting: boolean): Promise<Map<string, Uint8Array | null>> {
    const { keys } = this.options
    const ids = [...new Set(cases)].sort()
    const kept = ids.length === 0 ? new Map<string, Uint8Array>() : await listCaseKeys(tx, ids)
    const opened = new Map<string, Uint8Array | null>()
    for (const caseId of ids) {
      const scope = { areaId: area, caseId }
      const key = kept.get(caseId)
      opened.set(caseId, key ? unwrapUnlessLost(keys, scope, key) : isWriting ? await openCaseKey(keys, tx, scope) : null)
    }
    return opened
  }

  /** What somebody wrote about each of these. `reads`: whether the caller may read it. */
  async notesOf(area: string, rows: readonly RecheckRunRow[], reads: (row: RecheckRunRow) => boolean): Promise<Array<string | null>> {
    const { store } = this.options
    const mine = rows.filter((row) => row.note !== null && reads(row))
    const keyOf = mine.length === 0 ? new Map<string, null>() : await store.inArea(area, (tx) => this.keysOf(tx, area, mine.map(({ caseId }) => caseId), false), 'rechecks.notes')
    return Promise.all(rows.map((row) => (row.note === null || !reads(row) ? null : openWords(store.objects, { areaId: area, runId: row.run }, { recheck: row.recheck }, keyOf.get(row.caseId) ?? null, row.note))))
  }

  /** `changed`: somebody was faster, or it is over. */
  change(area: string, id: string, { revision, name, why, by }: { revision: number; name: string; why: string; by: string }): Promise<'done' | 'changed'> {
    const { store, clock } = this.options
    return store.inArea(area, async (tx) => {
      const before = await getRecheck(tx, id)
      if (before && before.endedAt === null && before.name === name && before.why === why) return 'done'
      if (!(await changeRecheck(tx, id, { revision, name, why }))) return 'changed'
      await addAreaEvent(tx, clock, { type: 'recheck.changed', v: 1, actor: { kind: 'person', id: by }, details: { recheck: id, name, why, before: { name: before!.name, why: before!.why } } })
      return 'done'
    }, 'rechecks.change')
  }

  /** `left`: runs are open, so it needs a reason. */
  end(area: string, id: string, { by, why }: { by: string; why: string | null }): Promise<'done' | 'left' | 'over'> {
    const { store, clock } = this.options
    return store.inArea(area, async (tx) => {
      if (!(await endRecheck(tx, id, { by, at: clock.now(), why }))) return 'over'
      const { runs, counts: { open, working, ...outcomes } } = (await getRecheck(tx, id))!
      const left = open + working
      if (left > 0 && why === null) throw new GivenUp()
      await addAreaEvent(tx, clock, { type: 'recheck.ended', v: 1, actor: { kind: 'person', id: by }, details: { recheck: id, runs, left, ...outcomes, ...(why !== null && { reason: why }) } })
      return 'done'
    }, 'rechecks.end').catch((error: unknown) => {
      if (error instanceof GivenUp) return 'left'
      throw error
    })
  }

  again(area: string, id: string, by: string): Promise<boolean> {
    const { store, clock } = this.options
    return store.inArea(area, async (tx) => {
      const isOpen = await openRecheckAgain(tx, id)
      if (isOpen) await addAreaEvent(tx, clock, { type: 'recheck.opened_again', v: 1, actor: { kind: 'person', id: by }, details: { recheck: id } })
      return isOpen
    }, 'rechecks.again')
  }
}
