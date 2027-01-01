import { all } from '../store.ts'

const lines = (since: number): string[] => all().filter((p) => p.changedAt.getTime() >= since).map((p) => `${p.id} ${p.state}`)

export function dailyReport(): string {
  return lines(Date.now() - 86_400_000).join('\n')
}

export function weeklyReport(): string {
  return lines(Date.now() - 7 * 86_400_000).join('\n')
}

/** A line for each town, for a map that nobody draws any more. */
export function townTable(): string {
  const towns = Map.groupBy(all(), (p) => p.town)
  return [...towns].map(([town, parcels]) => `${town};${parcels.length}`).join('\n')
}
