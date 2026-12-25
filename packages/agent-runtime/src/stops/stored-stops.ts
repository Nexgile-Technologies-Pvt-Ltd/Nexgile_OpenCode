/** Asks the database for the stops that hold, before each action, each call of a model and each step. */
import type { Stop, StopQuestion, Stops } from '../contracts/index.ts'
import { listOpenStops, type StopRow, type Store } from '../store/index.ts'
import { coveringStop } from './covering.ts'

export const toStop = ({ id, covers, target, form, reason, setBy, setAt }: StopRow): Stop => ({ stopId: id, covers, id: target === '' ? null : target, form, allowsReserve: false, reason, by: setBy, at: setAt.toISOString() })

export class StoredStops implements Stops {
  constructor(private readonly store: Pick<Store, 'inArea'>) {}

  /** Read each time, and never kept: one read of a small index is quicker than anything it stands before, and a stop holds at once. */
  async covering(question: StopQuestion): Promise<Stop | null> {
    return coveringStop(await this.open(question.areaId), question)
  }

  /** Every stop that holds in this area now, those of the whole Runtime too, the oldest first. */
  async open(areaId: string): Promise<Stop[]> {
    return (await this.store.inArea(areaId, listOpenStops, 'stops.open')).map(toStop)
  }
}
