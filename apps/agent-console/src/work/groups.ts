/** Under which heading a conversation or a case stands in its list, by the calendar of the person. */
import type { TextKey } from '../i18n/index.ts'

export function groupOf(at: number, now: number): TextKey & `work.group.${string}` {
  const day = new Date(now)
  const daysAgo = (days: number): number => new Date(day.getFullYear(), day.getMonth(), day.getDate() - days).getTime()
  if (at >= daysAgo(0)) return 'work.group.today'
  if (at >= daysAgo(1)) return 'work.group.yesterday'
  return at >= daysAgo(7) ? 'work.group.week' : 'work.group.older'
}
