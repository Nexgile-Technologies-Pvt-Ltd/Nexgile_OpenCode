/**
 * Notifications that are paused in this browser for some hours ("Pause notifications for" in the bell's menu): somebody shows
 * their screen to other people, who should not read what others send to this person. No toast and no browser notification comes
 * then; the inbox, the number at the bell and the emails go on.
 *
 * The end is kept in the browser with who paused, so it holds in every tab and over a reload, and not for the next person
 * who signs in here.
 */
import { useSyncExternalStore } from 'react'
import { readStored, writeStored } from '../host/methods/stored-preference'

export const PAUSED_KEY = 'nexgile.web.notifications-paused.v1' // gitleaks:allow: a storage key name, not a secret (OPS-05)
/** What the bell offers, in hours. */
export const PAUSE_HOURS = [1, 4] as const
const HOUR = 60 * 60 * 1000
/** An end further away than any pause comes from a clock that was set back since. */
const LONGEST = Math.max(...PAUSE_HOURS) * HOUR

interface Pause {
  until: number
  userId: string
}

const page = {
  storage: () => {
    try {
      // eslint-disable-next-line craft-agent/no-localstorage -- a choice of this browser, as the switch for browser notifications is
      return window.localStorage
    } catch {
      return null
    }
  },
}

const listeners = new Set<() => void>()
/** The pause of a page whose browser keeps nothing. */
let unkept: Pause | null = null
let timer: ReturnType<typeof setTimeout> | undefined

function stored(): Pause | null {
  if (unkept) return unkept
  const found = readStored(page, PAUSED_KEY) as Partial<Pause> | null | undefined
  return typeof found?.until === 'number' && typeof found.userId === 'string' ? { until: found.until, userId: found.userId } : null
}

/** When the pause of this person ends (epoch milliseconds), or null when nothing is paused. */
export function pausedUntil(userId: string | null | undefined, now = Date.now()): number | null {
  const pause = stored()
  return pause && pause.userId === userId && pause.until > now && pause.until - now <= LONGEST ? pause.until : null
}

function changed(): void {
  clearTimeout(timer)
  const rest = (stored()?.until ?? 0) - Date.now()
  if (listeners.size > 0 && rest > 0 && rest <= LONGEST) timer = setTimeout(changed, rest + 50)
  for (const listener of [...listeners]) listener()
}

/** Pauses the notifications of this person in this browser; the end of it. */
export function pauseNotifications(userId: string, hours: number, now = Date.now()): number {
  const pause: Pause = { until: now + hours * HOUR, userId }
  unkept = writeStored(page, PAUSED_KEY, pause) ? null : pause
  changed()
  return pause.until
}

export function resumeNotifications(): void {
  unkept = null
  writeStored(page, PAUSED_KEY, null)
  changed()
}

const inAnotherTab = (event: StorageEvent) => {
  if (event.key === PAUSED_KEY || event.key === null) changed()
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) {
    window.addEventListener('storage', inAnotherTab)
    document.addEventListener('visibilitychange', changed)
  }
  listeners.add(listener)
  if (listeners.size === 1) changed()
  return () => {
    listeners.delete(listener)
    if (listeners.size > 0) return
    window.removeEventListener('storage', inAnotherTab)
    document.removeEventListener('visibilitychange', changed)
    clearTimeout(timer)
  }
}

/** Calls `listener` when a pause begins or ends, here or in another tab. */
export const onPauseChange = (listener: () => void): (() => void) => subscribe(listener)

/** `pausedUntil`, and again when it changes here, in another tab, or ends. */
export function usePausedUntil(userId: string | null | undefined): number | null {
  return useSyncExternalStore(subscribe, () => pausedUntil(userId), () => null)
}
