/**
 * The times of a process in words: `PT48H` is "48 hours", `R3/PT10M` "every 10 minutes, 3 times". What is no time of
 * ISO 8601 (an expression, a cron line) stays as it is. Browser-safe and free of Node imports.
 */
import { plainExpression } from './rules-text.ts'

const DURATION_RE = /^P(?=.)(?:(\d+(?:[.,]\d+)?)Y)?(?:(\d+(?:[.,]\d+)?)M)?(?:(\d+(?:[.,]\d+)?)W)?(?:(\d+(?:[.,]\d+)?)D)?(?:T(?=.)(?:(\d+(?:[.,]\d+)?)H)?(?:(\d+(?:[.,]\d+)?)M)?(?:(\d+(?:[.,]\d+)?)S)?)?$/i
const UNITS = ['year', 'month', 'week', 'day', 'hour', 'minute', 'second'] as const

/** A duration of ISO 8601 in words; anything else as it is. */
export function durationWords(text: string): string {
  const found = DURATION_RE.exec(text.replace(/^duration\("([^"]*)"\)$/, '$1'))
  if (!found) return text
  const parts = UNITS.flatMap((unit, i) => (found[i + 1] === undefined ? [] : [`${found[i + 1]} ${unit}${found[i + 1] === '1' ? '' : 's'}`]))
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]!
}

/** When a timer rings, of the one of its three ways that it is set by. */
export function timerWords(duration: string, date: string, cycle: string): string {
  if (duration) return `after ${withSource(plainExpression(duration))}`
  if (date) return `at the time ${plainExpression(date)}`
  if (!cycle) return 'at a time that is not set'
  const text = plainExpression(cycle)
  const repeated = /^R(\d*)\/(?:([^/]+)\/)?(P[^/]+)(?:\/(.+))?$/i.exec(text)
  if (!repeated) return `at the times ${text}`
  const [, times, from, every, until] = repeated
  return `every ${durationWords(every!)}${times ? `, ${times} times` : ''}${from ? `, from ${from}` : ''}${until ? `, until ${until}` : ''} (timer ${text})`
}

/** `48 hours (timer PT48H)`: who searches for either finds it. */
function withSource(text: string): string {
  const words = durationWords(text)
  return words === text ? `the time ${text}` : `${words} (timer ${text})`
}
