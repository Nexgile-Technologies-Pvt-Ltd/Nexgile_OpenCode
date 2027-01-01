export interface Point { north: number; east: number }

const RADIUS = 6_371

/** The way through the air. */
export function kilometres(from: Point, to: Point): number {
  const rad = (degrees: number): number => (degrees * Math.PI) / 180
  const a = Math.sin(rad(to.north - from.north) / 2) ** 2 + Math.cos(rad(from.north)) * Math.cos(rad(to.north)) * Math.sin(rad(to.east - from.east) / 2) ** 2
  return 2 * RADIUS * Math.asin(Math.sqrt(a))
}

/** Minutes that a van needs in town. */
export function minutesInTown(km: number): number {
  return Math.ceil(km / 0.4)
}

export function milesOf(km: number): number {
  return km * 0.621371
}
