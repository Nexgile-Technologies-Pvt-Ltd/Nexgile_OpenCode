/**
 * When a chat message was sent or a reply was given: the time today, the date and time on another
 * day. One look for both sides of the chat (above a user's bubble, beside a reply's Copy).
 */

/** The time today, the date and time on another day ('' for a date that does not parse). */
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { useToday } from '../../lib/each-minute'
import { hostNow } from '../../lib/host-clock'

export function formatMessageTime(at: number | string | Date, now: Date = new Date(hostNow())): string {
  const date = at instanceof Date ? at : new Date(at)
  if (Number.isNaN(date.getTime())) return ''
  const time = date.toLocaleTimeString(shownLocale(), { hour: 'numeric', minute: '2-digit' })
  if (date.toDateString() === now.toDateString()) return time
  const day = date.toLocaleDateString(shownLocale(), { month: 'short', day: 'numeric', ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) })
  return `${day}, ${time}`
}

export interface MessageTimeProps {
  at: number | string | Date
  className?: string
}

/** A message's time as a `<time>` element, with its whole date for a pointer on it and for paper; nothing for a date that does not parse. */
export function MessageTime({ at, className }: MessageTimeProps) {
  useToday()
  const text = formatMessageTime(at)
  if (!text) return null
  const date = new Date(at)
  return <time dateTime={date.toISOString()} title={date.toLocaleString(shownLocale(), { dateStyle: 'full', timeStyle: 'short' })} className={className}>{text}</time>
}
