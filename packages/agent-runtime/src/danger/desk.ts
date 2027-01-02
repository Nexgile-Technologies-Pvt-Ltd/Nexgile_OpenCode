/** What people do with the letters that may say that somebody was hurt, or can be (docs/agents/danger-in-a-letter.md). */
import type { Clock } from '../contracts/index.ts'
import { addAreaEvent, type RuntimeKeys, unwrapUnlessLost } from '../record/index.ts'
import {
  type AreaActor, type AreaTx, countOpenDangers, type DangerNotReadRow, type DangerReportRow, type DangerState, decideDangerReport, deleteTrouble, getDangerReport, isDangerRead, leaveOutOfDanger, listCaseKeys, listDangerNotRead, listDangerReports, listDangerReportsOf, readForDangerAgain, type Store,
} from '../store/index.ts'
import { DANGER_MAY_HAVE_COME } from './reports.ts'
import { closeWords, openWords, placeOfDanger, placeOfNote, type SaidOfDanger } from './said.ts'

export interface ShownDanger extends Omit<DangerReportRow, 'said' | 'note'> {
  /** Null: the data of its case is deleted, or nobody can open it. */
  said: SaidOfDanger | null
  note: string | null
}
type Person = AreaActor & { id: string }

export class DangerDesk {
  constructor(private readonly options: { store: Store; clock: Pick<Clock, 'now'>; keys: RuntimeKeys }) {}

  async list(areaId: string, asked: { state: DangerState; after: { at: Date; id: string } | null; limit: number }): Promise<{ reports: ShownDanger[]; open: number; notRead: DangerNotReadRow[] }> {
    return this.options.store.inArea(areaId, async (tx) => {
      const rows = await listDangerReports(tx, { ...asked, limit: asked.limit + 1 })
      return { reports: await this.show(tx, areaId, rows), open: await countOpenDangers(tx), notRead: await listDangerNotRead(tx) }
    }, 'danger.list')
  }

  async get(areaId: string, id: string): Promise<ShownDanger | null> {
    return (await this.of(areaId, [id]))[0] ?? null
  }

  /** For whoever decides about an action that rests on them. The oldest letter first. */
  of(areaId: string, ids: readonly string[]): Promise<ShownDanger[]> {
    return ids.length === 0 ? Promise.resolve([]) : this.options.store.inArea(areaId, async (tx) => this.show(tx, areaId, await listDangerReportsOf(tx, ids)), 'danger.of')
  }

  private async show(tx: AreaTx, areaId: string, rows: readonly DangerReportRow[]): Promise<ShownDanger[]> {
    const cases = [...new Set(rows.map(({ caseId }) => caseId))].toSorted()
    const keys = await this.keysOf(tx, areaId, cases)
    return rows.map(({ said, note, ...row }) => {
      const key = keys.get(row.caseId)
      return { ...row, said: openWords<SaidOfDanger>(key, placeOfDanger(areaId, row.id), said), note: openWords<string>(key, placeOfNote(areaId, row.id), note) }
    })
  }

  private async keysOf(tx: AreaTx, areaId: string, cases: readonly string[]): Promise<Map<string, Uint8Array | null>> {
    const kept = cases.length === 0 ? new Map<string, Uint8Array>() : await listCaseKeys(tx, cases)
    return new Map([...kept].map(([caseId, key]) => [caseId, unwrapUnlessLost(this.options.keys, { areaId, caseId }, key)]))
  }

  /** `same`: it stands so, with the same note of the same person. `changed`: it does not stand any more as this person saw it (`was`). Without a `note` the one that is there stays. Of a case whose data is deleted none is kept. */
  decide(areaId: string, id: string, { was, state, note: written }: { was: DangerState; state: DangerState; note?: string | null | undefined }, actor: Person): Promise<'done' | 'same' | 'not_there' | 'changed'> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx) => {
      const row = await getDangerReport(tx, id, { hold: true })
      if (!row) return 'not_there'
      const key = (await this.keysOf(tx, areaId, [row.caseId])).get(row.caseId)
      const place = placeOfNote(areaId, id)
      const before = openWords<string>(key, place, row.note)
      const note = written === undefined ? before : written
      if (row.state === state && (row.decidedBy ?? actor.id) === actor.id && before === (key ? note : null)) return 'same'
      // somebody else has taken it meanwhile, or has said that it is done
      if (row.state !== was) return 'changed'
      await decideDangerReport(tx, id, { state, note: key && note !== null ? closeWords(key, place, note) : null, by: actor.id }, clock.now())
      await addAreaEvent(tx, clock, { type: 'danger.decided', v: 1, actor, details: { report: id, kinds: row.kinds, was: row.state, is: state } })
      if ((await countOpenDangers(tx)) === 0) await deleteTrouble(tx, { code: DANGER_MAY_HAVE_COME, about: {} })
      return 'done'
    }, 'danger.decide')
  }

  /** The letters of this package are read for it no more, or again (`reason` null). False: it is so already. What stands before people already stays there. */
  read(areaId: string, pkg: string, reason: string | null, actor: Person): Promise<boolean> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx) => {
      const isNew = reason === null ? await readForDangerAgain(tx, pkg) : await leaveOutOfDanger(tx, { package: pkg, reason, by: actor.id, at: clock.now() })
      if (isNew) await addAreaEvent(tx, clock, { type: reason === null ? 'danger.read_again' : 'danger.not_read', v: 1, actor, details: { package: pkg, ...(reason !== null && { reason }) } })
      return isNew
    }, 'danger.read')
  }

  isRead(areaId: string, pkg: string): Promise<boolean> {
    return this.options.store.inArea(areaId, (tx) => isDangerRead(tx, pkg), 'danger.is_read')
  }
}
