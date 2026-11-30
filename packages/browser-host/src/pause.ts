/**
 * Pause, Step and Resume (BRW-04) in the cloud (RUN-14 step 5): a member holds the agent's browser
 * calls on one of its sessions. The rules are the desktop's (apps/electron
 * `browser-pane-manager/pause.ts`), on the cloud's browser record:
 *
 * Pause marks the session paused. The call under way finishes; every call after it asks the gate
 * (`gate` op of `browserTakeover`), is listed as held, and asks again with its hold id until Step
 * releases the oldest one or Resume releases them all and ends the pause. Step with nothing waiting
 * lets the next call through once. A held call that stops asking goes stale and is dropped.
 */

import {
  BROWSER_PAUSE_HOLD_STALE_MS,
  type BrowserHeldCall,
  type BrowserPauseGate,
  type BrowserPauseState,
} from '@nexgile/shared/protocol'
import type { BrowserHostLog } from './log'

interface PauseWaiter {
  id: string
  call: BrowserHeldCall
  /** The last time the waiting call asked again. */
  seenAt: number
}

/** One browser's Pause state. */
export interface BrowserPauseRecord {
  paused: boolean
  /** Step was pressed while nothing waited: the next call passes once. */
  stepArmed: boolean
  /** Calls waiting at Pause, oldest first. */
  waiters: PauseWaiter[]
  /** Calls Step or Resume let go, until they ask again and learn it. */
  released: Map<string, 'step' | 'resume'>
}

export function createPauseRecord(): BrowserPauseRecord {
  return { paused: false, stepArmed: false, waiters: [], released: new Map() }
}

/** What Pause needs of a browser. */
export interface PausedBrowser {
  id: string
  pause: BrowserPauseRecord
}

let nextHoldId = 1

function dropStale(record: BrowserPauseRecord, now: number): boolean {
  const before = record.waiters.length
  record.waiters = record.waiters.filter(w => now - w.seenAt < BROWSER_PAUSE_HOLD_STALE_MS)
  return record.waiters.length !== before
}

/** What the session bar and the agent see: paused, and the oldest call that waits. */
export function pauseStateOf(browser: PausedBrowser): BrowserPauseState {
  const held = browser.pause.waiters[0]?.call
  return { paused: browser.pause.paused, held: held ? { ...held } : null }
}

/** A call asks to pass: the gate's answer, and whether the held list changed. */
export function gateCall(
  browser: PausedBrowser,
  call: Omit<BrowserHeldCall, 'since'>,
  holdId: string | undefined,
  now: number,
  log: BrowserHostLog,
): { gate: BrowserPauseGate; changed: boolean } {
  const record = browser.pause
  let changed = dropStale(record, now)

  if (holdId) {
    const how = record.released.get(holdId)
    if (how) {
      record.released.delete(holdId)
      return { gate: { pass: true, how }, changed }
    }
    const waiter = record.waiters.find(w => w.id === holdId)
    if (waiter) {
      waiter.seenAt = now
      return { gate: { pass: false, holdId }, changed }
    }
    // Neither waiting nor released (it went stale, or Resume came first): it waits again only while paused
  }

  if (!record.paused) return { gate: { pass: true }, changed }
  if (record.stepArmed) {
    record.stepArmed = false
    return { gate: { pass: true, how: 'step' }, changed }
  }
  const id = holdId ?? `hold-${nextHoldId++}`
  record.waiters.push({ id, call: { ...call, since: now }, seenAt: now })
  changed = true
  log.info(`[browser-host] pause holds id=${browser.id} command=${call.command}`)
  return { gate: { pass: false, holdId: id }, changed }
}

/** A held call gave up. True when the held list changed. */
export function unholdCall(browser: PausedBrowser, holdId: string): boolean {
  const record = browser.pause
  record.released.delete(holdId)
  const before = record.waiters.length
  record.waiters = record.waiters.filter(w => w.id !== holdId)
  return record.waiters.length !== before
}

/** Pause: hold the next call. False when it was paused already. */
export function pauseSession(browser: PausedBrowser, log: BrowserHostLog): boolean {
  const record = browser.pause
  if (record.paused) return false
  record.paused = true
  record.stepArmed = false
  log.info(`[browser-host] paused id=${browser.id}`)
  return true
}

/** Step: exactly one call runs (the oldest waiting, or the next to arrive); the pause stays. */
export function stepSession(browser: PausedBrowser, now: number, log: BrowserHostLog): boolean {
  const record = browser.pause
  if (!record.paused) return false
  dropStale(record, now)
  const waiter = record.waiters.shift()
  if (waiter) record.released.set(waiter.id, 'step')
  else record.stepArmed = true
  log.info(`[browser-host] step id=${browser.id} ${waiter ? `releases ${waiter.call.command}` : 'arms the next call'}`)
  return true
}

/** Resume: every waiting call runs and the pause ends. */
export function resumeSession(browser: PausedBrowser, log: BrowserHostLog): boolean {
  const record = browser.pause
  if (!record.paused) return false
  record.paused = false
  record.stepArmed = false
  for (const waiter of record.waiters.splice(0)) record.released.set(waiter.id, 'resume')
  log.info(`[browser-host] resumed id=${browser.id}`)
  return true
}
