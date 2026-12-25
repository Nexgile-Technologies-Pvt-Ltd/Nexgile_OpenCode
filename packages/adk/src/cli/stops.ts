/** The stops of a Runtime, as `stop` and `stops` show them. A newer Runtime can say more. */
export interface Stop {
  stopId: string
  covers: string
  /** Null for the area and for the whole Runtime. */
  id: string | null
  form: string
  reason: string
  by: string
  at: string
}
export interface OpenStop extends Stop {
  byName: string | null
  /** Null: nobody knows before which runs come to it. */
  openRuns: number | null
  waitingRuns: number
}

export const stoppedThing = ({ covers, id }: Pick<Stop, 'covers' | 'id'>): string => (id !== null ? `${covers} ${id}` : covers === 'runtime' ? 'everything, by the server' : 'the whole area')
