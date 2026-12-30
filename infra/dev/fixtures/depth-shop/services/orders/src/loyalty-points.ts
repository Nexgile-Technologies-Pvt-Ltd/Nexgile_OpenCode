import { euros, type Cents } from '../../../packages/common/src/money.ts'

/** One point for each whole euro of goods. */
export const pointsFor = (goods: Cents): number => Math.floor(goods / euros(1))

/** A hundred points are worth five euros. */
export function worthOfPoints(points: number): Cents {
  return Math.floor(points / 100) * euros(5)
}

export interface PointsAccount {
  id: string
  points: number
  /** Points of last year end on 31 March. */
  endOn: string
}

export function withPoints(account: PointsAccount, goods: Cents): PointsAccount {
  return { ...account, points: account.points + pointsFor(goods) }
}
