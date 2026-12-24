/**
 * The keyboard in the Browser panel's page cards (BRW-11): a browser's own list is used with the arrow keys as soon as it
 * opens, so a card takes the focus when it opens, its list, calendar and swatches follow the arrow keys, and the page
 * gets the focus back when the card closes.
 */
import { addDays, addMonths, type CivilDate, type YearMonth } from '@nexgile/shared/protocol'

/** How far an arrow key looks for a day or month the field allows: about a year of days, ten years of months. */
const DAYS_AHEAD = 370
const MONTHS_AHEAD = 120

/**
 * The option a key goes to, or null when the key is not the list's or nothing is there: arrows, Home and End, over the
 * options that cannot be chosen. With `columns` the options stand in rows (colours).
 */
export function nextOption(key: string, from: number, enabled: readonly boolean[], columns = 1): number | null {
  const step = key === 'ArrowDown' ? columns
    : key === 'ArrowUp' ? -columns
      : key === 'ArrowRight' && columns > 1 ? 1
        : key === 'ArrowLeft' && columns > 1 ? -1
          : 0
  if (key === 'Home' || key === 'End') {
    const found = key === 'Home' ? enabled.indexOf(true) : enabled.lastIndexOf(true)
    return found < 0 ? null : found
  }
  if (!step) return null
  for (let at = from + step; at >= 0 && at < enabled.length; at += step) if (enabled[at]) return at
  return null
}

/** The option a typed letter goes to: the next one after `from` that begins with it, from the top again at the end. */
export function optionByLetter(letter: string, from: number, labels: readonly string[], enabled: readonly boolean[]): number | null {
  if (letter.length !== 1 || !letter.trim()) return null
  const wanted = letter.toLocaleLowerCase()
  for (let i = 1; i <= labels.length; i++) {
    const at = (from + i) % labels.length
    if (enabled[at] && labels[at]!.trimStart().toLocaleLowerCase().startsWith(wanted)) return at
  }
  return null
}

/** The day a key goes to in a calendar: arrows by a day or a week, Page Up and Page Down by a month, over days the field does not allow. */
export function nextDay(key: string, from: CivilDate, allowed: (date: CivilDate) => boolean): CivilDate | null {
  const step = key === 'ArrowRight' ? 1 : key === 'ArrowLeft' ? -1 : key === 'ArrowDown' ? 7 : key === 'ArrowUp' ? -7 : 0
  if (step) {
    for (let days = step; Math.abs(days) <= DAYS_AHEAD; days += step) {
      const date = addDays(from, days)
      if (allowed(date)) return date
    }
    return null
  }
  if (key !== 'PageDown' && key !== 'PageUp') return null
  const { year, month } = addMonths(from, key === 'PageDown' ? 1 : -1)
  // The 31st of a shorter month is its last day
  const lastDay = addDays({ ...addMonths({ year, month }, 1), day: 1 }, -1).day
  const date = { year, month, day: Math.min(from.day, lastDay) }
  return allowed(date) ? date : null
}

/** The month a key goes to in a year of months, four in a row. */
export function nextMonth(key: string, from: YearMonth, allowed: (at: YearMonth) => boolean): YearMonth | null {
  const step = key === 'ArrowRight' ? 1 : key === 'ArrowLeft' ? -1 : key === 'ArrowDown' ? 4 : key === 'ArrowUp' ? -4 : 0
  if (step) {
    for (let months = step; Math.abs(months) <= MONTHS_AHEAD; months += step) {
      const at = addMonths(from, months)
      if (allowed(at)) return at
    }
    return null
  }
  if (key !== 'PageDown' && key !== 'PageUp') return null
  const at = addMonths(from, key === 'PageDown' ? 12 : -12)
  return allowed(at) ? at : null
}

/**
 * Whether an opening card may take the focus: only from the page it belongs to, or from nothing. An agent opens cards
 * too, while the person writes a message in the chat beside the panel.
 */
export function cardMayTakeFocus(active: Element | null, panel: Element | null): boolean {
  if (!active || active.tagName === 'BODY') return true
  return panel !== null && panel.contains(active)
}
