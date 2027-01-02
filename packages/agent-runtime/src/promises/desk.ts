/** What agents have promised and what letters want by a day, for the people who see to it (docs/agents/promises.md). */
import { addAreaEvent, CannotDecrypt, decrypt, unwrapUnlessLost } from '../record/index.ts'
import { todayIn, type Day } from '../person-requests/times.ts'
import { type AreaActor, countPromises, decidePromise, forgetPromise, getPromise, listCaseKeys, listPromises, type PromiseList, type PromiseRow, type PromiseState } from '../store/index.ts'
import { placeOf, type PromisesOptions } from './keeper.ts'

export interface ShownPromise extends Omit<PromiseRow, 'said'> {
  /** The sentence. Null: the data of its case is deleted, or nobody can open it. */
  said: string | null
  /** Its day is over, and it is open. */
  isLate: boolean
}
const EVENTS: Readonly<Record<PromiseState, string>> = { kept: 'promise.kept', none: 'promise.none', elsewhere: 'promise.elsewhere', open: 'promise.opened' }

export class PromiseDesk {
  constructor(private readonly options: Pick<PromisesOptions, 'store' | 'clock' | 'keys' | 'timeZoneOf'>) {}

  async list(areaId: string, asked: { list: PromiseList; fromThem?: boolean | undefined; after: { at: string; id: string } | null; limit: number }): Promise<{ promises: ShownPromise[]; nobody: number; late: number }> {
    const today = this.today(areaId)
    return this.options.store.inArea(areaId, async (tx) => {
      const rows = await listPromises(tx, { ...asked, today, limit: asked.limit + 1 })
      const counts = await countPromises(tx, today)
      const cases = [...new Set(rows.map(({ caseId }) => caseId))].toSorted()
      const kept = cases.length === 0 ? new Map<string, Uint8Array>() : await listCaseKeys(tx, cases)
      const opened = new Map([...kept].map(([caseId, key]) => [caseId, unwrapUnlessLost(this.options.keys, { areaId, caseId }, key)]))
      return { promises: rows.map((row) => show(areaId, row, opened.get(row.caseId) ?? null, today)), ...counts }
    }, 'promises.list')
  }

  async get(areaId: string, id: string): Promise<ShownPromise | null> {
    return this.options.store.inArea(areaId, async (tx) => {
      const row = await getPromise(tx, id)
      if (!row) return null
      const key = (await listCaseKeys(tx, [row.caseId])).get(row.caseId)
      return show(areaId, row, key ? unwrapUnlessLost(this.options.keys, { areaId, caseId: row.caseId }, key) : null, this.today(areaId))
    }, 'promises.get')
  }

  /** A person says that it is kept or done, that the sentence says nothing of the kind, or that another system sees to all of its kind. Or takes that back. `same`: it stands so. */
  decide(areaId: string, id: string, is: PromiseState, actor: AreaActor & { id: string }): Promise<'done' | 'same' | 'not_there'> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx) => {
      const row = await getPromise(tx, id, { hold: true })
      if (!row) return 'not_there'
      if (row.state === is) return 'same'
      // what said that another system sees to it can be without its words by now: nobody can keep that one any more
      if (row.said === null) await forgetPromise(tx, id)
      else await decidePromise(tx, id, { state: is, by: actor.id }, clock.now())
      await addAreaEvent(tx, clock, { type: EVENTS[is], v: 1, actor, details: { promise: id, what: row.what, ...(row.fromThem && { of: 'them' }), due: row.dueOn, run: row.runId, ...(is === 'elsewhere' || row.state === 'elsewhere' ? { package: row.package, workflow: row.workflow } : {}) } })
      return 'done'
    }, 'promises.decide')
  }

  private today(areaId: string): Day {
    return todayIn(this.options.timeZoneOf(areaId), this.options.clock.now())
  }
}

function show(areaId: string, { said, ...row }: PromiseRow, key: Uint8Array | null, today: Day): ShownPromise {
  return { ...row, said: said && key && open(key, placeOf(areaId, row.id), said), isLate: row.state === 'open' && row.dueOn < today }
}
function open(key: Uint8Array, place: string, said: Uint8Array): string | null {
  try {
    return new TextDecoder().decode(decrypt(key, place, said))
  } catch (err) {
    if (err instanceof CannotDecrypt) return null
    throw err
  }
}
