/**
 * Clocks on the wall of a time zone, for the calendars of the made-up outside services (BAS-3, #1982).
 */
const DAY = 86_400_000

const formats = new Map<string, Intl.DateTimeFormat>()
/** Throws for a zone that is not there. */
export function formatOf(zone: string): Intl.DateTimeFormat {
  const format = formats.get(zone) ?? new Intl.DateTimeFormat('en-GB', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
  formats.set(zone, format)
  return format
}
/** The clock on the wall of a zone at a moment, as if it were UTC. */
export function wall(moment: number, zone: string): number {
  const parts = Object.fromEntries(formatOf(zone).formatToParts(moment).map(p => [p.type, Number(p.value)]))
  return Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!, parts.second!)
}
/** The moment of a clock on the wall. An hour that is left out in spring counts from the time before; one that comes twice in autumn is the first. */
export function momentOf(clock: number, zone: string): number {
  const before = wall(clock - DAY, zone) - (clock - DAY)
  const after = wall(clock + DAY, zone) - (clock + DAY)
  const first = clock - before
  return wall(first, zone) === clock ? first : wall(clock - after, zone) === clock ? clock - after : first
}
