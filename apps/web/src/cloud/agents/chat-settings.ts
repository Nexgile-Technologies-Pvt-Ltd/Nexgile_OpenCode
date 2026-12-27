/**
 * What the platform sets for a chat that nobody asked about (docs/cloud/home.md, "Set for you"): the size and the time zone of
 * the workspace, and what the chat may cost. The person may change each; the limit they chose last is kept in the browser.
 */
import { formatMoney } from '../../format'
import type { ChatSettings } from './chat-start'
import { presetTimeZone } from './new-workspace'

/** The amounts to choose from, in US dollars; null is no limit. */
export const LIMIT_CHOICES = [1, 5, 10, 25, null] as const
const DEFAULT_LIMIT_USD = 5

const LIMIT_KEY = 'nexgile.web.chatLimit'
type Store = Pick<Storage, 'getItem' | 'setItem'>

function browserStorage(): Store | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

export function defaultSettings(storage: Store | null = browserStorage()): ChatSettings {
  let kept: string | null = null
  try {
    kept = storage?.getItem(LIMIT_KEY) ?? null
  } catch {
    // A browser that keeps nothing starts with the default
  }
  const chosen = LIMIT_CHOICES.find(one => String(one) === kept)
  return { size: 'small', timeZone: presetTimeZone(), limitUsd: chosen === undefined ? DEFAULT_LIMIT_USD : chosen }
}

export function keepLimit(limitUsd: number | null, storage: Store | null = browserStorage()): void {
  try {
    storage?.setItem(LIMIT_KEY, String(limitUsd))
  } catch {
    // The next chat starts with the default again
  }
}

export const limitText = (limitUsd: number): string => formatMoney(limitUsd * 100, 'USD')

/** The town of a time zone ("Berlin"), or its whole name where there is none ("UTC"). */
export const townOf = (timeZone: string): string => (timeZone.split('/').pop() ?? timeZone).replaceAll('_', ' ')
